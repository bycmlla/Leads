import type { BrowserContext, Request } from 'playwright';
import type { EventLogger } from './logger';
import { redactUrl } from './redact';

/**
 * Guarda SOMENTE LEITURA — instalada ANTES de qualquer navegação.
 *
 * Motivo (confirmado no código do portal, MD.Portal.Home.js): no primeiro carregamento da home
 * em cada sessão do navegador (sessionStorage "firstLogin" ausente), o portal chama sozinho
 * <AZURE_FUNCTIONS>/api/contato-atualizar-disponibilidade?disponibilidade=true → coloca o corretor ONLINE.
 * Além disso, mensagens SignalR "Health-Check" disparam POST atualizar-controle-usuario-on-off.
 *
 * Regras:
 *  - GET/HEAD/OPTIONS: liberados.
 *  - POST /SignIn no domínio do portal: liberado apenas enquanto `allowLogin` estiver ativo.
 *  - Leituras via POST conhecidas: negociação SignalR (/api/negotiate) e grades do Power Pages
 *    (/_services/entity-grid-data.json/ — endpoint de listagem, não grava).
 *  - Todo o resto (POST/PUT/PATCH/DELETE/MERGE) é abortado e registrado.
 */
export interface Guard {
  setAllowLogin(v: boolean): void;
  /** Libera, por tempo limitado, SOMENTE as escritas do próprio portal ao aceitar esta oportunidade (null = a da oferta aberta). */
  liberarAceite(guid: string | null, ms: number): void;
  /** Libera, por tempo limitado, SOMENTE a mudança de fase e a anotação desta oportunidade. */
  liberarRegistro(guid: string, ms: number): void;
}

export interface OpcoesGuarda {
  /**
   * Presença Online (requer autorização: PORTAL_ACOES_REAIS). Libera apenas as duas chamadas que o
   * PRÓPRIO portal faz: auto-Online da home (contato-atualizar-disponibilidade) e a resposta ao
   * Health-Check (atualizar-controle-usuario-on-off). Definido na abertura da sessão.
   */
  permitirPresenca?: boolean;
  /** Chamado a cada requisição de escrita bloqueada (para métricas/estado). */
  aoBloquear?: (info: { metodo: string; url: string }) => void;
}

/** Chamadas de presença feitas pelo próprio portal (docs/portal-go.md §4). */
const PRESENCA_PATHS = [/\/api\/contato-atualizar-disponibilidade$/i, /\/api\/atualizar-controle-usuario-on-off$/i];
/** Fluxo de aceite do próprio portal (docs/portal-go.md §5): PATCH da oportunidade e limpeza do motivo de descarte. */
const OPORTUNIDADE = /^\/_api\/opportunities\(([0-9a-f-]{36})\)(\/md_motivo_descarte\/\$ref)?$/i;

const READ_POST_PATHS = [
  /\/api\/negotiate$/i, // Azure Function de negociação SignalR
  /^\/_services\/entity-grid-data\.json\//i, // listas (entity list) do Power Pages
  /^\/_services\/entity-subgrid-data\.json\//i, // subgrades da ficha (somente leitura)
];
/** Negociação com o Azure SignalR Service (hub "usermonitor") — confirmado em 2026-11-24. */
const isSignalRNegotiate = (u: URL) => u.hostname.endsWith('.service.signalr.net') && /\/negotiate$/i.test(u.pathname);
/** Telemetria da Microsoft: bloqueada sem poluir o console. */
const isTelemetry = (u: URL) => u.hostname.endsWith('events.data.microsoft.com');

export async function installReadOnlyGuard(context: BrowserContext, log: EventLogger, portalUrl: string, opcoes: OpcoesGuarda = {}): Promise<Guard> {
  const portalOrigin = new URL(portalUrl).origin;
  let allowLogin = true;
  const permissoes: { tipo: 'aceite' | 'registro'; guid: string | null; ate: number }[] = [];
  const liberar = (tipo: 'aceite' | 'registro', guid: string | null, ms: number) => {
    const agora = Date.now();
    for (let i = permissoes.length - 1; i >= 0; i--) if (permissoes[i].ate < agora) permissoes.splice(i, 1);
    permissoes.push({ tipo, guid: guid?.toLowerCase() ?? null, ate: agora + ms });
  };
  const escritaLiberada = (req: Request, u: URL): boolean => {
    if (u.origin !== portalOrigin) return false;
    const metodo = req.method();
    const alvo = OPORTUNIDADE.exec(u.pathname);
    return permissoes.some((p) => {
      if (p.ate < Date.now()) return false;
      if (alvo) {
        const certa = !p.guid || p.guid === alvo[1].toLowerCase();
        return certa && (alvo[2] ? metodo === 'DELETE' && p.tipo === 'aceite' : metodo === 'PATCH');
      }
      // Anotação: só a que o corpo vincula a esta oportunidade.
      return p.tipo === 'registro' && metodo === 'POST' && /^\/_api\/annotations$/i.test(u.pathname) && !!p.guid && (req.postData() ?? '').toLowerCase().includes(p.guid);
    });
  };

  const isAllowed = (req: Request): boolean => {
    const method = req.method();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
    const u = new URL(req.url());
    if (allowLogin && u.origin === portalOrigin && /^\/signin\/?$/i.test(u.pathname)) return true;
    if (opcoes.permitirPresenca && method === 'POST' && PRESENCA_PATHS.some((re) => re.test(u.pathname))) return true;
    if (escritaLiberada(req, u)) return true;
    return isSignalRNegotiate(u) || READ_POST_PATHS.some((re) => re.test(u.pathname));
  };

  // Impede o auto-Online do primeiro acesso (Home.OnLoad) e o falso indicador "Online" local.
  // Apenas grava a mesma chave que o portal usa para marcar "já executado nesta sessão".
  if (!opcoes.permitirPresenca) {
    await context.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('firstLogin')) sessionStorage.setItem('firstLogin', 'true');
      } catch {}
    });
  }

  await context.route('**/*', (route) => {
    const req = route.request();
    if (isAllowed(req)) return route.fallback();
    const u = new URL(req.url());
    if (isTelemetry(u)) log.event('telemetria-bloqueada', { host: u.hostname }, false);
    else {
      log.event('escrita-bloqueada', { metodo: req.method(), url: redactUrl(req.url()), tipo: req.resourceType() }, false);
      opcoes.aoBloquear?.({ metodo: req.method(), url: redactUrl(req.url()) });
    }
    return route.abort('blockedbyclient');
  });

  return {
    setAllowLogin: (v) => (allowLogin = v),
    liberarAceite: (guid, ms) => liberar('aceite', guid, ms),
    liberarRegistro: (guid, ms) => liberar('registro', guid, ms),
  };
}
