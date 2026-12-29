/**
 * AutomationManager — executa as automações dentro do processo do backend.
 *
 *  • Estado desejado vem do PostgreSQL (configuracoes_corretor + automacoes_corretor), controlado SOMENTE
 *    pelo administrador. Login/logout da corretora no painel não liga nem desliga nada.
 *  • Na primeira execução tudo vem desligado (operacao_ativa=false, habilitada=false).
 *  • Lease em estado_robo (instancia_id + lease_ate) impede duas instâncias (deploy novo, máquina local x
 *    Render) de rodarem o mesmo corretor ao mesmo tempo.
 *  • Heartbeat a cada ciclo em estado_robo e, a cada minuto, em heartbeats_robo.
 *  • Fila do WhatsApp independente do portal: falha em um não interrompe o outro.
 *  • Recuperação automática sem limite: após MAX_FALHAS seguidas avisa a equipe e continua tentando a cada
 *    5 min (o portal pode voltar de madrugada). Só para de vez quando insistir não resolve ou pode bloquear a
 *    conta: verificação humana (CAPTCHA/MFA) ou login recusado 3 vezes.
 *  • Memória: mede Node + Chromium; perto do limite do servidor, reabre o navegador de forma controlada (nunca
 *    durante uma oferta) em vez de deixar o servidor ser derrubado no meio de um aceite.
 *  • Estado REAL de cada automação é gravado em automacoes_corretor (estado + detalhe) — "habilitada" e
 *    "funcionando" são coisas diferentes.
 */
import { getPrisma } from '../db/client';
import { registrarOcorrencia } from '../db/repositorio';
import { descreverMemoria, medirMemoria, type Memoria } from '../lib/memoria';
import { safeError } from '../lib/redact';
import { horaLocal } from '../lib/time';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { notificar, registrarAtividade } from '../servicos/atividades';
import { aceitosHoje } from '../servicos/aceites';
import { encerrarConexoesWhatsapp, iniciarConexoesWhatsapp } from '../servicos/conexao-whatsapp';
import { avisarCorretora } from '../servicos/contato';
import { enviarEmail } from '../servicos/emails';
import { atualizarEstadoIntegracao, credenciaisPortal, lerIntegracao, lerSegredos, provedorDaConfig, type EstadoConexao } from '../servicos/integracoes';
import { enfileirarProntas, enviarPrimeiroContato } from '../servicos/leads';
import { enviarSegundaMensagem } from '../servicos/segunda-mensagem';
import { situacaoCorretor, type Situacao } from '../servicos/situacao';
import { notificarTelegram } from '../servicos/telegram';
import { lerConexao } from '../whatsapp/estado';
import { provedorEscolhido, semTemplate } from '../whatsapp/provedores';
import { FILA_ASSISTIDO, FILA_EMAILS, FILA_SEGUNDA, FILA_WHATSAPP, Trabalhador } from './filas';
import { AUTOMACOES, CHAVES_AUTOMACAO, motivoBloqueio, type ChaveAutomacao, type EstadoAutomacao } from './catalogo';
import { SessaoPortalRobo } from './portal';

const CICLO_MS = 15_000;
const VERIFICACAO_PORTAL_MS = 60_000;
const LEASE_MS = 90_000;
const MAX_FALHAS = 5;
const MAX_LOGIN_RECUSADO = 3;
const ESPERA_MAXIMA_MS = 5 * 60_000;
/** Com falhas contínuas, repete o aviso a cada ~1 h. */
const REPETIR_AVISO = 12;
/** No servidor a medição é barata (/proc); no Windows ela abre um PowerShell. */
const MEMORIA_MS = process.platform === 'win32' ? 5 * 60_000 : 20_000;
const MEMORIA_AVISO = 0.8;
const MEMORIA_REABRIR = 0.88;
const ENTRE_REABERTURAS_MS = 15 * 60_000;

const CONEXAO: Record<SessaoPortalRobo['estado'], EstadoConexao> = { INICIANDO: 'CONECTANDO', ATIVO: 'CONECTADO', RECONECTANDO: 'CONECTANDO', DESCONECTADO: 'DESCONECTADO', ERRO: 'ERRO', AGUARDANDO_INTERVENCAO: 'ERRO' };

interface Execucao {
  sessao: SessaoPortalRobo;
  falhas: number;
  proximaTentativaEm: number;
  ultimaVerificacao: number;
  ultimoHeartbeatGravado: number;
  presencaPermitida: boolean;
  /** Pedido de reabertura do navegador: atendido assim que não houver oferta nem leitura em curso. */
  reabrir: string | null;
}

interface Retentativa {
  falhas: number;
  proximaTentativaEm: number;
  ultimoErro: string;
  /** Exige ação humana: não tenta de novo até o "Reiniciar". */
  parado: boolean;
}

class GerenciadorAutomacoes {
  private execucoes = new Map<string, Execucao>();
  private retentativas = new Map<string, Retentativa>();
  private emAndamento = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private lembretesTimer: NodeJS.Timeout | null = null;
  private leaseTimer: NodeJS.Timeout | null = null;
  private memoriaTimer: NodeJS.Timeout | null = null;
  private memoria: Memoria | null = null;
  private memoriaAlta = 0;
  private memoriaEscrita = { em: 0, alta: false };
  private reabertoEm = 0;
  private readonly envios: Trabalhador[] = [];
  private ciclo: Promise<void> | null = null;
  private parado = false;
  /** Última situação escrita no terminal, por corretor. */
  private escrito = new Map<string, { texto: string; em: number }>();

  get ativoNesteProcesso() {
    return AMBIENTE.automacoesNesteProcesso;
  }

  iniciar() {
    if (!AMBIENTE.automacoesNesteProcesso) {
      console.log('[automacoes] desativadas neste processo (AUTOMACOES_ATIVAS=false).');
      return;
    }
    this.timer = setInterval(() => void this.executarCiclo(), CICLO_MS);
    this.lembretesTimer = setInterval(() => void this.lembretes().catch(() => undefined), 60_000);
    // Renovação independente do ciclo: abrir o navegador/entrar no portal pode levar mais que o lease.
    this.leaseTimer = setInterval(() => void this.renovarTodos(), 20_000);
    this.memoriaTimer = setInterval(() => void this.vigiarMemoria().catch(() => undefined), MEMORIA_MS);
    setTimeout(() => void this.vigiarMemoria().catch(() => undefined), 60_000).unref();
    setTimeout(() => void this.executarCiclo(), 1_500);
    // Só existe com o envio real liberado no servidor: sem ele, nada é retirado da fila.
    if (AMBIENTE.whatsappEnvioReal || AMBIENTE.whatsappSimulador) this.envios.push(new Trabalhador(FILA_WHATSAPP, enviarPrimeiroContato, { leaseSeg: 180 }));
    // Sempre: completa também o contato que uma pessoa enviou pela ficha, que não depende do envio automático.
    this.envios.push(new Trabalhador(FILA_SEGUNDA, enviarSegundaMensagem, { leaseSeg: 120 }));
    // O aviso leva um link para este servidor: a máquina local, sem endereço público, deixa a tarefa para o de produção.
    if (AMBIENTE.producao || AMBIENTE.urlPublica) this.envios.push(new Trabalhador(FILA_ASSISTIDO, avisarCorretora, { leaseSeg: 90 }));
    this.envios.push(new Trabalhador(FILA_EMAILS, enviarEmail, { leaseSeg: 60, intervaloMs: 30_000 }));
    for (const t of this.envios) t.iniciar();
    iniciarConexoesWhatsapp();
  }

  /** Dispara um ciclo imediato (após um comando do administrador). */
  cutucar() {
    if (!AMBIENTE.automacoesNesteProcesso || this.parado) return;
    void this.executarCiclo();
  }

  private executarCiclo(): Promise<void> {
    if (this.parado) return Promise.resolve();
    if (this.ciclo) return this.ciclo;
    this.ciclo = this.cicloInterno()
      .catch((e) => console.error('[automacoes] erro no ciclo:', safeError(e)))
      .finally(() => (this.ciclo = null));
    return this.ciclo;
  }

  private async cicloInterno() {
    const db = getPrisma();
    const corretores = await db.corretor.findMany({ select: { id: true } });
    if (!corretores.length) this.escrever('geral', 'nenhum corretor cadastrado: o robô não tem o que monitorar');
    // Cada corretor é independente: um login lento não atrasa os demais (emAndamento evita reentrada).
    for (const c of corretores) void this.sincronizar(c.id).catch((e) => console.error('[automacoes] corretor', c.id.slice(-6), safeError(e)));
  }

  /** Escreve no terminal quando a situação muda e, sem mudança, a cada 5 min (prova de que está vivo). */
  private escrever(chave: string, texto: string) {
    const u = this.escrito.get(chave);
    if (u && u.texto === texto && Date.now() - u.em < 5 * 60_000) return;
    this.escrito.set(chave, { texto, em: Date.now() });
    console.log(`[automacoes] [${horaLocal()}] ${texto}`);
  }

  private async renovarTodos() {
    for (const [id, ex] of [...this.execucoes]) {
      const ok = await this.renovarLease(id, ex).catch(() => null); // null = falha de rede: tenta de novo
      if (ok === false && this.execucoes.get(id) === ex) {
        // Outra instância assumiu (ex.: deploy novo): encerra esta sessão para não duplicar.
        this.execucoes.delete(id);
        await ex.sessao.parar('Lease assumido por outra instância').catch(() => undefined);
      }
    }
  }

  // ------------------------------------------------------------------- memória

  /** Escreve o consumo a cada 5 min (ou ao cruzar 80%) e pede a reabertura do navegador antes do limite. */
  async vigiarMemoria(medir: () => Promise<Memoria> = medirMemoria) {
    const m = (this.memoria = await medir());
    const uso = m.limiteMb ? m.totalMb / m.limiteMb : 0;
    const alta = uso >= MEMORIA_AVISO;
    if (alta !== this.memoriaEscrita.alta || Date.now() - this.memoriaEscrita.em >= 5 * 60_000) {
      this.memoriaEscrita = { em: Date.now(), alta };
      console[alta ? 'warn' : 'log'](`[memoria] [${horaLocal()}] ${descreverMemoria(m)}${alta ? ' — ATENÇÃO: perto do limite' : ''}`);
    }
    // Duas medições seguidas: um pico curto (leitura da lista) não justifica reabrir.
    this.memoriaAlta = uso >= MEMORIA_REABRIR ? this.memoriaAlta + 1 : 0;
    if (this.memoriaAlta < 2 || Date.now() - this.reabertoEm < ENTRE_REABERTURAS_MS || !this.execucoes.size) return;
    this.reabertoEm = Date.now();
    this.memoriaAlta = 0;
    for (const [corretorId, ex] of this.execucoes) {
      ex.reabrir = `Navegador reaberto para liberar memória (${m.totalMb} de ${m.limiteMb} MB)`;
      await registrarOcorrencia(getPrisma(), { corretorId, severidade: 'AVISO', categoria: 'INTERNO', codigo: 'MEMORIA_ALTA', mensagem: descreverMemoria(m) }).catch(() => undefined);
    }
    this.cutucar();
  }

  // ------------------------------------------------------------------- estado desejado

  situacao(corretorId: string): Promise<Situacao> {
    return situacaoCorretor(corretorId);
  }

  private async sincronizar(corretorId: string) {
    if (this.parado || this.emAndamento.has(corretorId)) return;
    this.emAndamento.add(corretorId);
    try {
      await this.sincronizarInterno(corretorId);
    } finally {
      this.emAndamento.delete(corretorId);
    }
  }

  private async sincronizarInterno(corretorId: string) {
    const db = getPrisma();
    await enfileirarProntas(corretorId).catch((e) => console.error('[automacoes] mensagens prontas:', safeError(e)));
    const corretor = await db.corretor.findUnique({ where: { id: corretorId }, select: { status: true, nome: true } });
    const s = await this.situacao(corretorId);
    const autos = new Map((await db.automacaoCorretor.findMany({ where: { corretorId } })).map((a) => [a.chave, a]));
    const mon = autos.get('monitoramento_portal');
    const cred = await credenciaisPortal(corretorId);
    const deveRodar = corretor?.status === 'ATIVO' && !s.motivoPausa && !!mon?.habilitada && !!cred;
    const presencaPermitida = !motivoBloqueio('manter_online') && !!autos.get('manter_online')?.habilitada;

    const falha = this.retentativas.get(corretorId);
    const motivo =
      corretor?.status !== 'ATIVO' ? 'corretor inativo'
      : s.motivoPausa ? s.motivoPausa
      : !mon?.habilitada ? 'monitoramento do portal desligado no painel'
      : !cred ? 'sem login do Portal GO cadastrado'
      : falha ? `com falha (${falha.falhas}x): ${falha.ultimoErro}${falha.parado ? ' — parado, precisa de ação' : ' — vai tentar de novo'}`
      : null;
    const aceita = !motivoBloqueio('aceite_automatico') && !!autos.get('aceite_automatico')?.habilitada;
    const ligado = aceita
      ? `robô ligado, ACEITANDO leads · ${(await aceitosHoje(corretorId)).length} aceito(s) hoje${presencaPermitida ? '' : ' (ATENÇÃO: "Manter status Online" está desligado)'}`
      : 'robô ligado, só observando: NÃO aceita leads. Ligue "Aceite automático" no painel (Automações)';
    this.escrever(corretorId, `${corretor?.nome ?? corretorId}: ${motivo ? `robô parado — ${motivo}` : ligado}`);

    let ex = this.execucoes.get(corretorId);
    // Mudou a permissão de presença: reabre a sessão com a guarda correspondente.
    if (ex && ex.presencaPermitida !== presencaPermitida) {
      await this.pararExecucao(corretorId, 'Permissão de presença alterada');
      ex = undefined;
    }
    if (ex?.reabrir && !(await ex.sessao.ocupada())) {
      await this.pararExecucao(corretorId, ex.reabrir);
      ex = undefined;
    }

    if (deveRodar && !ex) {
      const r = this.retentativas.get(corretorId);
      if (r?.parado) {
        // aguarda reinício manual
      } else if (!r || Date.now() >= r.proximaTentativaEm) {
        if (await this.adquirirLease(corretorId)) await this.iniciarExecucao(corretorId, cred!, presencaPermitida);
      }
    } else if (!deveRodar && ex) {
      // Pausa planejada (aceite desligado, fim do plantão, pausa do suporte): sai do portal como Offline.
      await this.pararExecucao(corretorId, s.motivoPausa ?? 'Monitoramento desligado', { offline: true });
    } else if (ex) {
      await this.manter(corretorId, ex);
    }
    await this.gravarEstados(corretorId);
  }

  // ------------------------------------------------------------------- lease / heartbeat

  private async adquirirLease(corretorId: string): Promise<boolean> {
    const db = getPrisma();
    const agora = new Date();
    await db.estadoRobo.createMany({ data: [{ corretorId }], skipDuplicates: true });
    const { count } = await db.estadoRobo.updateMany({
      where: { corretorId, OR: [{ instanciaId: null }, { instanciaId: AMBIENTE.instancia }, { leaseAte: null }, { leaseAte: { lt: agora } }] },
      data: { instanciaId: AMBIENTE.instancia, leaseAte: new Date(agora.getTime() + LEASE_MS), maquina: AMBIENTE.instancia.slice(0, 120), pid: process.pid, versaoApp: AMBIENTE.versao },
    });
    return count === 1;
  }

  private async renovarLease(corretorId: string, ex: Execucao): Promise<boolean> {
    const db = getPrisma();
    const agora = new Date();
    const status = ex.sessao.estado === 'ATIVO' ? 'OBSERVANDO' : ex.sessao.estado === 'AGUARDANDO_INTERVENCAO' ? 'AGUARDANDO_INTERVENCAO' : ex.sessao.estado === 'ERRO' ? 'ERRO' : 'INICIANDO';
    const { count } = await db.estadoRobo.updateMany({
      where: { corretorId, instanciaId: AMBIENTE.instancia },
      data: {
        leaseAte: new Date(agora.getTime() + LEASE_MS),
        ultimoHeartbeatEm: agora,
        status,
        presencaPortal: ex.sessao.presenca,
        signalrEstado: ex.sessao.signalr?.slice(0, 30) ?? null,
        modoSomenteLeitura: !ex.presencaPermitida,
      },
    });
    if (count && Date.now() - ex.ultimoHeartbeatGravado >= 60_000) {
      ex.ultimoHeartbeatGravado = Date.now();
      await db.heartbeatRobo.create({
        data: {
          corretorId,
          status,
          presencaPortal: ex.sessao.presenca,
          signalrEstado: ex.sessao.signalr?.slice(0, 30) ?? null,
          memoriaMb: this.memoria?.totalMb ?? Math.round(process.memoryUsage().rss / 1048576),
          metricas: { memoria: this.memoria ? { ...this.memoria } : null, escritasBloqueadas: ex.sessao.escritasBloqueadas, ultimaLeituraEm: ex.sessao.ultimaLeituraEm?.toISOString() ?? null },
        },
      });
    }
    return count === 1;
  }

  private async liberarLease(corretorId: string, status: 'PARADO' | 'ERRO' | 'PAUSADO' | 'AGUARDANDO_INTERVENCAO' = 'PARADO', erro?: string) {
    await getPrisma()
      .estadoRobo.updateMany({
        where: { corretorId, instanciaId: AMBIENTE.instancia },
        data: { instanciaId: null, leaseAte: null, status, presencaPortal: 'DESCONHECIDA', signalrEstado: null, ...(erro ? { ultimoErroEm: new Date(), ultimoErroResumo: erro.slice(0, 500) } : {}) },
      })
      .catch(() => undefined);
  }

  // ------------------------------------------------------------------- execução da sessão do portal

  private async ligada(corretorId: string, chave: ChaveAutomacao) {
    return !!(await getPrisma().automacaoCorretor.findUnique({ where: { corretorId_chave: { corretorId, chave } } }))?.habilitada;
  }

  private async iniciarExecucao(corretorId: string, cred: NonNullable<Awaited<ReturnType<typeof credenciaisPortal>>>, presencaPermitida: boolean) {
    const db = getPrisma();
    const sessao: SessaoPortalRobo = new SessaoPortalRobo({
      corretorId,
      credenciais: cred,
      permitirPresenca: presencaPermitida,
      aceiteLiberado: async () => !motivoBloqueio('aceite_automatico') && (await this.ligada(corretorId, 'aceite_automatico')),
      // No envio assistido e no WhatsApp da corretora (mesmo em modo de teste) a ficha e o telefone de "Meus Leads" também são necessários.
      capturaLigada: async () => (await this.ligada(corretorId, 'captura_dados')) && (['assistido', 'baileys'].includes(await provedorEscolhido(corretorId)) || (!motivoBloqueio('envio_whatsapp') && (await this.ligada(corretorId, 'envio_whatsapp')))),
      registroLigado: async () => !motivoBloqueio('registro_portal') && (await this.ligada(corretorId, 'registro_portal')),
      aoMudar: () => {
        this.conexaoPortal(corretorId, CONEXAO[sessao.estado], sessao.detalhe);
        void this.gravarEstados(corretorId).catch(() => undefined);
      },
    });
    const ex: Execucao = { sessao, falhas: this.retentativas.get(corretorId)?.falhas ?? 0, proximaTentativaEm: 0, ultimaVerificacao: Date.now(), ultimoHeartbeatGravado: 0, presencaPermitida, reabrir: null };
    this.execucoes.set(corretorId, ex);
    await db.estadoRobo.update({ where: { corretorId }, data: { status: 'INICIANDO', iniciadoEm: new Date() } });
    await this.gravarEstados(corretorId);
    try {
      await sessao.iniciar();
      if (this.execucoes.get(corretorId) !== ex) return; // parada pelo administrador durante a abertura
      if (sessao.estado === 'AGUARDANDO_INTERVENCAO') {
        await this.falhou(corretorId, sessao.detalhe, true);
        return;
      }
      this.retentativas.delete(corretorId);
      ex.falhas = 0;
      await this.renovarLease(corretorId, ex);
      await registrarAtividade({ corretorId, tipo: 'ROBO_INICIADO', titulo: 'Monitoramento do portal iniciado', descricao: sessao.detalhe, gravidade: 'SUCESSO', origem: 'ROBO', evento: 'automacao' });
    } catch (e) {
      if (this.execucoes.get(corretorId) === ex) await this.falhou(corretorId, safeError(e, [cred.login, cred.senha]));
    }
  }

  private async manter(corretorId: string, ex: Execucao) {
    // Sessão expirada percebida por outra aba: entra de novo já, sem esperar a próxima verificação.
    if (Date.now() - ex.ultimaVerificacao < VERIFICACAO_PORTAL_MS && !ex.sessao.expirada && ex.sessao.estado === 'ATIVO') return;
    ex.ultimaVerificacao = Date.now();
    const ok = await ex.sessao.verificar().catch(() => false);
    if (!ok && this.execucoes.get(corretorId) === ex) await this.falhou(corretorId, ex.sessao.detalhe, ex.sessao.estado === 'AGUARDANDO_INTERVENCAO');
  }

  private async falhou(corretorId: string, erro: string, intervencao = false) {
    const ex = this.execucoes.get(corretorId);
    if (ex) await ex.sessao.parar(`Falha: ${erro}`).catch(() => undefined);
    this.execucoes.delete(corretorId);
    if (this.parado) return;
    this.conexaoPortal(corretorId, 'ERRO', erro);
    const r = this.retentativas.get(corretorId) ?? { falhas: 0, proximaTentativaEm: 0, ultimoErro: '', parado: false };
    r.falhas += 1;
    r.ultimoErro = erro;
    r.parado = intervencao || (/Login não confirmado/i.test(erro) && r.falhas >= MAX_LOGIN_RECUSADO);
    r.proximaTentativaEm = Date.now() + Math.min(10_000 * 2 ** (r.falhas - 1), ESPERA_MAXIMA_MS);
    this.retentativas.set(corretorId, r);
    const db = getPrisma();
    await db.estadoRobo.updateMany({ where: { corretorId }, data: { reinicios: { increment: 1 } } }).catch(() => undefined);
    await this.liberarLease(corretorId, intervencao ? 'AGUARDANDO_INTERVENCAO' : 'ERRO', erro);
    await registrarOcorrencia(db, { corretorId, severidade: r.parado || r.falhas >= MAX_FALHAS ? 'CRITICO' : 'ERRO', categoria: intervencao ? 'AUTENTICACAO' : 'PORTAL', codigo: intervencao ? 'INTERVENCAO_NECESSARIA' : 'SESSAO_FALHOU', mensagem: erro.slice(0, 1000) }).catch(() => undefined);
    await db.automacaoCorretor
      .update({ where: { corretorId_chave: { corretorId, chave: 'monitoramento_portal' } }, data: { ultimaExecucaoEm: new Date(), ultimoErroEm: new Date(), ultimoErro: erro.slice(0, 500) } })
      .catch(() => undefined);
    if (r.parado || (r.falhas >= MAX_FALHAS && (r.falhas - MAX_FALHAS) % REPETIR_AVISO === 0)) {
      const titulo = intervencao ? 'Portal pede verificação humana' : r.parado ? 'Portal recusou o login: confira usuário e senha' : 'Portal fora do ar: o robô continua tentando';
      await notificar({ corretorId, tipo: intervencao ? 'INTERVENCAO_NECESSARIA' : 'ROBO_PARADO', titulo, mensagem: erro, severidade: 'ERRO', chave: `robo-parado:${corretorId}:${new Date().toISOString().slice(0, 13)}` });
      await notificarTelegram(corretorId, intervencao ? 'SESSAO_EXPIRADA' : 'ROBO_PARADO', `⚠️ ${titulo}: ${erro}`);
      await registrarAtividade({ corretorId, tipo: 'ROBO_ERRO', titulo, descricao: erro, gravidade: 'ERRO', origem: 'ROBO', evento: 'automacao' });
    } else {
      await registrarAtividade({ corretorId, tipo: 'ROBO_RECONECTANDO', titulo: 'Falha no monitoramento — nova tentativa programada', descricao: erro, gravidade: 'AVISO', origem: 'ROBO', tecnico: true, evento: 'automacao' });
    }
    await this.gravarEstados(corretorId);
  }

  private async pararExecucao(corretorId: string, motivo: string, o: { offline?: boolean } = {}) {
    const ex = this.execucoes.get(corretorId);
    if (!ex) return;
    this.execucoes.delete(corretorId);
    await ex.sessao.parar(motivo, { offline: o.offline && ex.presencaPermitida }).catch(() => undefined);
    await this.liberarLease(corretorId, 'PAUSADO');
    this.conexaoPortal(corretorId, 'DESCONECTADO', motivo);
    await registrarAtividade({ corretorId, tipo: 'ROBO_PARADO', titulo: 'Monitoramento do portal parado', descricao: motivo, gravidade: 'INFO', origem: 'SISTEMA', tecnico: true, evento: 'automacao' });
  }

  private conexaoPortal(corretorId: string, estado: EstadoConexao, detalhe: string) {
    void atualizarEstadoIntegracao(corretorId, 'PORTAL', estado, detalhe)
      .then(() => publicar({ tipo: 'conexao', corretorId }))
      .catch(() => undefined);
  }

  // ------------------------------------------------------------------- comandos do administrador

  /** Para imediatamente (mesmo durante a abertura da sessão). */
  async pararAgora(corretorId: string, motivo: string) {
    this.retentativas.delete(corretorId);
    await this.pararExecucao(corretorId, motivo, { offline: true });
    await this.gravarEstados(corretorId);
  }

  /** Reinício manual: zera o limite de tentativas e reabre a sessão. */
  async reiniciar(corretorId: string) {
    this.retentativas.delete(corretorId);
    await this.pararExecucao(corretorId, 'Reinício solicitado pelo administrador');
    this.cutucar();
  }

  // ------------------------------------------------------------------- estado real por automação

  async calcularEstados(corretorId: string): Promise<Record<ChaveAutomacao, { estado: EstadoAutomacao; detalhe: string }>> {
    const db = getPrisma();
    const [autos, s, cred, wpp, tg, modelos, robo, conexao] = await Promise.all([
      db.automacaoCorretor.findMany({ where: { corretorId } }),
      this.situacao(corretorId),
      credenciaisPortal(corretorId),
      lerIntegracao(corretorId, 'WHATSAPP'),
      lerIntegracao(corretorId, 'TELEGRAM'),
      db.modeloWhatsapp.findMany({ where: { corretorId, ativo: true }, select: { statusAprovacao: true, nomeTemplateMeta: true } }),
      db.estadoRobo.findUnique({ where: { corretorId } }),
      lerConexao(corretorId),
    ]);
    const por = new Map(autos.map((a) => [a.chave, a]));
    const ex = this.execucoes.get(corretorId);
    const ret = this.retentativas.get(corretorId);
    const wSeg = await lerSegredos(corretorId, 'WHATSAPP').catch(() => null);
    const tSeg = await lerSegredos(corretorId, 'TELEGRAM').catch(() => null);
    const { provedor, configurado: wConfigurado } = provedorDaConfig(wpp.config, wSeg);
    const bloqueioWhatsapp = wpp.config.bloqueio as { codigo: string; motivo: string } | null | undefined;
    const outraInstancia = robo?.instanciaId && robo.instanciaId !== AMBIENTE.instancia && robo.leaseAte && robo.leaseAte > new Date() ? robo.instanciaId : null;

    const estadoMonitor = (): { estado: EstadoAutomacao; detalhe: string } => {
      if (!cred) return { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: 'Cadastre as credenciais do Portal GO em Conexões.' };
      if (outraInstancia) return { estado: 'ATIVO', detalhe: `Executando em outra instância do servidor (${outraInstancia.slice(0, 40)}).` };
      if (!AMBIENTE.automacoesNesteProcesso) return { estado: 'INDISPONIVEL', detalhe: 'Automações desativadas neste servidor (AUTOMACOES_ATIVAS=false).' };
      if (ex) {
        const mapa: Record<string, EstadoAutomacao> = { INICIANDO: 'INICIANDO', ATIVO: 'ATIVO', RECONECTANDO: 'RECONECTANDO', DESCONECTADO: 'DESCONECTADO', ERRO: 'ERRO', AGUARDANDO_INTERVENCAO: 'ERRO' };
        return { estado: mapa[ex.sessao.estado] ?? 'ERRO', detalhe: ex.sessao.detalhe };
      }
      if (ret) {
        if (ret.parado) return { estado: 'ERRO', detalhe: `Parado após falhas: ${ret.ultimoErro}. Use "Reiniciar" depois de corrigir.` };
        return { estado: 'RECONECTANDO', detalhe: `Nova tentativa em ${Math.max(1, Math.round((ret.proximaTentativaEm - Date.now()) / 1000))} s (falha ${ret.falhas}): ${ret.ultimoErro}` };
      }
      return { estado: 'INICIANDO', detalhe: 'Aguardando o próximo ciclo do gerenciador…' };
    };

    const r = {} as Record<ChaveAutomacao, { estado: EstadoAutomacao; detalhe: string }>;
    const mon = por.get('monitoramento_portal');
    const monEstado = mon?.habilitada && !s.motivoPausa ? estadoMonitor() : null;
    for (const chave of CHAVES_AUTOMACAO) {
      const a = por.get(chave);
      const bloqueio = motivoBloqueio(chave);
      if (chave === 'envio_whatsapp' && provedor === 'assistido') r[chave] = { estado: 'DESLIGADO', detalhe: 'Envio assistido em uso: a mensagem vai pronta e a corretora envia do próprio celular.' };
      else if (!a?.habilitada) r[chave] = { estado: 'DESLIGADO', detalhe: bloqueio ?? 'Desligada.' };
      else if (bloqueio) r[chave] = { estado: 'INDISPONIVEL', detalhe: bloqueio };
      else if (s.motivoPausa) r[chave] = { estado: 'PAUSADO', detalhe: s.motivoPausa };
      else {
        const dep = AUTOMACOES.find((d) => d.chave === chave)!.depende.find((d) => !por.get(d)?.habilitada && !(d === 'envio_whatsapp' && (provedor === 'assistido' || provedor === 'baileys')));
        if (dep) r[chave] = { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: `Depende de "${AUTOMACOES.find((d) => d.chave === dep)!.nome}", que está desligada.` };
        else
          switch (chave) {
            case 'monitoramento_portal':
              r[chave] = monEstado!;
              break;
            case 'manter_online':
            case 'registro_portal':
            case 'aceite_automatico':
            case 'captura_dados': {
              const m = monEstado!;
              if (m.estado !== 'ATIVO') r[chave] = { estado: m.estado === 'AGUARDANDO_CONFIGURACAO' ? 'AGUARDANDO_CONFIGURACAO' : m.estado === 'ERRO' ? 'DESCONECTADO' : m.estado, detalhe: 'Depende da sessão do Portal GO: ' + m.detalhe };
              else if (chave === 'manter_online')
                r[chave] = ex?.sessao.presenca === 'ONLINE' ? { estado: 'ATIVO', detalhe: 'O portal exibe a corretora como Online.' } : { estado: 'ERRO', detalhe: `O portal exibe presença ${ex?.sessao.presenca ?? 'desconhecida'}.` };
              else if (chave === 'registro_portal') r[chave] = a.ultimoErroEm && (!a.ultimoSucessoEm || a.ultimoErroEm > a.ultimoSucessoEm) ? { estado: 'ERRO', detalhe: a.ultimoErro ?? 'Falha no último registro.' } : { estado: 'ATIVO', detalhe: 'Pronto: muda a subfase depois do aceite e registra a anotação depois do envio.' };
              else if (chave === 'aceite_automatico') r[chave] = { estado: 'ATIVO', detalhe: 'Aguardando oferta de lead. Fluxo ainda não validado com um lead real.' };
              else r[chave] = { estado: 'ATIVO', detalhe: ex?.sessao.ultimaLeituraEm ? `Última leitura da lista de oportunidades: ${ex.sessao.ultimaLeituraEm.toLocaleTimeString('pt-BR', { timeZone: AMBIENTE.fusoPadrao })}.` : 'Aguardando a primeira leitura da lista de oportunidades.' };
              break;
            }
            case 'geracao_mensagens':
              r[chave] = modelos.length ? { estado: 'ATIVO', detalhe: 'Pronta: prepara a mensagem quando um novo cliente chegar.' } : { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: 'Nenhum modelo de mensagem ativo.' };
              break;
            case 'envio_whatsapp':
              if (!wConfigurado) r[chave] = { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: 'Conecte o WhatsApp da corretora em "Meu WhatsApp", configure a API oficial em Conexões ou escolha o envio assistido.' };
              else if (bloqueioWhatsapp) r[chave] = { estado: 'ERRO', detalhe: `Conta impedida de enviar (código ${bloqueioWhatsapp.codigo}). As mensagens vão prontas para a corretora enviar. ${bloqueioWhatsapp.motivo}` };
              else if (provedor === 'baileys' && (conexao?.estado ?? 'NAO_CONFIGURADO') !== 'CONECTADO')
                r[chave] = !conexao || conexao.estado === 'NAO_CONFIGURADO' ? { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: 'Conecte o WhatsApp da corretora em "Meu WhatsApp".' } : { estado: conexao.estado as 'RECONECTANDO' | 'DESCONECTADO', detalhe: `${conexao.motivo ?? 'WhatsApp desconectado.'} As mensagens aguardam na fila.` };
              else if (!conexao?.producaoDesde) r[chave] = { estado: 'PAUSADO', detalhe: 'Modo de teste ativo: as mensagens ficam prontas na ficha e só saem quando alguém clica em enviar. O modo produção é ligado em Conexões.' };
              else if (!semTemplate(provedor) && !modelos.some((m) => m.statusAprovacao === 'APROVADO' && m.nomeTemplateMeta)) r[chave] = { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: 'Nenhum modelo marcado como template aprovado pela Meta.' };
              else if (wpp.estado === 'ERRO') r[chave] = { estado: 'ERRO', detalhe: wpp.detalhe ?? 'Falha na última verificação da conta.' };
              else r[chave] = { estado: 'ATIVO', detalhe: provedor === 'baileys' ? 'Pronta para enviar pelo WhatsApp da corretora.' : 'Pronta para enviar pela API oficial.' };
              break;
            case 'notificacoes_telegram':
              if (!(tg.config.chatId && tSeg?.botToken)) r[chave] = { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: 'Configure o bot do Telegram em Conexões.' };
              else if (!tg.ativo) r[chave] = { estado: 'AGUARDANDO_CONFIGURACAO', detalhe: 'Integração do Telegram desativada em Conexões.' };
              else r[chave] = tg.estado === 'ERRO' ? { estado: 'ERRO', detalhe: tg.detalhe ?? 'Falha no último envio.' } : { estado: 'ATIVO', detalhe: 'Pronta para avisar no Telegram.' };
              break;
            case 'lembretes':
              r[chave] = AMBIENTE.automacoesNesteProcesso ? { estado: 'ATIVO', detalhe: 'Verifica retornos agendados a cada minuto.' } : { estado: 'INDISPONIVEL', detalhe: 'Automações desativadas neste servidor.' };
              break;
            default:
              r[chave] = a.ultimoErroEm && (!a.ultimoSucessoEm || a.ultimoErroEm > a.ultimoSucessoEm) ? { estado: 'ERRO', detalhe: a.ultimoErro ?? 'Falha na última execução.' } : { estado: 'ATIVO', detalhe: 'Pronta: executa quando um novo cliente chegar.' };
          }
      }
    }
    return r;
  }

  async gravarEstados(corretorId: string) {
    const db = getPrisma();
    const estados = await this.calcularEstados(corretorId);
    const atuais = await db.automacaoCorretor.findMany({ where: { corretorId } });
    let mudou = false;
    for (const a of atuais) {
      const e = estados[a.chave as ChaveAutomacao];
      if (!e) continue;
      const detalhe = e.detalhe.slice(0, 300);
      if (a.estado !== e.estado || a.detalhe !== detalhe) {
        mudou = true;
        await db.automacaoCorretor.update({ where: { corretorId_chave: { corretorId, chave: a.chave } }, data: { estado: e.estado, detalhe } });
      }
    }
    if (mudou) publicar({ tipo: 'automacao', corretorId });
  }

  // ------------------------------------------------------------------- lembretes

  private async lembretes() {
    const db = getPrisma();
    const ligados = await db.automacaoCorretor.findMany({ where: { chave: 'lembretes', habilitada: true }, select: { corretorId: true } });
    const agora = new Date();
    for (const { corretorId } of ligados) {
      const s = await this.situacao(corretorId);
      if (!s.operacaoAtiva) continue;
      const devidos = await db.lead.findMany({
        where: { corretorId, proximoRetornoEm: { lte: agora, gte: new Date(agora.getTime() - 24 * 3600_000) } },
        select: { id: true, nome: true, proximoRetornoEm: true },
        take: 50,
      });
      for (const l of devidos) {
        const novo = await notificar({ corretorId, tipo: 'SISTEMA', titulo: 'Hora do retorno', mensagem: `Retorno agendado com ${l.nome ?? 'cliente'}.`, chave: `retorno:${l.id}:${l.proximoRetornoEm!.toISOString()}`, referencia: { tipo: 'lead', id: l.id } });
        if (novo) await notificarTelegram(corretorId, 'LEMBRETE', `⏰ Retorno agendado agora: ${l.nome ?? 'cliente'}`);
      }
      await db.automacaoCorretor.update({ where: { corretorId_chave: { corretorId, chave: 'lembretes' } }, data: { ultimaExecucaoEm: agora, ultimoSucessoEm: agora } }).catch(() => undefined);
    }
  }

  // ------------------------------------------------------------------- informações e encerramento

  infoExecucao(corretorId: string) {
    const ex = this.execucoes.get(corretorId);
    return ex ? { estado: ex.sessao.estado, detalhe: ex.sessao.detalhe, presenca: ex.sessao.presenca, iniciadoEm: ex.sessao.iniciadoEm } : null;
  }

  get sessoesAtivas() {
    return this.execucoes.size;
  }

  /** Encerramento gracioso (SIGTERM do Render): fecha navegadores e libera os leases. */
  async encerrar() {
    this.parado = true;
    if (this.timer) clearInterval(this.timer);
    if (this.lembretesTimer) clearInterval(this.lembretesTimer);
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    if (this.memoriaTimer) clearInterval(this.memoriaTimer);
    await Promise.all([this.ciclo?.catch(() => undefined), ...this.envios.map((t) => t.parar())]);
    // Depois dos envios: o que estava saindo ainda precisava da conexão.
    if (AMBIENTE.automacoesNesteProcesso) await encerrarConexoesWhatsapp().catch(() => undefined);
    await Promise.all(
      [...this.execucoes.keys()].map(async (id) => {
        const ex = this.execucoes.get(id)!;
        await ex.sessao.parar('Servidor encerrando').catch(() => undefined);
        await this.liberarLease(id, 'PARADO');
      }),
    );
    this.execucoes.clear();
  }
}

export const gerenciador = new GerenciadorAutomacoes();

/** Linhas de automação de um corretor (criadas desligadas). */
export async function garantirAutomacoes(corretorId: string) {
  const criar = (chaves: ChaveAutomacao[]) => getPrisma().automacaoCorretor.createMany({ data: chaves.map((chave) => ({ corretorId, chave, habilitada: false, estado: 'DESLIGADO' })), skipDuplicates: true });
  await criar(CHAVES_AUTOMACAO.filter((c) => c !== 'registro_portal'));
  // Banco ainda sem a migration 20261219200000: o resto continua funcionando.
  await criar(['registro_portal']).catch(() => {
    if (!avisouMigration) console.warn('[banco] falta aplicar uma atualização do banco: rode "npm run db:migrate" (libera "Registro no GO CRM").');
    avisouMigration = true;
  });
}
let avisouMigration = false;
