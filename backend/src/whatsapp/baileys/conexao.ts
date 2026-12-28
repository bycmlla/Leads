/**
 * Mantém o WhatsApp de cada corretora conectado (sem navegador).
 *
 *  • Uma conexão por corretora, cada uma com a própria sessão cifrada no banco (./sessao.ts).
 *  • Só uma instância do servidor segura cada conexão (lease): dois servidores com a mesma sessão se derrubariam.
 *  • Caiu: tenta de novo sozinho (1 s, 2 s, 4 s… até 30 s), sem limite. Só para quando insistir não resolve:
 *    aparelho desvinculado no celular, conta recusada ou sessão aberta em outro lugar.
 *  • QR Code e código de pareamento existem só na memória, enquanto a tela está esperando.
 *  • Todo envio passa pela trava do modo de teste também aqui, na saída.
 */
import crypto from 'node:crypto';
import { getPrisma } from '../../db/client';
import { variantesTelefone } from '../../db/normalize';
import { safeError } from '../../lib/redact';
import { AMBIENTE } from '../../servidor/ambiente';
import { publicar } from '../../servidor/eventos';
import { destinoBloqueado } from '../trava';
import { tabelasProntas } from '../estado';
import { abrirArmazem, apagarSessao, ChaveDeCifraDiferente, sessaoSalva } from './sessao';
import { novoIdMensagem, type AvisoStatus, type ContaConectada, type FabricaSocket, type MensagemRecebida, type ParteMensagem, type SocketWhatsapp } from './socket';

export interface Pareamento {
  modo: 'qr' | 'codigo';
  telefone: string | null;
  qr: string | null;
  codigo: string | null;
  /** O celular já aceitou: falta só a conexão abrir. */
  finalizando: boolean;
  erro: string | null;
  iniciadoEm: number;
}

export interface Ganchos {
  aoStatus?(corretorId: string, a: AvisoStatus): void;
  aoReceber?(corretorId: string, m: MensagemRecebida): void;
  aoConectar?(corretorId: string, o: { conta: ContaConectada; pareouAgora: boolean }): void;
  aoCair?(corretorId: string, o: { codigo: number | null; motivo: string; tecnico: string; definitivo: boolean }): void;
}

export interface Tempos {
  cicloMs: number;
  leaseMs: number;
  /** Depois disso conectada, a conexão é considerada estável. */
  estavelMs: number;
  esperaBaseMs: number;
  esperaMaximaMs: number;
  confirmacaoMs: number;
  pareamentoMs: number;
}

const TEMPOS: Tempos = { cicloMs: 15_000, leaseMs: 60_000, estavelMs: 60_000, esperaBaseMs: 1_000, esperaMaximaMs: 30_000, confirmacaoMs: 25_000, pareamentoMs: 3 * 60_000 };

interface Viva {
  corretorId: string;
  socket: SocketWhatsapp | null;
  conectado: boolean;
  conectadoEm: number;
  pareamento: Pareamento | null;
  tentativa: number;
  /** Quedas seguidas por "aberto em outro lugar". */
  substituicoes: number;
  proxima: NodeJS.Timeout | null;
  /** Avisos de uma conexão anterior são descartados. */
  geracao: number;
  encerrada: boolean;
  buscarVersao: boolean;
  confirmacoes: Map<string, (r: { ok: boolean; codigo?: string }) => void>;
}

export interface ResultadoPartes {
  ok: boolean;
  /** Id da mensagem principal (a que leva o texto). */
  mensagemId: string;
  codigo?: string;
  /** Sem confirmação: pode ter chegado. */
  incerto?: boolean;
  /** Partes extras (segunda imagem) que não saíram. */
  extrasFalhas: number;
}

export type PreparoPartes = { recusa: { codigo: string; erro: string; temporario?: boolean } } | { mensagemId: string; ids: string[]; enviar(): Promise<ResultadoPartes> };

export class ErroConexao extends Error {}

/** Motivo em linguagem simples para o painel e o e-mail. */
export function motivoDaQueda(codigo: number | null): string {
  switch (codigo) {
    case 401:
      return 'O aparelho foi desvinculado no celular. É preciso conectar de novo.';
    case 403:
      return 'O WhatsApp recusou a conexão deste número. Abra o WhatsApp no celular e confira se há algum aviso na conta.';
    case 411:
      return 'O WhatsApp pediu uma nova vinculação deste aparelho. É preciso conectar de novo.';
    case 440:
      return 'A mesma conexão foi aberta em outro servidor.';
    case 405:
      return 'O WhatsApp pediu uma versão mais nova da conexão.';
    default:
      return 'A conexão com o WhatsApp foi interrompida (internet ou servidor do WhatsApp).';
  }
}

const LEASE_LIVRE = (agora: Date, instancia: string) => [{ instanciaId: null }, { instanciaId: instancia }, { leaseAte: null }, { leaseAte: { lt: agora } }];
/** Leads contatados há mais tempo não têm mais confirmações a receber. */
const DIAS_CONTATOS = 30;

export class ConexoesWhatsapp {
  private vivas = new Map<string, Viva>();
  private abrindo = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private emCiclo: Promise<void> | null = null;
  private parado = true;
  private avisouChave = new Set<string>();
  private readonly t: Tempos;

  constructor(
    private fabrica: FabricaSocket,
    private readonly instancia: string = AMBIENTE.instancia,
    tempos: Partial<Tempos> = {},
    public ganchos: Ganchos = {},
  ) {
    this.t = { ...TEMPOS, ...tempos };
  }

  // ------------------------------------------------------------------- vida

  iniciar() {
    if (!this.parado) return;
    this.parado = false;
    this.timer = setInterval(() => void this.ciclo(), this.t.cicloMs);
    void this.ciclo();
  }

  get ativo() {
    return !this.parado;
  }

  /** Encerramento do servidor: fecha sem desvincular. A próxima instância reconecta com a mesma sessão. */
  async encerrar() {
    this.parado = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.emCiclo?.catch(() => undefined);
    await Promise.all(
      [...this.vivas.values()].map(async (v) => {
        const { corretorId } = v;
        await this.fechar(v);
        if (v.pareamento) await apagarSessao(corretorId).catch(() => undefined);
        const agora = new Date();
        const c = getPrisma().conexaoWhatsapp;
        const minha = { corretorId, instanciaId: this.instancia };
        await getPrisma()
          .$transaction([
            // Mantém o início de uma queda que já estava em andamento.
            c.updateMany({ where: { ...minha, estado: 'CONECTADO', desconectadaEm: null }, data: { desconectadaEm: agora } }),
            c.updateMany({ where: { ...minha, estado: 'CONECTADO' }, data: { estado: 'RECONECTANDO', motivo: 'O servidor está reiniciando.' } }),
            c.updateMany({ where: minha, data: { instanciaId: null, leaseAte: null } }),
          ])
          .catch(() => undefined);
      }),
    );
  }

  /** Renova as conexões desta instância e abre as que estão sem dono. */
  ciclo(): Promise<void> {
    this.emCiclo ??= this.cicloInterno()
      .catch((e) => console.error('[whatsapp] erro no ciclo:', safeError(e)))
      .finally(() => (this.emCiclo = null));
    return this.emCiclo;
  }

  private async cicloInterno() {
    if (this.parado) return;
    const db = getPrisma();
    if (!(await tabelasProntas())) return;
    const linhas = await db.conexaoWhatsapp.findMany({ where: { ativa: true }, select: { corretorId: true } });
    for (const v of [...this.vivas.values()]) {
      if (v.pareamento && Date.now() - v.pareamento.iniciadoEm > this.t.pareamentoMs) {
        await this.falharPareamento(v, 'O tempo para conectar acabou. Gere um novo código.');
        continue;
      }
      if (!(await this.renovarLease(v))) {
        // Outra instância assumiu, ou a conexão foi desfeita por outro servidor.
        await this.fechar(v);
        continue;
      }
      if (v.conectado && Date.now() - v.conectadoEm >= this.t.estavelMs) {
        v.tentativa = 0;
        v.substituicoes = 0;
      }
    }
    for (const { corretorId } of linhas) if (!this.vivas.has(corretorId)) await this.abrir(corretorId).catch((e) => console.error('[whatsapp] não foi possível abrir a conexão:', safeError(e)));
  }

  private async adquirirLease(corretorId: string): Promise<boolean> {
    const agora = new Date();
    const { count } = await getPrisma().conexaoWhatsapp.updateMany({ where: { corretorId, OR: LEASE_LIVRE(agora, this.instancia) }, data: { instanciaId: this.instancia, leaseAte: new Date(agora.getTime() + this.t.leaseMs) } });
    return count === 1;
  }

  private async renovarLease(v: Viva): Promise<boolean> {
    const agora = new Date();
    const { count } = await getPrisma().conexaoWhatsapp.updateMany({
      where: { corretorId: v.corretorId, instanciaId: this.instancia, ...(v.pareamento ? {} : { ativa: true }) },
      data: { leaseAte: new Date(agora.getTime() + this.t.leaseMs), ...(v.conectado ? { ultimaConexaoEm: agora } : {}) },
    });
    return count === 1;
  }

  // ------------------------------------------------------------------- abrir e reconectar

  private async abrir(corretorId: string) {
    if (this.abrindo.has(corretorId) || this.vivas.has(corretorId) || this.parado) return;
    this.abrindo.add(corretorId);
    try {
      const db = getPrisma();
      let temSessao: boolean;
      try {
        temSessao = await sessaoSalva(corretorId);
      } catch (e) {
        if (!(e instanceof ChaveDeCifraDiferente)) throw e;
        // Sem segurar a conexão: outro servidor pode ter a chave certa.
        if (!this.avisouChave.has(corretorId)) console.error(`[whatsapp] ${e.message}`);
        this.avisouChave.add(corretorId);
        await db.conexaoWhatsapp.updateMany({ where: { corretorId, estado: { not: 'DESCONECTADO' }, OR: [{ leaseAte: null }, { leaseAte: { lt: new Date() } }] }, data: { estado: 'DESCONECTADO', desconectadaEm: new Date(), motivo: e.message } });
        return;
      }
      if (!(await this.adquirirLease(corretorId))) return;
      const linha = await db.conexaoWhatsapp.findUniqueOrThrow({ where: { corretorId } });
      if (!temSessao) {
        await db.conexaoWhatsapp.update({ where: { corretorId }, data: { ativa: false, estado: 'DESCONECTADO', desconectadaEm: linha.desconectadaEm ?? new Date(), motivo: 'A sessão não foi encontrada. É preciso conectar de novo.', instanciaId: null, leaseAte: null } });
        publicar({ tipo: 'conexao', corretorId });
        return;
      }
      if (linha.estado === 'CONECTADO') {
        // Quem segurava a conexão morreu sem avisar (servidor derrubado): a queda começou na última vez que ela foi vista.
        await db.conexaoWhatsapp.update({ where: { corretorId }, data: { estado: 'RECONECTANDO', desconectadaEm: linha.desconectadaEm ?? linha.ultimaConexaoEm ?? new Date(), motivo: 'O servidor reiniciou.' } });
        publicar({ tipo: 'conexao', corretorId });
      }
      const v = this.nova(corretorId, null);
      await this.conectar(v);
    } finally {
      this.abrindo.delete(corretorId);
    }
  }

  private nova(corretorId: string, pareamento: Pareamento | null): Viva {
    const v: Viva = { corretorId, socket: null, conectado: false, conectadoEm: 0, pareamento, tentativa: 0, substituicoes: 0, proxima: null, geracao: 0, encerrada: false, buscarVersao: false, confirmacoes: new Map() };
    this.vivas.set(corretorId, v);
    return v;
  }

  private async conectar(v: Viva) {
    if (v.encerrada || this.parado) return;
    if (v.proxima) clearTimeout(v.proxima);
    v.proxima = null;
    const geracao = ++v.geracao;
    const { corretorId } = v;
    const vale = () => !v.encerrada && v.geracao === geracao;
    const seguro = (f: () => unknown) => {
      if (!vale()) return;
      void Promise.resolve()
        .then(f)
        .catch((e) => console.error('[whatsapp] erro ao tratar aviso:', safeError(e)));
    };
    try {
      const socket = await this.fabrica({
        armazem: abrirArmazem(corretorId),
        contatos: v.pareamento ? [] : await contatosRecentes(corretorId),
        buscarVersao: v.buscarVersao,
        ouvinte: {
          aoQr: (qr) => seguro(() => this.recebeuQr(v, qr)),
          aoConectar: (conta) => seguro(() => this.conectou(v, conta)),
          aoFechar: (codigo, motivo) => seguro(() => this.caiu(v, codigo, motivo)),
          aoStatus: (a) => {
            // O próprio envio espera por esta confirmação; as que chegam depois vão para o histórico.
            const esperando = a.status === 'ENVIADA' || a.status === 'FALHOU' ? v.confirmacoes.get(a.mensagemId) : undefined;
            if (esperando) esperando({ ok: a.status === 'ENVIADA', codigo: a.codigo });
            else seguro(() => this.ganchos.aoStatus?.(corretorId, a));
          },
          aoReceber: (m) => seguro(() => this.ganchos.aoReceber?.(corretorId, m)),
        },
      });
      if (!vale()) return void (await socket.encerrar());
      v.socket = socket;
    } catch (e) {
      if (vale()) await this.caiu(v, null, safeError(e));
    }
  }

  private async conectou(v: Viva, conta: ContaConectada) {
    const { corretorId } = v;
    const agora = new Date();
    v.conectado = true;
    v.conectadoEm = agora.getTime();
    v.buscarVersao = false;
    const pareouAgora = !!v.pareamento;
    v.pareamento = null;
    // Só escreve se ainda for a dona. `desconectadaEm` fica até a conexão se mostrar estável (servicos/conexao-whatsapp.ts).
    const { count } = await getPrisma().conexaoWhatsapp.updateMany({
      where: { corretorId, instanciaId: this.instancia },
      data: { estado: 'CONECTADO', ativa: true, numero: conta.numero || null, ...(conta.nome || pareouAgora ? { nome: conta.nome?.slice(0, 160) ?? null } : {}), conectadaEm: agora, ultimaConexaoEm: agora, motivo: null },
    });
    if (!count) return void (await this.fechar(v));
    console.log(`[whatsapp] conectado (corretor …${corretorId.slice(-6)}).`);
    publicar({ tipo: 'conexao', corretorId });
    this.ganchos.aoConectar?.(corretorId, { conta, pareouAgora });
  }

  private async caiu(v: Viva, codigo: number | null, tecnico: string) {
    const { corretorId } = v;
    const antigo = v.socket;
    const estava = v.conectado;
    v.socket = null;
    v.conectado = false;
    v.geracao++; // nada mais desta conexão vale
    await antigo?.encerrar().catch(() => undefined); // termina de gravar a sessão antes de ler de novo
    if (v.encerrada) return;

    if (v.pareamento) {
      if (codigo === 515) {
        v.pareamento.finalizando = true;
        v.pareamento.qr = null;
        publicar({ tipo: 'conexao', corretorId });
        return this.conectar(v);
      }
      return this.falharPareamento(v, codigo === 408 ? 'O tempo para conectar acabou. Gere um novo código.' : codigo === 405 ? 'O WhatsApp pediu uma versão mais nova da conexão. Tente de novo em instantes.' : 'O WhatsApp não concluiu a conexão. Tente de novo.');
    }

    const motivo = motivoDaQueda(codigo);
    if (codigo === 440) v.substituicoes++;
    if (codigo === 405) v.buscarVersao = true;
    const semSessao = codigo === 401 || codigo === 411;
    const definitivo = semSessao || codigo === 403 || v.substituicoes > 3;
    if (codigo === 515) return this.conectar(v); // o WhatsApp só pediu para reabrir

    const db = getPrisma();
    const agora = new Date();
    if (definitivo) {
      await this.fechar(v);
      if (semSessao) await apagarSessao(corretorId);
    }
    const minha = { corretorId, instanciaId: this.instancia };
    // Juntas: o monitor não pode ver "conectado" com início de queda (acharia que a conexão já voltou).
    await db.$transaction(async (tx) => {
      await tx.conexaoWhatsapp.updateMany({ where: { ...minha, desconectadaEm: null }, data: { desconectadaEm: agora } });
      // Depois do alerta (2 min) continua "Desconectado" enquanto as tentativas seguem por trás.
      const alertada = (await tx.conexaoWhatsapp.findUnique({ where: { corretorId }, select: { alertaEm: true } }))?.alertaEm;
      await tx.conexaoWhatsapp.updateMany({
        where: minha,
        data: { estado: definitivo || alertada ? 'DESCONECTADO' : 'RECONECTANDO', motivo, ...(estava ? { ultimaConexaoEm: agora } : {}), ...(definitivo ? { ativa: false, instanciaId: null, leaseAte: null } : {}) },
      });
    });
    publicar({ tipo: 'conexao', corretorId });
    if (estava || definitivo) {
      console.warn(`[whatsapp] conexão perdida (corretor …${corretorId.slice(-6)}, código ${codigo ?? '—'}).`);
      this.ganchos.aoCair?.(corretorId, { codigo, motivo, tecnico: safeError(tecnico).slice(0, 200), definitivo });
    }
    if (!definitivo) this.agendar(v, codigo === 440 ? 60_000 * v.substituicoes : undefined);
  }

  private agendar(v: Viva, ms?: number) {
    if (v.encerrada || this.parado) return;
    const espera = ms ?? Math.min(this.t.esperaBaseMs * 2 ** v.tentativa, this.t.esperaMaximaMs) + Math.random() * 250;
    v.tentativa = Math.min(v.tentativa + 1, 10);
    v.proxima = setTimeout(() => void this.conectar(v), espera);
  }

  /** Fecha a conexão desta instância sem mexer no estado gravado. */
  private async fechar(v: Viva) {
    v.encerrada = true;
    v.geracao++;
    v.conectado = false;
    if (v.proxima) clearTimeout(v.proxima);
    if (this.vivas.get(v.corretorId) === v) this.vivas.delete(v.corretorId);
    const s = v.socket;
    v.socket = null;
    await s?.encerrar().catch(() => undefined);
  }

  // ------------------------------------------------------------------- conectar pela primeira vez

  /** Falhas de pareamento ficam visíveis até a próxima tentativa. */
  private errosPareamento = new Map<string, string>();

  private async falharPareamento(v: Viva, erro: string) {
    const { corretorId } = v;
    if (v.pareamento) v.pareamento.erro = erro;
    this.errosPareamento.set(corretorId, erro);
    await this.fechar(v);
    await apagarSessao(corretorId);
    await getPrisma().conexaoWhatsapp.updateMany({ where: { corretorId, instanciaId: this.instancia }, data: { instanciaId: null, leaseAte: null } });
    publicar({ tipo: 'conexao', corretorId });
  }

  private async recebeuQr(v: Viva, qr: string) {
    const p = v.pareamento;
    if (!p || p.finalizando) return;
    if (p.modo === 'qr') p.qr = qr;
    else if (!p.codigo && v.socket) {
      const pedido = v.socket.codigoPareamento(p.telefone!);
      p.codigo = '…'; // pedido em andamento: os próximos QRs não pedem outro
      try {
        p.codigo = await pedido;
      } catch {
        return this.falharPareamento(v, 'O WhatsApp não gerou o código para este número. Confira o número com DDD ou use o QR Code.');
      }
    }
    publicar({ tipo: 'conexao', corretorId: v.corretorId });
  }

  pareamentoAtual(corretorId: string): { pareamento: Omit<Pareamento, 'telefone'> | null; erro: string | null } {
    const p = this.vivas.get(corretorId)?.pareamento;
    if (!p) return { pareamento: null, erro: this.errosPareamento.get(corretorId) ?? null };
    const { telefone: _t, ...resto } = p;
    return { pareamento: { ...resto, codigo: p.codigo === '…' ? null : p.codigo }, erro: p.erro };
  }

  async parear(corretorId: string, modo: 'qr' | 'codigo', telefone: string | null, esperaMs = 20_000) {
    if (this.parado) throw new ErroConexao('As conexões estão desligadas neste servidor (AUTOMACOES_ATIVAS=false).');
    const db = getPrisma();
    this.errosPareamento.delete(corretorId);
    await db.conexaoWhatsapp.createMany({ data: [{ corretorId }], skipDuplicates: true });
    const linha = await db.conexaoWhatsapp.findUniqueOrThrow({ where: { corretorId } });
    if (linha.ativa) throw new ErroConexao(linha.estado === 'CONECTADO' ? 'O WhatsApp já está conectado. Desconecte antes de trocar de número.' : 'Já existe um WhatsApp vinculado tentando reconectar. Use "Reconectar agora" ou desconecte antes de vincular outro.');
    const anterior = this.vivas.get(corretorId);
    if (anterior) await this.fechar(anterior);
    if (!(await this.adquirirLease(corretorId))) throw new ErroConexao('Outra instância do servidor está cuidando desta conexão. Tente de novo em um minuto.');
    await apagarSessao(corretorId);
    const p: Pareamento = { modo, telefone: telefone?.replace(/\D/g, '') ?? null, qr: null, codigo: null, finalizando: false, erro: null, iniciadoEm: Date.now() };
    const v = this.nova(corretorId, p);
    await this.conectar(v);
    // Espera o primeiro código para a tela já abrir com ele.
    const ate = Date.now() + esperaMs;
    while (Date.now() < ate && !p.qr && (!p.codigo || p.codigo === '…') && !p.erro && !v.conectado && !v.encerrada) await new Promise((ok) => setTimeout(ok, 100));
    if (p.erro) throw new ErroConexao(p.erro);
    if (!p.qr && (!p.codigo || p.codigo === '…') && !v.conectado) {
      await this.falharPareamento(v, 'O WhatsApp não respondeu. Tente de novo em instantes.');
      throw new ErroConexao('O WhatsApp não respondeu. Tente de novo em instantes.');
    }
  }

  async cancelarPareamento(corretorId: string) {
    const v = this.vivas.get(corretorId);
    this.errosPareamento.delete(corretorId);
    if (!v?.pareamento) return;
    await this.falharPareamento(v, 'Conexão cancelada.');
    this.errosPareamento.delete(corretorId);
  }

  // ------------------------------------------------------------------- comandos

  /** Tenta de novo agora, com a sessão que já existe. */
  async reconectar(corretorId: string) {
    if (this.parado) throw new ErroConexao('As conexões estão desligadas neste servidor (AUTOMACOES_ATIVAS=false).');
    const v = this.vivas.get(corretorId);
    if (v?.conectado) return;
    if (v && !v.pareamento) {
      v.tentativa = 0;
      if (!v.socket) await this.conectar(v);
      return;
    }
    if (!(await sessaoSalva(corretorId))) throw new ErroConexao('Não há sessão guardada. Conecte com o QR Code ou com o código.');
    await getPrisma().conexaoWhatsapp.updateMany({ where: { corretorId, ativa: false }, data: { ativa: true, estado: 'RECONECTANDO' } });
    publicar({ tipo: 'conexao', corretorId });
    await this.abrir(corretorId);
  }

  /** Desconecta de vez e apaga a sessão. `desvinculado` = também saiu da lista de aparelhos do celular. */
  async desconectar(corretorId: string): Promise<{ desvinculado: boolean }> {
    const db = getPrisma();
    const linha = await db.conexaoWhatsapp.findUnique({ where: { corretorId } });
    if (!linha) return { desvinculado: false };
    const v = this.vivas.get(corretorId);
    if (!v && linha.instanciaId && linha.instanciaId !== this.instancia && linha.leaseAte && linha.leaseAte > new Date()) throw new ErroConexao('Outra instância do servidor está cuidando desta conexão. Tente de novo em um minuto.');
    let desvinculado = false;
    if (v?.conectado && v.socket) {
      const s = v.socket;
      v.socket = null;
      v.encerrada = true;
      await s.desvincular().catch(() => undefined);
      desvinculado = true;
    }
    if (v) await this.fechar(v);
    await apagarSessao(corretorId);
    this.errosPareamento.delete(corretorId);
    await db.conexaoWhatsapp.update({ where: { corretorId }, data: { ativa: false, estado: 'NAO_CONFIGURADO', numero: null, nome: null, motivo: null, conectadaEm: null, desconectadaEm: null, alertaEm: null, instanciaId: null, leaseAte: null } });
    publicar({ tipo: 'conexao', corretorId });
    return { desvinculado };
  }

  // ------------------------------------------------------------------- envio

  conectado(corretorId: string): boolean {
    return !!this.vivas.get(corretorId)?.conectado;
  }

  async restricao(corretorId: string): Promise<string | null> {
    const v = this.vivas.get(corretorId);
    return v?.conectado && v.socket ? v.socket.restricao() : null;
  }

  /**
   * Primeira fase: confere a trava e o número, monta a mensagem e sobe as imagens. Pode ser repetida à vontade.
   * A primeira parte é a principal (leva o texto); as outras são complementares.
   */
  async preparar(corretorId: string, telefone: string, partes: ParteMensagem[], o: { porPessoa?: boolean } = {}): Promise<PreparoPartes> {
    const semConexao = { recusa: { codigo: 'DESCONECTADO', erro: 'O WhatsApp da corretora está desconectado.', temporario: true } };
    const v = this.vivas.get(corretorId);
    const socket = v?.conectado ? v.socket : null;
    if (!v || !socket) return semConexao;
    const bloqueio = await destinoBloqueado(corretorId, telefone, o);
    if (bloqueio) return { recusa: { codigo: 'BLOQUEADO', erro: bloqueio } };
    let destino: { jid: string; telefone: string } | null;
    const montadas: { id: string; msg: unknown }[] = [];
    try {
      destino = await socket.localizar(variantesTelefone(telefone));
      if (!destino) return { recusa: { codigo: 'SEM_WHATSAPP', erro: 'Este número não tem WhatsApp.' } };
      // Cinto e suspensório: o endereço devolvido precisa ser o do telefone pedido.
      if (!variantesTelefone(telefone).includes(destino.telefone)) return { recusa: { codigo: 'DESTINO', erro: 'O WhatsApp devolveu um número diferente do cliente. Nada foi enviado.' } };
      for (const p of partes) {
        const id = novoIdMensagem(crypto.randomBytes(9));
        montadas.push({ id, msg: await socket.montar(destino.jid, p, id) });
      }
    } catch (e) {
      return { recusa: { codigo: 'PREPARO', erro: `Não foi possível preparar a mensagem no WhatsApp: ${safeError(e).slice(0, 200)}`, temporario: true } };
    }
    const { jid } = destino;
    const mensagemId = montadas[0].id;
    return {
      mensagemId,
      ids: montadas.map((m) => m.id),
      enviar: async () => {
        // A trava pode ter mudado entre o preparo e o envio.
        const agora = await destinoBloqueado(corretorId, telefone, o);
        if (agora) return { ok: false, mensagemId, codigo: 'BLOQUEADO', extrasFalhas: 0 };
        const r = await this.transmitir(v, socket, jid, montadas[0]);
        if (!r.ok) return { ok: false, mensagemId, codigo: r.codigo, incerto: r.incerto, extrasFalhas: 0 };
        let extrasFalhas = 0;
        for (const extra of montadas.slice(1)) if (!(await this.transmitir(v, socket, jid, extra)).ok) extrasFalhas++;
        return { ok: true, mensagemId, extrasFalhas };
      },
    };
  }

  private async transmitir(v: Viva, socket: SocketWhatsapp, jid: string, m: { id: string; msg: unknown }): Promise<{ ok: boolean; codigo?: string; incerto?: boolean }> {
    if (v.socket !== socket || !v.conectado) return { ok: false, codigo: 'DESCONECTADO' };
    let cronometro: NodeJS.Timeout | undefined;
    try {
      const confirmacao = new Promise<{ ok: boolean; codigo?: string; incerto?: boolean }>((ok) => {
        v.confirmacoes.set(m.id, ok);
        cronometro = setTimeout(() => ok({ ok: false, incerto: true }), this.t.confirmacaoMs);
      });
      // Erro ao transmitir não prova que nada saiu: espera a confirmação até o prazo.
      void socket.transmitir(jid, m.msg, m.id).catch((e) => console.error('[whatsapp] envio sem resposta:', safeError(e)));
      return await confirmacao;
    } finally {
      clearTimeout(cronometro);
      v.confirmacoes.delete(m.id);
    }
  }
}

/** Telefones de quem já recebeu mensagem por esta conexão há pouco tempo. */
async function contatosRecentes(corretorId: string): Promise<string[]> {
  const ms = await getPrisma().mensagemWhatsapp.findMany({ where: { corretorId, direcao: 'SAIDA', provedor: 'baileys', criadoEm: { gte: new Date(Date.now() - DIAS_CONTATOS * 86_400_000) } }, select: { telefone: true }, distinct: ['telefone'], orderBy: { criadoEm: 'desc' }, take: 1000 });
  return [...ms.map((m) => m.telefone), ...(AMBIENTE.whatsappTesteNumero ? [AMBIENTE.whatsappTesteNumero] : [])];
}

/** A conexão deste processo. A biblioteca só é carregada quando há uma sessão para abrir. */
export const conexoesWhatsapp = new ConexoesWhatsapp(async (o) => (await import('./fabrica.js')).criarSocket(o));
