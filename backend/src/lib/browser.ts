import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { chromium, type BrowserContext, type Route } from 'playwright';
import { PROFILE_DIR } from './config';
import { encerrarSobras } from './memoria';

/**
 * Hosts de CDN públicos que, nesta rede, ficam travados via IPv6 (TCP conecta, TLS não completa)
 * e não fazem fallback para IPv4 — confirmado em 2026-11-24 (curl -4 = 200 em 0,3s; curl -6 = timeout).
 * Apenas recursos estáticos (GET/HEAD) desses hosts são buscados pelo Node forçando IPv4.
 * Nenhum cookie é encaminhado.
 */
const IPV4_ONLY_HOSTS = new Set(['content.powerapps.com']);

const DROP_REQ_HEADERS = new Set(['cookie', 'authorization', 'accept-encoding', 'host', 'connection']);
const DROP_RES_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie']);

function fetchIPv4(url: string, method: string, headers: Record<string, string>) {
  return new Promise<{ status: number; headers: Record<string, string>; body: Buffer }>((resolve, reject) => {
    const req = https.request(url, { method, family: 4, headers, timeout: 30000 }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (v !== undefined && !DROP_RES_HEADERS.has(k)) out[k] = Array.isArray(v) ? v.join(', ') : v;
        }
        resolve({ status: res.statusCode ?? 502, headers: out, body: Buffer.concat(chunks) });
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout IPv4')));
    req.on('error', reject);
    req.end();
  });
}

async function ipv4Route(route: Route) {
  const req = route.request();
  if (!['GET', 'HEAD'].includes(req.method())) return route.continue();
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers())) if (!DROP_REQ_HEADERS.has(k)) headers[k] = v;
  try {
    const res = await fetchIPv4(req.url(), req.method(), headers);
    await route.fulfill({ status: res.status, headers: res.headers, body: res.body });
  } catch {
    await route.abort('failed').catch(() => {});
  }
}

/**
 * Economia de memória do navegador sem janela (medida no portal real em 19/12/2026, docs/deploy-render.md §5).
 * Cada página continua em processo próprio de propósito: fechar a aba da lista devolve a memória dela na hora.
 * Não usar --single-process (instável) nem --disable-features (substituiria a lista do próprio Playwright).
 */
const ARGS_ECONOMIA = [
  '--disable-gpu',
  '--in-process-gpu', // sem um processo só para vídeo
  '--disable-site-isolation-trials', // sem um processo por iframe
  '--js-flags=--optimize-for-size',
  '--disk-cache-size=33554432',
];
/** O robô lê texto e clica em botões: imagens, vídeos e fontes não mudam nada para ele. */
const TIPOS_DISPENSAVEIS = new Set(['image', 'media', 'font']);
/** Assistente de IA (chat) de terceiros carregado pelo portal: 14 MB de JavaScript por página, sem relação com leads. */
const HOSTS_DISPENSAVEIS = /(^|\.)docana\.com$/i;

/** Em produção o Node não intermedeia o CDN: guardaria cada arquivo inteiro na memória. O problema de IPv6 é só da rede local. */
const CDN_PELO_NODE = process.env.NODE_ENV !== 'production';

const FECHAR_MS = 10_000;

/** Fecha o navegador; se ele travar, encerra os processos à força para não acumular. */
export async function fecharNavegador(context: BrowserContext | null, perfil: string): Promise<void> {
  if (!context) return;
  let prazo: NodeJS.Timeout | undefined;
  await Promise.race([context.close().catch(() => undefined), new Promise((ok) => (prazo = setTimeout(ok, FECHAR_MS)))]);
  clearTimeout(prazo);
  const n = encerrarSobras(perfil);
  if (n) console.warn(`[navegador] ${n} processo(s) do navegador não fecharam sozinhos e foram encerrados.`);
}

/**
 * Abre o Chromium visível com perfil persistente em .auth/chromium-profile.
 * A sessão (cookies/localStorage) fica no perfil do próprio Chromium, que no Windows
 * cifra os cookies via DPAPI do usuário — mais seguro que exportar um JSON em texto puro.
 */
export async function openBrowser(opcoes: { perfil?: string; headless?: boolean } = {}): Promise<BrowserContext> {
  const perfil = opcoes.perfil ?? PROFILE_DIR;
  fs.mkdirSync(perfil, { recursive: true });
  const headless = opcoes.headless ?? false;
  if (process.platform === 'linux') {
    // Nunca dois navegadores no mesmo perfil. As travas são de uma queda anterior: com o disco persistente do
    // Render, elas sobrevivem ao contêiner e impediriam a abertura.
    encerrarSobras(perfil);
    for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) fs.rmSync(path.join(perfil, f), { force: true });
  }
  const context = await chromium.launchPersistentContext(perfil, {
    headless,
    viewport: headless ? { width: 1366, height: 900 } : null,
    args: headless ? ['--disable-dev-shm-usage', ...ARGS_ECONOMIA] : ['--start-maximized'],
    locale: 'pt-BR',
    timezoneId: 'America/Bahia',
  });
  try {
    if (CDN_PELO_NODE) await context.route((url) => IPV4_ONLY_HOSTS.has(url.hostname), ipv4Route);
    if (headless)
      await context.route('**/*', (route) => {
        const req = route.request();
        return TIPOS_DISPENSAVEIS.has(req.resourceType()) || HOSTS_DISPENSAVEIS.test(new URL(req.url()).hostname) ? route.abort('blockedbyclient') : route.fallback();
      });
    // O tsx/esbuild injeta o helper __name em funções serializadas para page.evaluate.
    await context.addInitScript('globalThis.__name = globalThis.__name || ((fn) => fn);');
    return context;
  } catch (e) {
    await fecharNavegador(context, perfil);
    throw e;
  }
}
