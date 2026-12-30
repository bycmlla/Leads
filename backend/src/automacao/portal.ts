/**
 * Sessão do Portal GO executada pelo servidor para UM corretor (refatorado de scripts/observe.ts).
 *
 * Somente leitura por padrão: a guarda (lib/guard.ts) aborta qualquer escrita. Com autorização no
 * servidor (PORTAL_ACOES_REAIS=true) e a automação ligada, libera apenas:
 *   • presença: as chamadas que o PRÓPRIO portal faz para ficar Online / responder ao Health-Check;
 *   • aceite: o PATCH desta oportunidade, por tempo curto, durante o clique no botão do portal.
 *     Dois caminhos, ambos do próprio portal (MD.Portal.SignalRNewLead.js):
 *       1. oferta ao vivo  → janela "Novo Lead para ser aceito!" (#md-modal-openLead-00<guid>);
 *       2. oferta perdida  → ao abrir a ficha, janela "Lead ainda não aceito!" (#md-modal-newLead-00<guid>).
 *   • registro do primeiro contato: subfase e anotação DESTA oportunidade, depois do envio pelo WhatsApp.
 * Nenhum seletor ou confirmação é inventado: usamos os elementos documentados em docs/portal-go.md.
 *
 * Trabalhos independentes (um não espera o outro):
 *   • aceite    — página principal: aviso do SignalR + vigia da janela a cada 2 s, executado na hora;
 *   • lista     — a cada minuto e após cada oferta; a cada 10 min, também os descartados ("Oportunidades perdidas");
 *   • extração  — fila durável: ficha do cliente (e-mail, campanha) e preparo da mensagem;
 *   • registro  — fila durável: fase e anotação no GO CRM.
 * Memória: no máximo DUAS páginas abertas — a principal, fixa, e uma aba temporária dividida por lista, extração e
 * registro. A aba é fechada ao terminar (devolve a memória dela); deixá-la aberta custaria mais.
 */
import path from 'node:path';
import type { BrowserContext, Locator, Page } from 'playwright';
import { ensureLoggedIn, getAuthState, LOGIN_SELECTORS } from '../auth/session';
import { getPrisma } from '../db/client';
import { normalizarMdvop, normalizarTelefone } from '../db/normalize';
import { abrirSessaoPortal, registrarEvento, registrarOcorrencia, salvarLead, type TarefaReservada } from '../db/repositorio';
import { fecharNavegador, openBrowser } from '../lib/browser';
import type { PortalConfig } from '../lib/config';
import { installReadOnlyGuard, type Guard } from '../lib/guard';
import { EventLogger } from '../lib/logger';
import { redactText, safeError } from '../lib/redact';
import { parseDataHoraPortal } from '../lib/time';
import { AMBIENTE, DIR_PERFIS_NAVEGADOR } from '../servidor/ambiente';
import { completarNome, escreverAceitosHoje, lembrarNome, tituloAceite } from '../servicos/aceites';
import { automacaoHabilitada, registrarAtividade } from '../servicos/atividades';
import { gravarDescartes } from '../servicos/descartes';
import { lerIntegracao, salvarIntegracao } from '../servicos/integracoes';
import { agendarFaseNoPortal, faseEmAndamento, leadAceito, marcarExecucao, prepararEEnviar, processarLeadCapturado, registrarInteracao, type LeadCapturado } from '../servicos/leads';
import { notificarTelegram } from '../servicos/telegram';
import { lerDescartes } from './descartes';
import { acordarFila, AdiarTarefa, filaExtracao, filaRegistro, Trabalhador } from './filas';

const RS = String.fromCharCode(0x1e);
const GUID = /^[0-9a-f-]{36}$/i;
const URL_FICHA = '/oportunidades/detalhes-oportunidade/?id=';
/** Recarga preventiva da página principal (só sem oferta aberta): evita página velha depois de horas. */
const RECARGA_MS = 2 * 3600_000;
const VIGIA_MS = 2_000;
const MAX_TENTATIVAS_OFERTA = 3;
/** Servidor com pouco processador: o portal pode levar mais de um minuto para montar a página. */
const NAVEGAR_MS = 120_000;
const CARREGAR_MS = 120_000;
/** Depois de uma leitura da lista que durou X, espera pelo menos 3X: sobra processador para o aceite. */
const FOLGA_LEITURA = 3;
/** O descarte não é urgente: aproveita uma leitura da lista de tempos em tempos. */
const DESCARTES_MS = 10 * 60_000;
/** Leads criados até 15 min antes da primeira ativação ainda contam como novos. */
const FOLGA_LINHA_DE_BASE_MS = 15 * 60_000;

/** Registro pedido no GO CRM após o primeiro contato. */
export const ANOTACAO = { titulo: 'Tentativa de contato', descricao: 'Feito a primeira tentativa de contato.' };
const SUBFASE_CONTATO = 'Lead em tentativa de contato';

export type EstadoSessao = 'INICIANDO' | 'ATIVO' | 'RECONECTANDO' | 'DESCONECTADO' | 'ERRO' | 'AGUARDANDO_INTERVENCAO';

export interface OpcoesSessao {
  corretorId: string;
  credenciais: PortalConfig;
  /** Libera presença Online (somente com PORTAL_ACOES_REAIS e automação ligada). */
  permitirPresenca: boolean;
  /** Consultado a cada oferta de lead: aceite real autorizado e ligado agora? */
  aceiteLiberado: () => Promise<boolean>;
  /** Consultado a cada lead novo: abrir a ficha e "Meus Leads"? Só quando o WhatsApp vai usar o telefone de lá. */
  capturaLigada: () => Promise<boolean>;
  /** Consultado a cada registro no GO CRM: autorizado e ligado agora? */
  registroLigado?: () => Promise<boolean>;
  aoMudar: () => void;
}

interface LinhaGrade {
  id: string;
  mdvop: string | null;
  cliente: string | null;
  nomeExibicao: string | null;
  empreendimento: string | null;
  canal: string | null;
  midia: string | null;
  telefone: string | null;
  etapa: string | null;
  subEtapa: string | null;
  criadoEm: string | null;
  expiraEm: string | null;
  link: string | null;
}

export class SessaoPortalRobo {
  estado: EstadoSessao = 'INICIANDO';
  detalhe = 'Abrindo o navegador no servidor…';
  presenca: 'ONLINE' | 'OFFLINE' | 'DESCONHECIDA' = 'DESCONHECIDA';
  signalr: string | null = null;
  contatoId: string | null = null;
  iniciadoEm = new Date();
  ultimaLeituraEm: Date | null = null;
  escritasBloqueadas = 0;
  /** O portal mandou uma aba para o login: a sessão expirou (a página principal sozinha não percebe). */
  expirada = false;
  /** Leads criados antes disso são importados sem mensagem automática. Definida na 1ª ativação e guardada no banco. */
  linhaDeBase = new Date();

  private contexto: BrowserContext | null = null;
  private pagina: Page | null = null;
  private guarda: Guard | null = null;
  private log: EventLogger;
  private lendo = false;
  private reler = false;
  private encerrando = false;
  private agendada: NodeJS.Timeout | null = null;
  /** Aceites e recargas da página principal, um de cada vez. */
  private fila: Promise<unknown> = Promise.resolve();
  /** Uma aba extra por vez: lista e fichas (conferência, extração e registro). */
  private filaAba: Promise<unknown> = Promise.resolve();
  private naFila = 0;
  private naAba = 0;
  /** GUID da oportunidade → momento em que o portal confirmou o aceite feito por este robô. */
  private aceites = new Map<string, Date>();
  private ofertas = new Map<string, { tentativas: number; proximaEm: number; emCurso: boolean }>();
  private conferindo = new Set<string>();
  /** Última versão processada de cada linha da lista (evita regravar o que não mudou). */
  private vistas = new Map<string, string>();
  private trabalhadores: Trabalhador[] = [];
  private vigia: NodeJS.Timeout | null = null;
  private recarregadaEm = Date.now();
  private leitura = { fim: 0, duracao: 0 };
  private descartesEm = 0;
  private problemas = { estado: 0, canal: 0 };
  private ultimoHealthCheck = 0;

  constructor(private readonly o: OpcoesSessao) {
    this.log = new EventLogger(`robo-${o.corretorId.slice(-8)}`, [o.credenciais.login, o.credenciais.senha], { rotulo: `robo ${o.corretorId.slice(-8)}` });
  }

  private get perfil() {
    return path.join(DIR_PERFIS_NAVEGADOR, this.o.corretorId);
  }

  /** Aceite, recarga ou oferta na tela: momento em que o navegador não pode ser reaberto. */
  async ocupada(): Promise<boolean> {
    return this.estado === 'INICIANDO' || this.estado === 'RECONECTANDO' || this.naFila > 0 || this.naAba > 0 || [...this.ofertas.values()].some((o) => o.emCurso) || (await this.ofertaPendente());
  }

  private mudar(estado: EstadoSessao, detalhe: string) {
    if (this.estado === estado && this.detalhe === detalhe) return;
    this.estado = estado;
    this.detalhe = detalhe;
    this.log.event('estado', { estado, detalhe });
    this.o.aoMudar();
  }

  async iniciar() {
    const db = getPrisma();
    const perfil = this.perfil;
    this.contexto = await openBrowser({ perfil, headless: AMBIENTE.playwrightHeadless });
    if (this.encerrando) {
      // Parada solicitada enquanto o navegador abria.
      await fecharNavegador(this.contexto, perfil);
      throw new Error('Sessão cancelada durante a abertura.');
    }
    this.guarda = await installReadOnlyGuard(this.contexto, this.log, this.o.credenciais.url, {
      permitirPresenca: this.o.permitirPresenca,
      aoBloquear: () => this.escritasBloqueadas++,
    });
    this.pagina = this.contexto.pages()[0] ?? (await this.contexto.newPage());
    this.escutarSignalR(this.pagina);
    this.pagina.on('crash', () => this.mudar('DESCONECTADO', 'A página do portal travou no navegador do servidor.'));
    this.contexto.on('close', () => {
      if (!this.encerrando) this.mudar('DESCONECTADO', AMBIENTE.playwrightHeadless ? 'O navegador do servidor foi fechado inesperadamente.' : 'A janela do navegador do robô foi fechada. Ela será reaberta: pode minimizar, mas não feche.');
    });

    this.mudar('INICIANDO', 'Entrando no Portal GO…');
    try {
      await ensureLoggedIn(this.pagina, this.log, this.o.credenciais, { aguardarIntervencao: false });
    } catch (e) {
      const msg = safeError(e, [this.o.credenciais.login, this.o.credenciais.senha]);
      if (msg.startsWith('INTERVENCAO_NECESSARIA')) {
        this.mudar('AGUARDANDO_INTERVENCAO', 'O portal pediu verificação humana (CAPTCHA/MFA). Faça um login manual para liberar a sessão.');
        await db.sessaoPortal.updateMany({ where: { corretorId: this.o.corretorId, status: 'ATIVA' }, data: { status: 'AGUARDANDO_INTERVENCAO' } });
        return;
      }
      throw e;
    }
    this.guarda.setAllowLogin(false);
    await abrirSessaoPortal(db, this.o.corretorId, { perfilNavegador: path.basename(perfil), maquina: AMBIENTE.instancia });

    await this.carregarMemoria();
    await escreverAceitosHoje(this.o.corretorId).catch(() => undefined);
    await this.prepararPagina();
    this.mudar('ATIVO', this.o.permitirPresenca ? 'Sessão aberta no servidor; presença controlada pelo próprio portal.' : 'Sessão aberta no servidor em modo somente leitura.');
    this.vigia = setInterval(() => void this.vigiarOfertas().catch(() => undefined), VIGIA_MS);
    await this.reconciliar();
    if (this.encerrando) return;
    this.trabalhadores = [new Trabalhador(filaExtracao(this.o.corretorId), (t) => this.extrair(t)), new Trabalhador(filaRegistro(this.o.corretorId), (t) => this.registrarContato(t))];
    for (const t of this.trabalhadores) t.iniciar();
  }

  /** O que precisa sobreviver a reinicializações: início do monitoramento e aceites já feitos pelo robô. */
  private async carregarMemoria() {
    const { corretorId } = this.o;
    const salva = Date.parse(String((await lerIntegracao(corretorId, 'PORTAL')).config.linhaDeBase ?? ''));
    this.linhaDeBase = new Date(salva || Date.now() - FOLGA_LINHA_DE_BASE_MS);
    if (!salva) await salvarIntegracao(corretorId, 'PORTAL', { config: { linhaDeBase: this.linhaDeBase.toISOString() } });
    const feitos = await getPrisma().eventoOportunidade.findMany({ where: { corretorId, tipo: 'Aceite-robo', recebidoEm: { gte: new Date(Date.now() - 7 * 86_400_000) } }, select: { portalOportunidadeId: true, recebidoEm: true } });
    for (const e of feitos) if (e.portalOportunidadeId) this.aceites.set(e.portalOportunidadeId, e.recebidoEm);
  }

  /** Página principal na home (onde o portal se marca Online) com o usuário identificado. */
  private async prepararPagina() {
    const p = this.pagina!;
    if (new URL(p.url()).pathname !== '/') await p.goto(new URL('/', this.o.credenciais.url).toString(), { waitUntil: 'domcontentloaded', timeout: NAVEGAR_MS });
    // Primeiro quem é o usuário: sem isso, uma oferta que chegasse durante a espera seria ignorada.
    this.contatoId = await p
      .waitForFunction(() => (window as any)?.Microsoft?.Dynamic365?.Portal?.User?.contactId ?? null, undefined, { timeout: 15_000 })
      .then((h) => h.jsonValue())
      .catch(() => null);
    await this.esperarPortal();
    this.recarregadaEm = Date.now();
    await this.lerEstadoPagina();
    // O portal se marca Online ao abrir a home; se a resposta dele ainda não apareceu, insiste já.
    if (this.o.permitirPresenca && this.presenca !== 'ONLINE') await this.pedirOnline();
  }

  /**
   * O portal só liga o botão "Online" e o canal de leads no evento "load" (MD.Portal.AtualizarContatoOnlineOffline.js).
   * Antes disso a tela mostra "Offline" e um clique não faz nada.
   */
  private async esperarPortal() {
    const p = this.pagina!;
    const t0 = Date.now();
    await p.waitForLoadState('load', { timeout: CARREGAR_MS }).catch(() => undefined);
    const canal = await p
      .waitForFunction(() => (window as any).MD?.Portal?.SignalRNewLead?.connection?.connectionState === 'Connected', undefined, { timeout: 30_000, polling: 500 })
      .then(() => true, () => false);
    this.log.event('portal-carregado', { segundos: Math.round((Date.now() - t0) / 1000), canalDeLeads: canal });
  }

  /** Aciona a opção "Online" do menu do próprio portal e confere na consulta do portal se ela valeu. */
  private async pedirOnline(): Promise<boolean> {
    for (let i = 1; i <= 3 && !this.encerrando; i++) {
      await this.pagina!.evaluate(() => (document.querySelector('.md-dropdown-profile #md-online, #md-online') as HTMLElement | null)?.click()).catch(() => undefined);
      await this.pagina!.waitForTimeout(3_000).catch(() => undefined);
      await this.lerEstadoPagina();
      if (this.presenca === 'ONLINE') break;
    }
    this.log.event('pedido-online', { presenca: this.presenca });
    return this.presenca === 'ONLINE';
  }

  /**
   * Aciona a opção "Offline" do menu do próprio portal (mesma rota de disponibilidade do "Online").
   * Usado quando o aceite é desligado ou o plantão termina: sem isso o portal continuaria oferecendo leads.
   */
  async ficarOffline(): Promise<boolean> {
    const p = this.pagina;
    if (!this.o.permitirPresenca || !p || p.isClosed() || this.presenca !== 'ONLINE') return false;
    for (let i = 1; i <= 2; i++) {
      await p.evaluate(() => (document.querySelector('.md-dropdown-profile #md-offline, #md-offline') as HTMLElement | null)?.click()).catch(() => undefined);
      await p.waitForTimeout(3_000).catch(() => undefined);
      await this.lerEstadoPagina().catch(() => undefined);
      if ((this.presenca as string) === 'OFFLINE') break;
    }
    this.log.event('pedido-offline', { presenca: this.presenca });
    return (this.presenca as string) === 'OFFLINE';
  }

  /** Verificação periódica (chamada pelo gerenciador). Retorna false se a sessão caiu e precisa ser reaberta. */
  async verificar(): Promise<boolean> {
    if (!this.pagina || this.pagina.isClosed() || this.estado === 'DESCONECTADO') {
      this.mudar('DESCONECTADO', this.estado === 'DESCONECTADO' ? this.detalhe : 'Página do portal fechada.');
      return false;
    }
    if (this.estado === 'AGUARDANDO_INTERVENCAO') return false;
    const auth = this.expirada ? 'login-form' : await getAuthState(this.pagina).catch(() => 'unknown' as const);
    if (auth === 'challenge') {
      this.mudar('AGUARDANDO_INTERVENCAO', 'O portal pediu verificação humana (CAPTCHA/MFA).');
      return false;
    }
    if (auth === 'login-form' && !(await this.reentrar())) return false;
    if (auth === 'unknown') {
      // Página em branco, erro 5xx ou carregando: recarrega; insistindo, reabre a sessão inteira.
      if (++this.problemas.estado >= 4) {
        this.mudar('DESCONECTADO', 'A página do portal parou de responder.');
        return false;
      }
      if (this.problemas.estado >= 2) await this.recarregar('pagina-irreconhecivel');
    } else this.problemas.estado = 0;
    await this.manterOnline();
    if (this.estado !== 'ATIVO') this.mudar('ATIVO', 'Sessão restabelecida.');
    if (Date.now() - this.leitura.fim >= this.leitura.duracao * FOLGA_LEITURA) void this.reconciliar();
    return true;
  }

  private async reentrar(): Promise<boolean> {
    const entrou = await this.emFila(async () => {
      this.mudar('RECONECTANDO', 'A sessão do portal expirou. Entrando novamente…');
      this.guarda?.setAllowLogin(true);
      try {
        await ensureLoggedIn(this.pagina!, this.log, this.o.credenciais, { aguardarIntervencao: false });
        await abrirSessaoPortal(getPrisma(), this.o.corretorId, { maquina: AMBIENTE.instancia });
        this.expirada = false;
        return true;
      } catch (e) {
        const msg = safeError(e, [this.o.credenciais.login, this.o.credenciais.senha]);
        if (msg.startsWith('INTERVENCAO_NECESSARIA')) this.mudar('AGUARDANDO_INTERVENCAO', 'O portal pediu verificação humana (CAPTCHA/MFA).');
        else this.mudar('ERRO', `Não foi possível entrar novamente: ${msg}`);
        return false;
      } finally {
        this.guarda?.setAllowLogin(false);
      }
    });
    if (entrou) await this.prepararPagina().catch(() => undefined);
    return entrou;
  }

  private emFila<T>(fn: () => Promise<T>): Promise<T> {
    this.naFila++;
    const r = this.fila.then(fn, fn).finally(() => this.naFila--);
    this.fila = r.catch(() => undefined);
    return r;
  }

  /** Uma aba temporária por vez, separada da página principal (que nunca sai da home). */
  private emAba<T>(fn: (aba: Page) => Promise<T>): Promise<T> {
    const tarefa = async () => {
      if (!this.contexto || this.encerrando) throw new Error('Sessão encerrada.');
      const aba = await this.contexto.newPage();
      try {
        return await fn(aba);
      } finally {
        await aba.close().catch(() => undefined);
      }
    };
    this.naAba++;
    const r = this.filaAba.then(tarefa, tarefa).finally(() => this.naAba--);
    this.filaAba = r.catch(() => undefined);
    return r;
  }

  /** Recarrega a home como um novo acesso: é o próprio portal que se marca Online (docs/portal-go.md §4). */
  private async recarregar(motivo: string) {
    await this.emFila(async () => {
      this.log.event('recarregar-home', { motivo, presenca: this.presenca, signalr: this.signalr });
      await this.pagina!.evaluate(() => sessionStorage.removeItem('firstLogin')).catch(() => undefined);
      await this.pagina!.goto(new URL('/', this.o.credenciais.url).toString(), { waitUntil: 'domcontentloaded', timeout: NAVEGAR_MS }).catch((e) => this.log.event('erro-recarregar', { erro: safeError(e) }));
    });
    // Fora da fila: a espera pode ser longa e não pode segurar o aceite de um lead que chegue agora.
    await this.prepararPagina().catch(() => undefined);
  }

  /**
   * Disponibilidade REAL: pergunta ao portal (a mesma consulta que ele usa), não confia no desenho da tela.
   * Offline → aciona a opção "Online" do próprio menu do portal; canal de leads caído → recarrega a home.
   */
  private async manterOnline() {
    await this.lerEstadoPagina();
    if (!this.pagina) return;
    this.problemas.canal = this.signalr === 'Connected' ? 0 : this.problemas.canal + 1;
    if (this.o.permitirPresenca && this.presenca === 'OFFLINE') {
      await registrarOcorrencia(getPrisma(), { corretorId: this.o.corretorId, severidade: 'AVISO', categoria: 'PORTAL', codigo: 'PRESENCA_OFFLINE', mensagem: 'O portal mostrou a corretora Offline; o robô pediu para voltar a Online.' }).catch(() => undefined);
      if (!(await this.pedirOnline())) await this.recarregar('continua-offline');
    }
    // O portal reconecta sozinho em até 60 s; só intervém se o canal continuar fora em duas verificações.
    if (this.problemas.canal >= 2) {
      this.problemas.canal = 0;
      await this.recarregar('canal-de-leads-caido');
    } else if (Date.now() - this.recarregadaEm > RECARGA_MS && !(await this.ofertaPendente())) await this.recarregar('preventiva');
  }

  private async lerEstadoPagina() {
    if (!this.pagina) return;
    const antes = this.presenca;
    const st = await this.pagina
      .evaluate(async () => {
        const w = window as any;
        const id = w.Microsoft?.Dynamic365?.Portal?.User?.contactId;
        let real: string | null = null;
        try {
          const consulta = w.MD.Portal.Repositorio.QuerySelectFetchFromAction('contatoOnlineOffline', id);
          let r: any = await Promise.race([consulta, new Promise((ok) => setTimeout(ok, 10_000, null))]);
          if (typeof r === 'string') r = JSON.parse(r);
          if (r?.md_disponibilidade != null) real = String(r.md_disponibilidade);
        } catch {
          /* usa o indicador da tela */
        }
        // Enquanto a página carrega, o indicador da tela ainda não vale: diria "Offline" para quem está Online.
        const tela = document.readyState === 'complete' ? (document.querySelector('#md-inicio')?.getAttribute('title') ?? null) : null;
        return { signalR: w.MD?.Portal?.SignalRNewLead?.connection?.connectionState ?? null, real, tela };
      })
      .catch(() => null);
    if (!st) return;
    this.signalr = st.signalR === null ? null : String(st.signalR);
    const valor = (st.real ?? st.tela ?? '').trim();
    this.presenca = /^(true|online)$/i.test(valor) ? 'ONLINE' : /^(false|offline)$/i.test(valor) ? 'OFFLINE' : 'DESCONHECIDA';
    if (antes !== this.presenca) this.log.event('presenca', { antes, agora: this.presenca, fonte: st.real === null ? 'tela' : 'consulta-do-portal', signalr: this.signalr });
  }

  // ------------------------------------------------------------------- SignalR

  private escutarSignalR(page: Page) {
    page.on('websocket', (ws) => {
      ws.on('framereceived', ({ payload }) => {
        const texto = typeof payload === 'string' ? payload : payload.toString('utf8');
        for (const parte of texto.split(RS).filter(Boolean)) {
          let msg: any;
          try {
            msg = JSON.parse(parte);
          } catch {
            continue;
          }
          if (msg.type !== 1 || msg.target !== 'newMessage') continue;
          const m = msg.arguments?.[0] ?? {};
          const tipo = String(m.tipomensagem ?? '');
          if (!this.contatoId || String(m.usuarioid ?? '').toLowerCase() !== this.contatoId.toLowerCase()) continue;
          if (/^Health-Check$/i.test(tipo)) {
            // Intervalo real entre verificações do portal: base para confirmar a regra de disponibilidade.
            this.log.event('health-check', { segundosDesdeOAnterior: this.ultimoHealthCheck ? Math.round((Date.now() - this.ultimoHealthCheck) / 1000) : null }, false);
            this.ultimoHealthCheck = Date.now();
          }
          if (!/^Lead-/i.test(tipo)) continue;
          void this.aoOfertaSignalR(tipo, m).catch((e) => this.log.event('erro-signalr', { erro: safeError(e) }));
        }
      });
    });
  }

  private async aoOfertaSignalR(tipo: string, m: Record<string, unknown>) {
    const oportunidade = typeof m.leadid === 'string' && GUID.test(m.leadid) ? m.leadid.toLowerCase() : null;
    // Aceitar vem antes de tudo: a oferta expira. O registro do evento corre em paralelo.
    // Sem identificador na mensagem, quem aceita é a vigia da janela (que traz o GUID).
    const aceite = /aceitar/i.test(tipo) && oportunidade ? this.tratarOferta(oportunidade, 20_000) : undefined;
    const registro = registrarEvento(getPrisma(), this.o.corretorId, {
      tipo,
      canal: 'SIGNALR',
      portalOportunidadeId: oportunidade,
      resumo: {
        campanha: m.campanha ? redactText(String(m.campanha), 80) : undefined,
        produto: m.produto ? redactText(String(m.produto), 80) : undefined,
        canal_origem: m.canal_origem ? redactText(String(m.canal_origem), 60) : undefined,
      },
    });
    this.log.event('oferta-signalr', { tipo });
    await Promise.allSettled([aceite, registro]);
    // A oportunidade aparece na grade depois do aceite/atribuição: lê logo em seguida.
    this.agendarLeitura(2_000);
  }

  /** GUIDs das janelas "Novo Lead para ser aceito!" visíveis agora na página principal. */
  private async ofertasAbertas(): Promise<string[]> {
    if (!this.pagina || this.pagina.isClosed()) return [];
    return this.pagina
      .evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>('[id^="md-modal-openLead-00"]'))
          .filter((m) => m.getClientRects().length && /Novo Lead para ser aceito!/i.test(m.textContent ?? ''))
          .map((m) => m.id.slice('md-modal-openLead-00'.length).toLowerCase()),
      )
      .catch(() => []);
  }

  /**
   * Há oferta na tela que o robô ainda vai tentar aceitar? Janelas que ele não aceitará (já perdidas, tentativas
   * esgotadas, aceite desligado) ficam abertas na página e não podem impedir a recarga nem a reabertura.
   */
  private async ofertaPendente(): Promise<boolean> {
    const abertas = (await this.ofertasAbertas()).filter((g) => !this.aceites.has(g) && (this.ofertas.get(g)?.tentativas ?? 0) < MAX_TENTATIVAS_OFERTA);
    return abertas.length > 0 && (await this.o.aceiteLiberado());
  }

  /** Rede de segurança do aviso do SignalR: olha a tela a cada 2 s, como uma pessoa faria. */
  private async vigiarOfertas() {
    if (this.estado !== 'ATIVO') return;
    for (const guid of await this.ofertasAbertas()) {
      const o = this.ofertas.get(guid);
      if (!GUID.test(guid) || this.aceites.has(guid) || o?.emCurso || (o && (o.tentativas >= MAX_TENTATIVAS_OFERTA || Date.now() < o.proximaEm))) continue;
      void registrarEvento(getPrisma(), this.o.corretorId, { tipo: 'Lead-aceitar', canal: 'DOM', portalOportunidadeId: guid }).catch(() => undefined);
      void this.tratarOferta(guid, 5_000)
        .then((ok) => ok && this.agendarLeitura(2_000))
        .catch((e) => this.log.event('erro-aceite', { erro: safeError(e) }));
    }
  }

  /** Caminho 1: janela aberta pelo portal na página principal. Uma execução por oportunidade, qualquer que seja o aviso. */
  private async tratarOferta(guid: string, esperaMs: number): Promise<boolean> {
    const o = this.ofertas.get(guid) ?? { tentativas: 0, proximaEm: 0, emCurso: false };
    if (this.aceites.has(guid) || o.emCurso) return false;
    o.emCurso = true;
    this.ofertas.set(guid, o);
    try {
      if (!(await this.o.aceiteLiberado())) return false;
      o.tentativas++;
      return await this.emFila(async () => {
        if (!this.pagina) return false;
        const janela = this.pagina.locator(`#md-modal-openLead-00${guid}`).filter({ hasText: 'Novo Lead para ser aceito!' }).first();
        return this.clicarAceitar(this.pagina, janela, guid, esperaMs, 'ao vivo');
      });
    } finally {
      o.emCurso = false;
      o.proximaEm = Date.now() + 15_000;
    }
  }

  /**
   * Aceite pelo próprio botão do portal. Só é chamado com autorização no servidor e automação ligada.
   * O mesmo id de botão existe em outras janelas, então exige a janela certa (id + título) e o texto "Aceitar".
   * Sucesso = resposta 2xx do PATCH que o portal faz para ESTA oportunidade; o resto é registrado como falha.
   */
  private async clicarAceitar(pagina: Page, janela: Locator, guid: string, esperaMs: number, caminho: string, nomeLista: string | null = null): Promise<boolean> {
    const { corretorId } = this.o;
    const inicio = Date.now();
    const falha = async (codigo: string, mensagem: string) => {
      this.log.event('aceite', { ok: false, codigo });
      await registrarOcorrencia(getPrisma(), { corretorId, severidade: 'ERRO', categoria: 'PORTAL', codigo, mensagem });
      await marcarExecucao(corretorId, 'aceite_automatico', false, mensagem);
      await registrarAtividade({ corretorId, tipo: 'ACEITE_FALHOU', titulo: 'Lead não foi aceito', descricao: mensagem, gravidade: 'ERRO', origem: 'ROBO', evento: 'lead' });
      await notificarTelegram(corretorId, 'ERRO', `⚠️ Um lead chegou e o robô não conseguiu aceitar. Confira o Portal GO agora.\n${mensagem}`);
      return false;
    };
    const botao = janela.locator('button#md-proximo', { hasText: /^\s*Aceitar\s*$/i });
    try {
      await botao.waitFor({ state: 'visible', timeout: esperaMs });
    } catch {
      return falha('ACEITE_SEM_BOTAO', `Oferta recebida, mas o botão de aceite do portal não apareceu em ${esperaMs / 1000} s.`);
    }
    this.guarda?.liberarAceite(guid, 40_000);
    // Só para avisar quem foi aceito; corre em paralelo e nunca atrasa o clique.
    const nomeJanela = janela.locator('.md-lead-info h2').first().innerText({ timeout: 1_000 }).then((t) => t.replace(/\s+/g, ' ').trim().slice(0, 120) || null, () => null);
    const resposta = pagina
      .waitForResponse((r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname.toLowerCase() === `/_api/opportunities(${guid})`, { timeout: 30_000 })
      .catch(() => null);
    // Se o lead já foi para outra pessoa, o portal avisa na tela e NÃO grava nada. Avisos de antes não contam.
    await pagina.evaluate(() => document.querySelectorAll('#md-toast .md-toast').forEach((e) => e.remove())).catch(() => undefined);
    const aviso = pagina.locator('#md-toast .md-toast-danger-text').last();
    const recusado = aviso
      .waitFor({ state: 'visible', timeout: 30_000 })
      .then(() => new Promise<null>((ok) => setTimeout(ok, 1_500, null)), () => resposta);
    // Outra janela pode estar por cima (duas ofertas juntas): nesse caso aciona o botão direto.
    await botao.click({ timeout: 3_000 }).catch(() => botao.dispatchEvent('click', undefined, { timeout: 3_000 }).catch(() => undefined));
    const r = await Promise.race([resposta, recusado]);
    if (!r) {
      const texto = redactText(await aviso.innerText({ timeout: 500 }).catch(() => ''), 150);
      if (texto) return falha('ACEITE_PERDIDO', `O portal não associou o lead à corretora: ${texto}`);
      return falha('ACEITE_FALHOU', 'O portal não confirmou o aceite (sem resposta em 30 s).');
    }
    if (!r.ok()) return falha('ACEITE_FALHOU', `O portal não confirmou o aceite (status ${r.status()}). O lead pode ter ido para outra pessoa.`);
    const agora = new Date();
    const reacaoMs = agora.getTime() - inicio;
    this.aceites.set(guid, agora);
    this.log.event('aceite', { ok: true, reacaoMs, caminho });
    // Gravado antes de tudo: se o servidor cair agora, o lead continua reconhecido como aceito pelo robô.
    await registrarEvento(getPrisma(), corretorId, { tipo: 'Aceite-robo', canal: 'DOM', portalOportunidadeId: guid, recebidoEm: agora, resumo: { reacaoMs, caminho } });
    const nome = (await nomeJanela) ?? nomeLista;
    lembrarNome(guid, nome);
    await marcarExecucao(corretorId, 'aceite_automatico', true);
    const titulo = await tituloAceite(corretorId, agora, nome);
    console.log(`[aceite] ${titulo}`);
    void escreverAceitosHoje(corretorId).catch(() => undefined);
    const seg = (reacaoMs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    await registrarAtividade({ corretorId, tipo: 'LEAD_ACEITO', titulo, descricao: `O Portal GO confirmou o aceite em ${seg} s.`, gravidade: 'SUCESSO', origem: 'ROBO', evento: 'lead' });
    await notificarTelegram(corretorId, 'LEAD_ACEITO', `✅ ${titulo}. Buscando os dados do cliente…`);
    return true;
  }

  // ------------------------------------------------------------------- grade de oportunidades

  agendarLeitura(ms: number) {
    if (this.agendada) clearTimeout(this.agendada);
    this.agendada = setTimeout(() => void this.reconciliar().catch(() => undefined), ms);
  }

  /** Lê a primeira página da grade em uma aba separada (GET + listagem do Power Pages, ambos somente leitura). */
  async reconciliar() {
    if (!this.contexto || this.estado !== 'ATIVO') return;
    // Leitura em curso pode ter começado antes do lead aparecer: repete assim que terminar.
    if (this.lendo) {
      this.reler = true;
      return;
    }
    this.lendo = true;
    this.reler = false;
    const inicio = Date.now();
    try {
      const linhas = await this.emAba(async (aba) => {
        // Aqui só se leem textos da tabela: a formatação não é carregada.
        await aba.route('**/*', (rota) => (rota.request().resourceType() === 'stylesheet' ? rota.abort('blockedbyclient') : rota.fallback()));
        const base = new URL(this.o.credenciais.url).origin;
        await aba.goto(`${base}/oportunidades/`, { waitUntil: 'domcontentloaded', timeout: NAVEGAR_MS });
        // "attached": uma lista vazia não tem altura e nunca ficaria "visível". Sessão vencida cai na tela de login.
        await aba.waitForSelector(`div.entity-grid.entitylist table, ${LOGIN_SELECTORS.password}`, { timeout: 45_000, state: 'attached' });
        if (await aba.locator(LOGIN_SELECTORS.password).count()) {
          this.expirada = true;
          throw new Error('A sessão do portal expirou; o robô vai entrar de novo.');
        }
        await aba.waitForFunction(() => !document.querySelector('div.entity-grid.entitylist .view-loading:not([style*="none"])'), undefined, { timeout: 30_000 }).catch(() => undefined);
        const lidas = await aba.evaluate(lerGrade);
        if (Date.now() - this.descartesEm >= DESCARTES_MS) await this.conferirDescartes(aba);
        return lidas;
      });
      this.ultimaLeituraEm = new Date();
      for (const l of linhas) await this.processarLinha(l);
      // Só interessa lembrar do que ainda está na lista; o resto cresceria para sempre.
      const naLista = new Set(linhas.map((l) => l.id.toLowerCase()));
      for (const guid of this.vistas.keys()) if (!naLista.has(guid)) this.vistas.delete(guid);
      for (const [guid, o] of this.ofertas) if (!o.emCurso && Date.now() - o.proximaEm > 86_400_000) this.ofertas.delete(guid);
      this.log.event('grade-lida', { linhas: linhas.length }, false);
    } catch (e) {
      if (this.encerrando) return;
      this.log.event('erro-grade', { erro: safeError(e) });
      await registrarOcorrencia(getPrisma(), { corretorId: this.o.corretorId, severidade: 'AVISO', categoria: 'PORTAL', codigo: 'GRADE_FALHOU', mensagem: `Falha ao ler a lista de oportunidades: ${safeError(e)}` }).catch(() => undefined);
    } finally {
      this.lendo = false;
      this.leitura = { fim: Date.now(), duracao: Date.now() - inicio };
      if (this.reler && !this.encerrando) this.agendarLeitura(0);
    }
  }

  /** Na mesma aba, depois da lista. Uma falha aqui não atrapalha a captação: tenta de novo na próxima vez. */
  private async conferirDescartes(aba: Page) {
    this.descartesEm = Date.now();
    try {
      if (!(await automacaoHabilitada(this.o.corretorId, 'armazenamento'))) return;
      const lida = await lerDescartes(aba, async (pagina, primeira) => {
        const r = await gravarDescartes(this.o.corretorId, pagina, { primeira });
        if (r.descartados.length || r.reabertos.length) this.log.event('descartes', { descartados: r.descartados.length, reabertos: r.reabertos.length });
        return r.descartados.length > 0;
      });
      if (!lida) this.log.event('descartes-sem-visao', {}, false);
    } catch (e) {
      if (!this.encerrando) this.log.event('erro-descartes', { erro: safeError(e) });
    }
  }

  private async processarLinha(l: LinhaGrade) {
    const mdvop = normalizarMdvop(l.mdvop);
    const guid = l.id.toLowerCase();
    if (!mdvop || !GUID.test(guid)) return;
    const aceitoEm = this.aceites.get(guid) ?? null;
    const versao = JSON.stringify([l, aceitoEm]);
    if (this.vistas.get(guid) === versao) return;
    const existe = await getPrisma().lead.findFirst({ where: { corretorId: this.o.corretorId, mdvop }, select: { id: true } });
    const dados: LeadCapturado = {
      mdvop,
      portalOportunidadeId: guid,
      nome: l.cliente ?? l.nomeExibicao,
      telefone: l.telefone,
      empreendimentoTexto: l.empreendimento,
      canalOrigem: l.canal,
      midiaOrigem: l.midia,
      fase: l.etapa,
      subfase: l.subEtapa,
      criadoNoPortalEm: l.criadoEm ? parseDataHoraPortal(l.criadoEm) : null,
      expiraEm: l.expiraEm ? parseDataHoraPortal(l.expiraEm) : null,
      aceitoEm,
    };
    // A lista não diz com certeza se já foi aceito: confere na ficha, em outra aba, sem segurar a leitura.
    if (!existe && !aceitoEm && !leadAceito(l.etapa, l.subEtapa)) {
      if (this.conferindo.has(guid) || !(await this.o.aceiteLiberado())) return;
      this.conferindo.add(guid);
      void this.conferirOferta(guid, l.link, dados)
        .catch((e) => this.log.event('erro-ficha', { erro: safeError(e) }))
        .finally(() => this.conferindo.delete(guid));
      return;
    }
    if (await this.gravar(dados, l.link)) this.vistas.set(guid, versao);
  }

  private async gravar(dados: LeadCapturado, link: string | null): Promise<boolean> {
    const { corretorId } = this.o;
    const r = await processarLeadCapturado(corretorId, dados, this.linhaDeBase, { sequencia: { link, capturar: await this.o.capturaLigada() } });
    if (r.ok) await completarNome(corretorId, dados.portalOportunidadeId, dados.nome).catch(() => undefined);
    if (r.ok && r.novo) await getPrisma().estadoRobo.updateMany({ where: { corretorId }, data: { ultimoLeadEm: new Date() } }).catch(() => undefined);
    return r.ok;
  }

  /** Caminho 2: o próprio portal avisa, ao abrir a ficha, que a oferta da roleta ainda não foi aceita. */
  private async conferirOferta(guid: string, link: string | null, dados: LeadCapturado) {
    const situacao = await this.emAba(async (aba) => {
      await this.abrirFicha(aba, guid, dados.mdvop, link);
      return this.aceitarNaFicha(aba, guid, dados.nome);
    });
    // Ainda não aceito: não é cliente da corretora. Não grava nem manda mensagem; tenta na próxima leitura.
    if (situacao === 'pendente') return;
    await this.gravar({ ...dados, aceitoEm: this.aceites.get(guid) ?? null }, link);
  }

  /** Aceita pela janela da ficha, se ela aparecer. 'aceito' = já era da corretora ou acabou de ser aceito. */
  private async aceitarNaFicha(aba: Page, guid: string, nome?: string | null): Promise<'aceito' | 'pendente'> {
    if (this.aceites.has(guid)) return 'aceito';
    const janela = aba.locator(`#md-modal-newLead-00${guid}`).filter({ hasText: 'Lead ainda não aceito!' });
    const pendente = await janela.waitFor({ state: 'visible', timeout: 6_000 }).then(() => true, () => false);
    if (!pendente) return 'aceito';
    if (!(await this.o.aceiteLiberado())) return 'pendente';
    return (await this.emFila(async () => this.aceites.has(guid) || (await this.clicarAceitar(aba, janela, guid, 5_000, 'pela ficha', nome)))) ? 'aceito' : 'pendente';
  }

  /** Abre a ficha e confirma, pelo MDVOP, que é a oportunidade certa (nunca pelo nome). */
  private async abrirFicha(aba: Page, guid: string, mdvop: string, link?: string | null) {
    const url = new URL(link || URL_FICHA + guid, this.o.credenciais.url).toString();
    await aba.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await aba.waitForSelector(`#md_id_oportunidade, ${LOGIN_SELECTORS.password}`, { timeout: 45_000, state: 'attached' });
    if (await aba.locator(LOGIN_SELECTORS.password).count()) {
      this.expirada = true;
      throw new AdiarTarefa('Sessão do portal expirada.', 60_000);
    }
    const codigo = await aba
      .waitForFunction(() => (document.querySelector('#md_id_oportunidade') as HTMLInputElement | null)?.value || null, undefined, { timeout: 15_000 })
      .then((h) => h.jsonValue())
      .catch(() => null);
    if (normalizarMdvop(codigo) !== normalizarMdvop(mdvop)) throw new Error('A ficha aberta não corresponde ao código MDVOP esperado.');
  }

  // ------------------------------------------------------------------- fila de extração

  /** Completa os dados pela ficha e prepara a mensagem. Sem a ficha após 2 tentativas, segue com os dados da lista. */
  private async extrair(t: TarefaReservada) {
    const p = t.payload as { leadId: string; link: string | null; recente: boolean; capturar: boolean };
    const db = getPrisma();
    const { corretorId } = this.o;
    const lead = await db.lead.findFirst({ where: { id: p.leadId, corretorId } });
    if (!lead?.mdvop) return { ignorada: 'lead não encontrado' };
    if (!p.recente) return { ignorada: 'lead antigo: a ficha não é aberta' };
    if (!/tentativa de contato/i.test(lead.subfase ?? '') && (await faseEmAndamento(corretorId, lead.id))) throw new AdiarTarefa('Aguardando a mudança de subfase no GO CRM.', 2_000);
    let ficha = 'não lida';
    if (p.capturar && lead.portalOportunidadeId) {
      const guid = lead.portalOportunidadeId;
      try {
        const f = await this.emAba(async (aba) => {
          await this.abrirFicha(aba, guid, lead.mdvop!, p.link);
          const situacao = lead.aceitoEm ? 'aceito' : await this.aceitarNaFicha(aba, guid, lead.nome);
          const dados = await aba.evaluate(lerFicha);
          const cliente = dados.cliente && GUID.test(dados.cliente) ? dados.cliente.toLowerCase() : null;
          // "Meus Leads" é o cadastro do cliente: é o telefone de lá que vale para o WhatsApp.
          const meus = situacao === 'aceito' && cliente ? await this.buscarEmMeusLeads(aba, cliente, lead.nome ?? dados.nome) : null;
          return { situacao, dados, cliente, meus };
        });
        if (f.situacao === 'pendente') {
          await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'SISTEMA', descricao: 'O portal indica que a oferta ainda não foi aceita: nenhuma mensagem foi preparada.', autor: 'Robô' });
          return { ficha: 'oferta ainda não aceita' };
        }
        // Nome: lista de oportunidades. Telefone: "Meus Leads" → lista → ficha (só números válidos).
        const telefone = [f.meus?.telefone, lead.telefone, f.dados.telefone].find((x) => normalizarTelefone(x));
        await salvarLead(db, corretorId, {
          mdvop: lead.mdvop,
          nome: lead.nome ? undefined : f.dados.nome,
          telefone: telefone === lead.telefone ? undefined : telefone,
          email: f.meus?.email ?? f.dados.email,
          campanha: f.dados.campanha,
          portalClienteId: f.cliente,
          aceitoEm: this.aceites.get(guid),
        });
        await marcarExecucao(corretorId, 'captura_dados', true);
        // Fase no GO CRM antes do WhatsApp; a anotação só depois de uma tentativa de envio aceita pela Meta.
        await agendarFaseNoPortal(corretorId, lead.id);
        ficha = f.meus ? 'lida; cliente encontrado em "Meus Leads"' : 'lida; cliente não encontrado em "Meus Leads"';
      } catch (e) {
        if (e instanceof AdiarTarefa || this.encerrando || t.tentativas < 2) throw e;
        await marcarExecucao(corretorId, 'captura_dados', false, safeError(e));
      }
    }
    if (p.recente) await prepararEEnviar(corretorId, lead.id);
    return { ficha };
  }

  /**
   * Acha o cliente na lista "Meus Leads" pelo código do cliente (o nome só serve para pesquisar, nunca para decidir).
   * Não achar não é erro: continuam valendo os dados da oportunidade.
   */
  private async buscarEmMeusLeads(aba: Page, cliente: string, nome: string | null): Promise<{ telefone: string | null; email: string | null } | null> {
    try {
      const carregada = async () => {
        await aba.waitForSelector('div.entity-grid.entitylist table', { timeout: 45_000, state: 'attached' });
        await aba.waitForFunction(() => !document.querySelector('div.entity-grid.entitylist .view-loading:not([style*="none"])'), undefined, { timeout: 30_000 }).catch(() => undefined);
      };
      await aba.goto(new URL('/leads/', this.o.credenciais.url).toString(), { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await carregada();
      let achado = await aba.evaluate(lerMeusLeads, cliente);
      const busca = aba.locator('div.entity-grid.entitylist input.query, div.entitylist-search input').first();
      if (!achado && nome && (await busca.count())) {
        await busca.fill(nome, { timeout: 5_000 });
        await busca.press('Enter');
        await aba.waitForTimeout(1_500);
        await carregada();
        achado = await aba.evaluate(lerMeusLeads, cliente);
      }
      this.log.event('meus-leads', { encontrado: !!achado, comTelefone: !!achado?.telefone });
      return achado;
    } catch (e) {
      this.log.event('erro-meus-leads', { erro: safeError(e) });
      return null;
    }
  }

  // ------------------------------------------------------------------- fila de registro no GO CRM

  /**
   * Tarefa "fase" (logo após o aceite, antes da leitura da ficha): só a subfase "Lead em tentativa de contato".
   * Tarefa "primeiro_contato" (depois que a Meta aceitou a primeira mensagem): confere a fase e grava a anotação.
   * Confere MDVOP, só avança quem ainda está em "Lead sem contato", nunca volta fases e nunca repete a anotação.
   */
  private async registrarContato(t: TarefaReservada) {
    const db = getPrisma();
    const { corretorId } = this.o;
    const p = t.payload as { leadId: string; em?: number };
    if (!(await this.o.registroLigado?.())) {
      if (Date.now() - (p.em ?? 0) > 48 * 3600_000) return { ignorada: 'registro no GO CRM desligado' };
      throw new AdiarTarefa('Registro no GO CRM desligado.', 15 * 60_000);
    }
    const lead = await db.lead.findFirst({ where: { id: p.leadId, corretorId } });
    const guid = lead?.portalOportunidadeId;
    if (!lead?.mdvop || !guid) return { ignorada: 'lead sem oportunidade no portal' };
    try {
      const r = await this.emAba(async (aba) => {
        const abrir = async () => {
          const lista = aba
            .waitForResponse((x) => x.request().method() === 'GET' && /\/api\/obter-lista-observacoes-por-oportunidade$/i.test(new URL(x.url()).pathname), { timeout: 60_000 })
            .then((x) => (x.ok() ? (x.json() as Promise<unknown>) : null))
            .catch(() => null);
          await this.abrirFicha(aba, guid, lead.mdvop!);
          const v = (s: string) => aba.locator(s).first().inputValue({ timeout: 10_000 }).catch(() => '');
          return { lista, situacao: (await v('#md-status')).trim(), etapa: (await v('#md_etapaname')).trim(), subfase: (await v('#md_sub_etapaname')).trim() };
        };
        let f = await abrir();
        if (f.situacao !== '0') return { fase: 'oportunidade não está aberta no portal, nada alterado', anotacao: 'não registrada' };
        const soFase = t.tipo === 'fase';

        let fase = `mantida em "${f.subfase || f.etapa}"`;
        if (/^lead$/i.test(f.etapa) && /sem contato/i.test(f.subfase)) {
          // O portal só passa a ouvir o campo segundos depois de mostrar a ficha, e pede a lista de anotações logo em seguida.
          // Escolher antes disso muda o campo na tela, mas não salva nada (lead de 30/12/2026).
          await f.lista;
          this.guarda?.liberarRegistro(guid, 40_000);
          const patch = aba.waitForResponse((x) => x.request().method() === 'PATCH' && new URL(x.url()).pathname.toLowerCase() === `/_api/opportunities(${guid})`, { timeout: 30_000 });
          patch.catch(() => undefined);
          await aba.locator('#md-faselead').selectOption({ label: SUBFASE_CONTATO }, { timeout: 10_000 });
          const resp = await patch;
          if (!resp.ok()) throw new Error(`O portal recusou a mudança de fase (status ${resp.status()}).`);
          f = await abrir(); // confere o que o portal realmente gravou
          if (!/tentativa de contato/i.test(f.subfase)) throw new Error('O portal não mostrou a nova subfase depois de salvar.');
          fase = SUBFASE_CONTATO;
          await db.lead.update({ where: { id: lead.id }, data: { fase: f.etapa || undefined, subfase: f.subfase } });
        }
        if (soFase) acordarFila(filaExtracao(corretorId)); // a leitura da ficha estava esperando por isto

        if (soFase) return { fase, anotacao: 'aguardando a tentativa de envio pelo WhatsApp' };
        const existentes = await f.lista;
        // Sem a lista não dá para saber se já existe: melhor tentar de novo do que duplicar.
        if (!Array.isArray(existentes)) throw new Error('Não foi possível conferir as anotações existentes.');
        if (existentes.some((a) => JSON.stringify(a).includes(ANOTACAO.descricao))) return { fase, anotacao: 'já existia' };
        this.guarda?.liberarRegistro(guid, 60_000);
        await aba.locator('#md-novaatividade').click({ timeout: 10_000 });
        await aba.locator('#md-assunto').fill(ANOTACAO.titulo, { timeout: 10_000 });
        await aba.locator('#md-descricao').fill(ANOTACAO.descricao, { timeout: 10_000 });
        const post = aba.waitForResponse((x) => x.request().method() === 'POST' && /\/_api\/annotations$/i.test(new URL(x.url()).pathname), { timeout: 30_000 });
        post.catch(() => undefined);
        await aba.locator('#md-modside-save').click({ timeout: 10_000 });
        const resp = await post;
        if (!resp.ok()) throw new Error(`O portal recusou a anotação (status ${resp.status()}).`);
        return { fase, anotacao: 'registrada' };
      });
      await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'SISTEMA', descricao: `GO CRM atualizado — fase: ${r.fase}; anotação "${ANOTACAO.titulo}": ${r.anotacao}`, autor: 'Robô' });
      await marcarExecucao(corretorId, 'registro_portal', true);
      return r;
    } catch (e) {
      if (!(e instanceof AdiarTarefa) && !this.encerrando) {
        const erro = safeError(e);
        await marcarExecucao(corretorId, 'registro_portal', false, erro);
        if (t.tentativas >= t.max_tentativas) {
          await registrarOcorrencia(db, { corretorId, severidade: 'ERRO', categoria: 'PORTAL', codigo: 'REGISTRO_FALHOU', mensagem: `Não foi possível registrar o primeiro contato no GO CRM: ${erro}` });
          await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'SISTEMA', descricao: 'Não foi possível atualizar o GO CRM automaticamente. Registre a tentativa de contato manualmente.', autor: 'Robô' });
        }
      }
      throw e;
    }
  }

  async parar(motivo: string, o: { offline?: boolean } = {}) {
    // Antes de fechar: fica Offline no portal (com tempo limite; fechar nunca depende disso).
    if (o.offline) await Promise.race([this.ficarOffline().catch(() => false), new Promise((r) => setTimeout(r, 15_000))]);
    this.encerrando = true;
    if (this.agendada) clearTimeout(this.agendada);
    if (this.vigia) clearInterval(this.vigia);
    this.log.event('encerrando', { motivo });
    const filas = this.trabalhadores.map((t) => t.parar());
    await fecharNavegador(this.contexto, this.perfil);
    await Promise.all(filas); // tarefas interrompidas voltam para a fila
    this.contexto = null;
    this.pagina = null;
    await getPrisma()
      .sessaoPortal.updateMany({ where: { corretorId: this.o.corretorId, status: 'ATIVA' }, data: { status: 'ENCERRADA', encerradaEm: new Date(), motivoEncerramento: motivo.slice(0, 200) } })
      .catch(() => undefined);
    await this.log.close();
  }
}

/** Executado no navegador: colunas confirmadas da grade (docs/portal-go.md §3). */
function lerGrade(): LinhaGrade[] {
  const txt = (tr: Element, a: string) => {
    const td = tr.querySelector(`td[data-attribute="${a}"]`);
    const t = (td?.textContent ?? '').replace(/\s+/g, ' ').trim();
    return t || null;
  };
  return Array.from(document.querySelectorAll('div.entity-grid.entitylist table tbody tr[data-id]')).map((tr) => ({
    id: tr.getAttribute('data-id') ?? '',
    mdvop: txt(tr, 'md_id_oportunidade'),
    cliente: txt(tr, 'customerid'),
    nomeExibicao: txt(tr, 'md_nomeexibicao'),
    empreendimento: txt(tr, 'md_empreendimentoid'),
    canal: txt(tr, 'md_canaldeorigemid'),
    midia: txt(tr, 'md_midiadeorigemid'),
    telefone: txt(tr, 'md_telefone_contato'),
    etapa: txt(tr, 'md_etapa'),
    subEtapa: txt(tr, 'md_sub_etapa'),
    criadoEm: txt(tr, 'createdon'),
    expiraEm: txt(tr, 'md_data_expiracao'),
    link: tr.querySelector('a[href*="detalhes-oportunidade"]')?.getAttribute('href') ?? null,
  }));
}

/** Executado em "Meus Leads": colunas confirmadas no portal real (fullname, address1_telephone1, emailaddress1). */
function lerMeusLeads(cliente: string) {
  for (const tr of Array.from(document.querySelectorAll('div.entity-grid.entitylist table tbody tr'))) {
    const link = tr.querySelector('a[href*="detalhes-leads"]')?.getAttribute('href') ?? '';
    const id = (/[?&]id=([0-9a-f-]{36})/i.exec(link)?.[1] ?? tr.getAttribute('data-id') ?? '').toLowerCase();
    if (id !== cliente) continue;
    const txt = (a: string) => (tr.querySelector(`td[data-attribute="${a}"]`)?.textContent ?? '').replace(/\s+/g, ' ').trim() || null;
    return { telefone: txt('address1_telephone1'), email: txt('emailaddress1') };
  }
  return null;
}

/** Executado na ficha. Conferido no portal real: vários campos ficam vazios, então usa o primeiro preenchido. */
function lerFicha() {
  const v = (...ids: string[]) => {
    for (const s of ids) {
      const t = ((document.querySelector(s) as HTMLInputElement | null)?.value ?? '').trim();
      if (t) return t;
    }
    return null;
  };
  return {
    nome: v('#md_nomecontato', '#customerid_name', '#md_nomeexibicao'),
    telefone: v('#md_telefonecontato', '#mobilephone'),
    email: v('#md_emailcontato', '#md-emailcontato', '#md-pf-email', '#emailaddress2'),
    campanha: v('#md_campanha'),
    cliente: v('#md-contactid'),
  };
}

/**
 * Teste de conexão (botão "Testar"): abre um navegador temporário, entra e lê a presença exibida.
 * Somente leitura (guarda ativa, sem presença). Não interfere na sessão do robô se ela estiver rodando.
 */
export async function testarConexaoPortal(corretorId: string, credenciais: PortalConfig): Promise<{ ok: boolean; mensagem: string; detalhes: string[] }> {
  const log = new EventLogger(`teste-portal-${corretorId.slice(-8)}`, [credenciais.login, credenciais.senha], { eco: false });
  const perfil = path.join(DIR_PERFIS_NAVEGADOR, `${corretorId}-teste`);
  let ctx: BrowserContext | null = null;
  try {
    ctx = await openBrowser({ perfil, headless: true });
    const guarda = await installReadOnlyGuard(ctx, log, credenciais.url);
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await ensureLoggedIn(page, log, credenciais, { aguardarIntervencao: false });
    guarda.setAllowLogin(false);
    const presenca = await page.evaluate(() => document.querySelector('#md-inicio')?.getAttribute('title') ?? null).catch(() => null);
    return { ok: true, mensagem: 'Login no Portal GO realizado com sucesso (somente leitura).', detalhes: [`Presença exibida pelo portal: ${presenca ?? 'não identificada'}`, 'Nenhuma ação foi executada no portal.'] };
  } catch (e) {
    const msg = safeError(e, [credenciais.login, credenciais.senha]);
    if (msg.startsWith('INTERVENCAO_NECESSARIA')) return { ok: false, mensagem: 'O portal pediu verificação humana (CAPTCHA/MFA).', detalhes: ['Faça um login manual uma vez para liberar o acesso.'] };
    return { ok: false, mensagem: `Não foi possível entrar no portal: ${msg}`, detalhes: [] };
  } finally {
    await fecharNavegador(ctx, perfil);
    await log.close();
  }
}
