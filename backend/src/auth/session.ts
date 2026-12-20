import type { Page } from 'playwright';
import { loadConfig, type PortalConfig } from '../lib/config';
import type { EventLogger } from '../lib/logger';
import { redactText, redactUrl, safeError } from '../lib/redact';

/**
 * Seletores CONFIRMADOS na tela /SignIn (sondagem de 2026-11-24, ver docs/portal-go.md).
 */
export const LOGIN_SELECTORS = {
  username: '#Username',
  password: '#PasswordValue',
  rememberMe: '#RememberMe',
  submit: '#submit-signin-local',
  /** Erros de validação padrão do ASP.NET/Power Pages — HIPÓTESE até ocorrer um erro real. */
  errors: '.validation-summary-errors, .validation-summary-errors li, .alert-danger, .text-danger:not(:empty)',
  captcha:
    'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], #captcha, [id*="Captcha" i]',
} as const;

export type AuthState = 'authenticated' | 'login-form' | 'challenge' | 'unknown';

/**
 * Estado de autenticação lido de forma passiva.
 * Power Pages expõe window.Microsoft.Dynamic365.Portal.User.contactId quando há usuário logado
 * (usado pelos próprios scripts MD.Portal.*). O valor NÃO é retornado, apenas se existe.
 */
export async function getAuthState(page: Page): Promise<AuthState> {
  const state = await page
    .evaluate((sel) => {
      const w = window as any;
      const contactId = w?.Microsoft?.Dynamic365?.Portal?.User?.contactId;
      if (contactId && String(contactId).length > 10) return 'authenticated';
      if (document.querySelector(sel.captcha)) return 'challenge';
      if (document.querySelector(sel.password)) return 'login-form';
      const text = document.body?.innerText?.toLowerCase() ?? '';
      if (/c[oó]digo de verifica|verification code|autentica[cç][aã]o de dois|two-factor|2fa/.test(text)) return 'challenge';
      return 'unknown';
    }, LOGIN_SELECTORS)
    .catch(() => 'unknown');
  return state as AuthState;
}

async function waitForUser(page: Page, log: EventLogger, reason: string, timeoutMs = 10 * 60_000): Promise<boolean> {
  log.event('intervencao-necessaria', { motivo: reason, instrucao: 'Conclua a etapa manualmente na janela do navegador.' });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(3000);
    if ((await getAuthState(page)) === 'authenticated') return true;
  }
  return false;
}

/** Espera a página assumir um estado reconhecível (o portal às vezes leva vários segundos para montar a tela). */
async function aguardarEstado(page: Page, ms: number): Promise<AuthState> {
  const fim = Date.now() + ms;
  for (;;) {
    const s = await getAuthState(page);
    if (s !== 'unknown' || Date.now() >= fim) return s;
    await page.waitForTimeout(400);
  }
}

/** Abre a URL sem depender do evento "load" (no portal real ele já levou 53 s). Devolve o status HTTP, se houver. */
async function abrir(page: Page, url: string, esperaMs: number): Promise<{ estado: AuthState; http: number | null }> {
  const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 }).catch(() => null);
  return { estado: await aguardarEstado(page, esperaMs), http: r?.status() ?? null };
}

/** Textos de erro VISÍVEIS na tela de login (elementos vazios ou ocultos são ignorados). */
const errosVisiveis = (page: Page) =>
  page
    .locator(LOGIN_SELECTORS.errors)
    .filter({ visible: true })
    .allInnerTexts()
    .then((ts) => [...new Set(ts.map((t) => redactText(t, 200).trim()).filter(Boolean))].join(' | '))
    .catch(() => '');

/**
 * Garante uma sessão autenticada: reaproveita o perfil persistente se a sessão ainda for válida,
 * caso contrário preenche o formulário local com as credenciais.
 * Tela inesperada (lentidão, erro 5xx, sessão antiga corrompida) é tentada de novo: 1) recarregando;
 * 2) limpando os cookies do portal e entrando do zero.
 * Nunca tenta contornar CAPTCHA ou segundo fator: pausa e pede intervenção.
 */
export async function ensureLoggedIn(page: Page, log: EventLogger, credenciais?: PortalConfig, opcoes: { aguardarIntervencao?: boolean; esperaMs?: number } = {}): Promise<void> {
  const cfg = credenciais ?? loadConfig();
  const secrets = [cfg.login, cfg.senha];
  const espera = opcoes.esperaMs ?? 15_000;
  const home = new URL('/', cfg.url).toString();

  let state: AuthState = 'unknown';
  for (let tentativa = 1; tentativa <= 3 && state === 'unknown'; tentativa++) {
    if (tentativa === 3) await page.context().clearCookies({ domain: new URL(cfg.url).hostname }).catch(() => {});
    log.event('navegacao', { destino: 'url-de-login', tentativa });
    const r = await abrir(page, cfg.url, espera);
    state = r.estado;
    // Na /SignIn com sessão válida o portal pode não redirecionar; testar a home.
    if (state === 'login-form') {
      state = (await abrir(page, home, espera / 2)).estado;
      if (state !== 'authenticated') state = (await abrir(page, cfg.url, espera)).estado;
    }
    if (state === 'unknown') {
      const titulo = redactText(await page.title().catch(() => ''), 80);
      log.event('tela-inesperada', { tentativa, http: r.http, titulo, url: redactUrl(page.url()) });
      if (tentativa < 3) await page.waitForTimeout(Math.min(espera, 3_000));
      else throw new Error(`Tela de login não reconhecida (HTTP ${r.http ?? '?'}, título "${titulo}"). O portal pode estar instável.`);
    }
  }

  if (state === 'authenticated') {
    // Confirmado: com sessão válida o portal permanece em /SignIn em vez de redirecionar.
    if (/\/signin/i.test(new URL(page.url()).pathname)) await abrir(page, home, espera);
    log.event('sessao-reutilizada', { url: redactUrl(page.url()) });
    return;
  }

  if (state === 'challenge') {
    if (opcoes.aguardarIntervencao === false) throw new Error('INTERVENCAO_NECESSARIA: CAPTCHA/segundo fator detectado antes do login.');
    if (!(await waitForUser(page, log, 'CAPTCHA/segundo fator detectado antes do login'))) {
      throw new Error('Tempo esgotado aguardando intervenção manual.');
    }
    return;
  }

  log.event('login-preenchendo', { campos: [LOGIN_SELECTORS.username, LOGIN_SELECTORS.password] });
  await page.fill(LOGIN_SELECTORS.username, cfg.login);
  await page.fill(LOGIN_SELECTORS.password, cfg.senha);
  // "Lembrar de mim" torna o cookie de autenticação persistente → sessão reaproveitável no perfil.
  const remember = page.locator(LOGIN_SELECTORS.rememberMe);
  if ((await remember.count()) && !(await remember.isChecked())) await remember.check().catch(() => {});

  log.event('login-enviando');
  try {
    await page.click(LOGIN_SELECTORS.submit, { noWaitAfter: true });
  } catch (e) {
    throw new Error('Falha ao enviar o formulário: ' + safeError(e, secrets));
  }
  // Acompanha até o portal responder: autenticado, desafio ou uma mensagem de erro na tela.
  const fim = Date.now() + espera * 8;
  let erros = '';
  do {
    await page.waitForTimeout(500);
    state = await getAuthState(page);
    if (state === 'login-form') erros = await errosVisiveis(page);
  } while (state !== 'authenticated' && state !== 'challenge' && !erros && Date.now() < fim);

  if (state === 'authenticated') {
    log.event('login-sucesso', { url: redactUrl(page.url()) });
    return;
  }
  if (state === 'challenge') {
    if (opcoes.aguardarIntervencao === false) throw new Error('INTERVENCAO_NECESSARIA: CAPTCHA/segundo fator após envio das credenciais.');
    if (await waitForUser(page, log, 'CAPTCHA/segundo fator após envio das credenciais')) {
      log.event('login-sucesso', { url: redactUrl(page.url()), apos: 'intervencao-manual' });
      return;
    }
    throw new Error('Tempo esgotado aguardando intervenção manual.');
  }
  log.event('login-falhou', { url: redactUrl(page.url()), mensagens: erros || '(nenhuma mensagem de erro visível)' });
  // Só é "recusado" quando o portal diz isso; demora é falha temporária e continua sendo tentada.
  throw new Error(erros ? `Login não confirmado. Portal informou: ${erros}` : 'O portal não concluiu o login a tempo.');
}

/**
 * Vigia a sessão sem navegar: a cada intervalo verifica se o usuário continua autenticado.
 * Detecta expiração (redirecionamento para /SignIn ou perda do contactId).
 */
export function watchSession(page: Page, log: EventLogger, intervalMs = 60_000): () => void {
  let lastState: AuthState = 'authenticated';
  const timer = setInterval(async () => {
    if (page.isClosed()) return;
    const state = await getAuthState(page);
    if (state !== lastState) {
      if (state === 'login-form') log.event('sessao-expirada', { url: redactUrl(page.url()) });
      else if (state === 'challenge') log.event('sessao-desafio', { url: redactUrl(page.url()) });
      else if (state === 'authenticated') log.event('sessao-restabelecida');
      else log.event('sessao-estado-desconhecido', { url: redactUrl(page.url()) });
      lastState = state;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
