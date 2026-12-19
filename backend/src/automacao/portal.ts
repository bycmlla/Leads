/**
 * Sessão do Portal GO executada pelo servidor para UM corretor (refatorado de scripts/observe.ts).
 *
 * Somente leitura por padrão: a guarda (lib/guard.ts) aborta qualquer escrita. Com autorização no
 * servidor (PORTAL_ACOES_REAIS=true) e a automação ligada, libera apenas:
 *   • presença: as chamadas que o PRÓPRIO portal faz para ficar Online / responder ao Health-Check;
 *   • aceite: janela curta durante o clique no botão do portal; sucesso = PATCH do portal com 2xx.
 *     Dois caminhos, ambos do próprio portal (MD.Portal.SignalRNewLead.js):
 *       1. oferta ao vivo  → janela "Novo Lead para ser aceito!" (#md-modal-openLead-00<guid>);
 *       2. oferta perdida  → ao abrir a ficha, janela "Lead ainda não aceito!" (#md-modal-newLead-00<guid>).
 * Nenhum seletor ou confirmação é inventado: usamos os elementos documentados em docs/portal-go.md.
 *
 * Captação:
 *   • SignalR newMessage (Lead-*) para o contactId da corretora → evento + leitura imediata da grade;
 *   • leitura periódica da grade /oportunidades/ (colunas confirmadas) → leads novos;
 *   • ficha do cliente (GET) para e-mail/campanha quando "Captura dos dados" estiver ligada.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserContext, Locator, Page } from 'playwright';
import { ensureLoggedIn, getAuthState } from '../auth/session';
import { getPrisma } from '../db/client';
import { abrirSessaoPortal, registrarEvento, registrarOcorrencia } from '../db/repositorio';
import { openBrowser } from '../lib/browser';
import type { PortalConfig } from '../lib/config';
import { installReadOnlyGuard, type Guard } from '../lib/guard';
import { EventLogger } from '../lib/logger';
import { redactText, safeError } from '../lib/redact';
import { parseDataHoraPortal } from '../lib/time';
import { AMBIENTE, DIR_PERFIS_NAVEGADOR } from '../servidor/ambiente';
import { registrarAtividade } from '../servicos/atividades';
import { marcarExecucao, processarLeadCapturado, type LeadCapturado } from '../servicos/leads';
import { notificarTelegram } from '../servicos/telegram';

const RS = String.fromCharCode(0x1e);
const GUID = /^[0-9a-f-]{36}$/i;
/** Recarrega a home para o próprio portal reafirmar o Online (a presença exibida só muda ao carregar a página). */
const RENOVAR_PRESENCA_MS = 15 * 60_000;

export type EstadoSessao = 'INICIANDO' | 'ATIVO' | 'RECONECTANDO' | 'DESCONECTADO' | 'ERRO' | 'AGUARDANDO_INTERVENCAO';

export interface OpcoesSessao {
  corretorId: string;
  credenciais: PortalConfig;
  /** Libera presença Online (somente com PORTAL_ACOES_REAIS e automação ligada). */
  permitirPresenca: boolean;
  /** Consultado a cada oferta de lead: aceite real autorizado e ligado agora? */
  aceiteLiberado: () => Promise<boolean>;
  /** Consultado a cada lead novo: captura da ficha ligada? */
  capturaLigada: () => Promise<boolean>;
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
  /** Leads criados antes disso são importados sem mensagem automática. */
  readonly linhaDeBase = new Date(Date.now() - 15 * 60_000);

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
  /** GUID da oportunidade → momento em que o portal confirmou o aceite feito por este robô. */
  private aceites = new Map<string, Date>();
  private presencaRenovadaEm = Date.now();

  constructor(private readonly o: OpcoesSessao) {
    this.log = new EventLogger(`robo-${o.corretorId.slice(-8)}`, [o.credenciais.login, o.credenciais.senha], { rotulo: `robo ${o.corretorId.slice(-8)}` });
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
    const perfil = path.join(DIR_PERFIS_NAVEGADOR, this.o.corretorId);
    fs.mkdirSync(perfil, { recursive: true });
    this.contexto = await openBrowser({ perfil, headless: AMBIENTE.playwrightHeadless });
    if (this.encerrando) {
      // Parada solicitada enquanto o navegador abria.
      await this.contexto.close().catch(() => undefined);
      throw new Error('Sessão cancelada durante a abertura.');
    }
    this.guarda = await installReadOnlyGuard(this.contexto, this.log, this.o.credenciais.url, {
      permitirPresenca: this.o.permitirPresenca,
      aoBloquear: () => this.escritasBloqueadas++,
    });
    this.pagina = this.contexto.pages()[0] ?? (await this.contexto.newPage());
    this.escutarSignalR(this.pagina);
    this.contexto.on('close', () => {
      if (!this.encerrando) this.mudar('DESCONECTADO', 'O navegador do servidor foi fechado inesperadamente.');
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

    this.contatoId = await this.pagina.evaluate(() => (window as any)?.Microsoft?.Dynamic365?.Portal?.User?.contactId ?? null).catch(() => null);
    await this.lerEstadoPagina();
    this.mudar('ATIVO', this.o.permitirPresenca ? 'Sessão aberta no servidor; presença controlada pelo próprio portal.' : 'Sessão aberta no servidor em modo somente leitura.');
    await this.reconciliar();
  }

  /** Verificação periódica (chamada pelo gerenciador). Retorna false se a sessão caiu. */
  async verificar(): Promise<boolean> {
    if (!this.pagina || this.pagina.isClosed()) {
      this.mudar('DESCONECTADO', 'Página do portal fechada.');
      return false;
    }
    if (this.estado === 'AGUARDANDO_INTERVENCAO') return false;
    const auth = await getAuthState(this.pagina).catch(() => 'unknown' as const);
    if (auth === 'login-form') {
      this.mudar('RECONECTANDO', 'A sessão do portal expirou. Entrando novamente…');
      this.guarda?.setAllowLogin(true);
      try {
        await ensureLoggedIn(this.pagina, this.log, this.o.credenciais, { aguardarIntervencao: false });
        this.guarda?.setAllowLogin(false);
        await abrirSessaoPortal(getPrisma(), this.o.corretorId, { maquina: AMBIENTE.instancia });
      } catch (e) {
        const msg = safeError(e, [this.o.credenciais.login, this.o.credenciais.senha]);
        if (msg.startsWith('INTERVENCAO_NECESSARIA')) this.mudar('AGUARDANDO_INTERVENCAO', 'O portal pediu verificação humana (CAPTCHA/MFA).');
        else this.mudar('ERRO', `Não foi possível entrar novamente: ${msg}`);
        return false;
      }
    } else if (auth === 'challenge') {
      this.mudar('AGUARDANDO_INTERVENCAO', 'O portal pediu verificação humana (CAPTCHA/MFA).');
      return false;
    }
    await this.lerEstadoPagina();
    await this.manterOnline();
    if (this.estado !== 'ATIVO') this.mudar('ATIVO', 'Sessão restabelecida.');
    await this.reconciliar();
    return true;
  }

  private emFila<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.fila.then(fn, fn);
    this.fila = r.catch(() => undefined);
    return r;
  }

  /**
   * 24 h Online: se o portal mostrar Offline, se o canal de leads cair ou a cada 15 min, recarrega a home
   * como em um novo acesso. É o próprio portal que se marca Online (docs/portal-go.md §4).
   */
  private async manterOnline() {
    if (!this.o.permitirPresenca || !this.pagina) return;
    const caiu = this.presenca === 'OFFLINE' || this.signalr === 'Disconnected';
    if (!caiu && Date.now() - this.presencaRenovadaEm < RENOVAR_PRESENCA_MS) return;
    await this.emFila(async () => {
      this.log.event('renovar-presenca', { presenca: this.presenca, signalr: this.signalr });
      this.presencaRenovadaEm = Date.now();
      await this.pagina!.evaluate(() => sessionStorage.removeItem('firstLogin')).catch(() => undefined);
      await this.pagina!.goto(new URL('/', this.o.credenciais.url).toString(), { waitUntil: 'load', timeout: 60_000 }).catch((e) => this.log.event('erro-renovar-presenca', { erro: safeError(e) }));
    });
    await this.lerEstadoPagina();
  }

  private async lerEstadoPagina() {
    if (!this.pagina) return;
    const st = await this.pagina
      .evaluate(() => ({
        signalR: (window as any).MD?.Portal?.SignalRNewLead?.connection?.connectionState ?? null,
        presenca: document.querySelector('#md-inicio')?.getAttribute('title') ?? null,
      }))
      .catch(() => null);
    if (!st) return;
    this.signalr = st.signalR === null ? null : String(st.signalR);
    this.presenca = /online/i.test(st.presenca ?? '') ? 'ONLINE' : /offline/i.test(st.presenca ?? '') ? 'OFFLINE' : 'DESCONHECIDA';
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
          if (!/^Lead-/i.test(tipo)) continue;
          if (!this.contatoId || String(m.usuarioid ?? '').toLowerCase() !== this.contatoId.toLowerCase()) continue;
          void this.aoOfertaSignalR(tipo, m).catch((e) => this.log.event('erro-signalr', { erro: safeError(e) }));
        }
      });
    });
  }

  private async aoOfertaSignalR(tipo: string, m: Record<string, unknown>) {
    const oportunidade = typeof m.leadid === 'string' && GUID.test(m.leadid) ? m.leadid.toLowerCase() : null;
    // Aceitar vem antes de tudo: a oferta expira. O registro do evento corre em paralelo.
    const aceite = /aceitar/i.test(tipo) ? this.o.aceiteLiberado().then((ok) => (ok ? this.emFila(() => this.aceitarOferta(oportunidade)) : undefined)) : undefined;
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

  /** Caminho 1: janela aberta pelo portal na página principal quando a oferta chega ao vivo. */
  private async aceitarOferta(guid: string | null) {
    if (!this.pagina) return false;
    const janela = this.pagina.locator(guid ? `#md-modal-openLead-00${guid}` : '[id^="md-modal-openLead-00"]').filter({ hasText: 'Novo Lead para ser aceito!' }).first();
    return this.clicarAceitar(this.pagina, janela, guid, 20_000);
  }

  /**
   * Aceite pelo próprio botão do portal. Só é chamado com autorização no servidor e automação ligada.
   * O mesmo id de botão existe em outras janelas, então exige a janela certa (id + título) e o texto "Aceitar".
   * Sucesso = resposta 2xx do PATCH que o portal faz para ESTA oportunidade; o resto é registrado como falha.
   */
  private async clicarAceitar(pagina: Page, janela: Locator, guid: string | null, esperaMs: number): Promise<boolean> {
    const { corretorId } = this.o;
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
    this.guarda?.abrirJanelaAceite(30_000);
    try {
      const resposta = pagina
        .waitForResponse((r) => {
          const id = r.request().method() === 'PATCH' ? /\/_api\/opportunities\(([0-9a-f-]{36})\)$/i.exec(new URL(r.url()).pathname)?.[1].toLowerCase() : undefined;
          return !!id && (!guid || id === guid);
        }, { timeout: 25_000 })
        .catch(() => null);
      // Outra janela pode estar por cima (duas ofertas juntas): nesse caso aciona o botão direto.
      await botao.click({ timeout: 3_000 }).catch(() => botao.dispatchEvent('click', undefined, { timeout: 3_000 }).catch(() => undefined));
      const r = await resposta;
      if (!r || !r.ok()) return await falha('ACEITE_FALHOU', `O portal não confirmou o aceite (${r ? `status ${r.status()}` : 'sem resposta em 25 s'}). O lead pode ter ido para outra pessoa.`);
      const id = /\(([0-9a-f-]{36})\)/i.exec(r.url())?.[1].toLowerCase();
      if (id) this.aceites.set(id, new Date());
    } finally {
      this.guarda?.abrirJanelaAceite(0);
    }
    this.log.event('aceite', { ok: true });
    await marcarExecucao(corretorId, 'aceite_automatico', true);
    await registrarAtividade({ corretorId, tipo: 'LEAD_ACEITO', titulo: 'Lead aceito', descricao: 'O Portal GO confirmou o aceite.', gravidade: 'SUCESSO', origem: 'ROBO', evento: 'lead' });
    await notificarTelegram(corretorId, 'LEAD_ACEITO', '✅ Lead aceito no Portal GO. Buscando os dados do cliente…');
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
    let aba: Page | null = null;
    try {
      aba = await this.contexto.newPage();
      const base = new URL(this.o.credenciais.url).origin;
      await aba.goto(`${base}/oportunidades/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      // "attached": uma lista vazia não tem altura e nunca ficaria "visível".
      await aba.waitForSelector('div.entity-grid.entitylist table', { timeout: 45_000, state: 'attached' });
      await aba.waitForFunction(() => !document.querySelector('div.entity-grid.entitylist .view-loading:not([style*="none"])'), undefined, { timeout: 30_000 }).catch(() => undefined);
      const linhas = await aba.evaluate(lerGrade);
      this.ultimaLeituraEm = new Date();
      for (const l of linhas) await this.processarLinha(l, aba);
      this.log.event('grade-lida', { linhas: linhas.length });
    } catch (e) {
      this.log.event('erro-grade', { erro: safeError(e) });
      await registrarOcorrencia(getPrisma(), { corretorId: this.o.corretorId, severidade: 'AVISO', categoria: 'PORTAL', codigo: 'GRADE_FALHOU', mensagem: `Falha ao ler a lista de oportunidades: ${safeError(e)}` }).catch(() => undefined);
    } finally {
      await aba?.close().catch(() => undefined);
      this.lendo = false;
      if (this.reler && !this.encerrando) this.agendarLeitura(0);
    }
  }

  private async processarLinha(l: LinhaGrade, aba: Page) {
    if (!l.mdvop) return;
    const criadoEm = l.criadoEm ? parseDataHoraPortal(l.criadoEm) : null;
    const db = getPrisma();
    const existe = await db.lead.findFirst({ where: { corretorId: this.o.corretorId, mdvop: l.mdvop.toUpperCase() }, select: { id: true } });
    const dados: LeadCapturado = {
      mdvop: l.mdvop,
      portalOportunidadeId: l.id,
      nome: l.cliente ?? l.nomeExibicao,
      telefone: l.telefone,
      empreendimentoTexto: l.empreendimento,
      canalOrigem: l.canal,
      midiaOrigem: l.midia,
      fase: l.etapa,
      subfase: l.subEtapa,
      criadoNoPortalEm: criadoEm,
      expiraEm: l.expiraEm ? parseDataHoraPortal(l.expiraEm) : null,
    };
    const aceitar = !existe && (await this.o.aceiteLiberado());
    // Ficha do cliente só para leads novos (evita navegação desnecessária).
    if (!existe && l.link && (aceitar || (await this.o.capturaLigada()))) {
      const f = await this.lerFicha(aba, l.link, l.id.toLowerCase(), aceitar);
      // Ainda não aceito: não é cliente da corretora. Não grava nem manda mensagem; tenta na próxima leitura.
      if (f.pendente) return;
      Object.assign(dados, f.dados);
    }
    dados.aceitoEm = this.aceites.get(l.id.toLowerCase()) ?? null;
    const r = await processarLeadCapturado(this.o.corretorId, dados, this.linhaDeBase);
    if (r.ok && r.novo) await db.estadoRobo.updateMany({ where: { corretorId: this.o.corretorId }, data: { ultimoLeadEm: new Date() } }).catch(() => undefined);
  }

  private async lerFicha(aba: Page, link: string, guid: string, aceitar: boolean): Promise<{ dados: Partial<LeadCapturado>; pendente: boolean }> {
    try {
      const url = new URL(link, this.o.credenciais.url).toString();
      await aba.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await aba.waitForSelector('#md_id_oportunidade', { timeout: 30_000 });
      // Caminho 2: o próprio portal avisa, ao abrir a ficha, que a oferta da roleta ainda não foi aceita.
      if (!this.aceites.has(guid)) {
        const janela = aba.locator(`#md-modal-newLead-00${guid}`).filter({ hasText: 'Lead ainda não aceito!' });
        const pendente = await janela.waitFor({ state: 'visible', timeout: 6_000 }).then(() => true, () => false);
        if (pendente && !(aceitar && (await this.emFila(async () => this.aceites.has(guid) || (await this.clicarAceitar(aba, janela, guid, 5_000)))))) return { dados: {}, pendente: true };
      }
      const f = await aba.evaluate(() => {
        const v = (s: string) => ((document.querySelector(s) as HTMLInputElement | null)?.value ?? '').trim() || null;
        return { nome: v('#md_nomecontato'), telefone: v('#md_telefonecontato'), email: v('#md_emailcontato'), campanha: v('#md_campanha'), cliente: v('#md-contactid') };
      });
      await aba.goBack({ timeout: 30_000 }).catch(() => undefined);
      return { pendente: false, dados: { nome: f.nome ?? undefined, telefone: f.telefone ?? undefined, email: f.email, campanha: f.campanha, portalClienteId: f.cliente && GUID.test(f.cliente) ? f.cliente : null } };
    } catch (e) {
      this.log.event('erro-ficha', { erro: safeError(e) });
      return { dados: {}, pendente: false };
    }
  }

  async parar(motivo: string) {
    this.encerrando = true;
    if (this.agendada) clearTimeout(this.agendada);
    this.log.event('encerrando', { motivo });
    await this.contexto?.close().catch(() => undefined);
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

/**
 * Teste de conexão (botão "Testar"): abre um navegador temporário, entra e lê a presença exibida.
 * Somente leitura (guarda ativa, sem presença). Não interfere na sessão do robô se ela estiver rodando.
 */
export async function testarConexaoPortal(corretorId: string, credenciais: PortalConfig): Promise<{ ok: boolean; mensagem: string; detalhes: string[] }> {
  const log = new EventLogger(`teste-portal-${corretorId.slice(-8)}`, [credenciais.login, credenciais.senha], { eco: false });
  const perfil = path.join(DIR_PERFIS_NAVEGADOR, `${corretorId}-teste`);
  fs.mkdirSync(perfil, { recursive: true });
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
    await ctx?.close().catch(() => undefined);
    await log.close();
  }
}
