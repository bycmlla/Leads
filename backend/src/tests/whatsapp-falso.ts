/**
 * WhatsApp de mentira para os testes: mesmo contrato da conexão real (whatsapp/baileys/socket.ts), sem rede.
 * Um "celular" por corretora: aceita o QR Code, derruba a conexão, confirma entregas e responde.
 */
import { conexoesWhatsapp, type Tempos } from '../whatsapp/baileys/conexao';
import type { FabricaSocket, OpcoesFabrica, ParteMensagem, SocketWhatsapp } from '../whatsapp/baileys/socket';

export interface Enviada {
  id: string;
  telefone: string;
  parte: ParteMensagem;
  /** Número da conta que enviou. */
  de: string;
}

export class SocketFalso implements SocketWhatsapp {
  aberto = true;
  conectado = false;
  pediuCodigo: string | null = null;

  constructor(
    private readonly w: WhatsappFalso,
    readonly o: OpcoesFabrica,
  ) {
    setTimeout(() => void this.abrir(), 1);
  }

  private async abrir() {
    if (!this.aberto || this.w.semRede) return this.cair(428);
    const creds = (await this.o.armazem.ler('creds', [''])).get('');
    if (!this.aberto) return;
    if (!creds) return this.o.ouvinte.aoQr(`qr-de-teste-${++this.w.qrs}`);
    this.conectado = true;
    this.o.ouvinte.aoConectar({ numero: JSON.parse(creds).numero, nome: 'Conta de Teste' });
  }

  /** O celular leu o QR Code ou digitou o código. */
  async aceitar(numero: string) {
    await this.o.armazem.gravar([
      { tipo: 'creds', id: '', valor: JSON.stringify({ numero, segredo: 'chave-privada-ficticia' }) },
      { tipo: 'session', id: `${numero.slice(1)}.0`, valor: 'sessao-ficticia' },
    ]);
    this.cair(515);
  }

  cair(codigo: number | null) {
    if (!this.aberto) return;
    this.aberto = this.conectado = false;
    this.o.ouvinte.aoFechar(codigo, `queda de teste ${codigo}`);
  }

  async codigoPareamento(telefone: string) {
    this.pediuCodigo = telefone;
    return 'ABCD1234';
  }
  async localizar(telefones: string[]) {
    const telefone = telefones.find((t) => !this.w.semWhatsapp.has(t));
    return telefone ? { jid: `${telefone.slice(1)}@s.whatsapp.net`, telefone } : null;
  }
  async montar(_jid: string, parte: ParteMensagem) {
    return parte;
  }
  async transmitir(jid: string, montada: unknown, id: string) {
    const creds = JSON.parse((await this.o.armazem.ler('creds', [''])).get('')!);
    this.w.enviadas.push({ id, telefone: `+${jid.split('@')[0]}`, parte: montada as ParteMensagem, de: creds.numero });
    if (this.w.resposta === 'ok') setTimeout(() => this.o.ouvinte.aoStatus({ mensagemId: id, status: 'ENVIADA' }), 1);
    if (typeof this.w.resposta === 'number') setTimeout(() => this.o.ouvinte.aoStatus({ mensagemId: id, status: 'FALHOU', codigo: String(this.w.resposta) }), 1);
  }
  async restricao() {
    return this.w.restricao;
  }
  async encerrar() {
    this.aberto = this.conectado = false;
  }
  async desvincular() {
    this.w.desvinculados++;
    await this.encerrar();
  }
}

export class WhatsappFalso {
  sockets: SocketFalso[] = [];
  enviadas: Enviada[] = [];
  semWhatsapp = new Set<string>();
  /** 'ok' confirma; 'mudo' não confirma; número = código de recusa. */
  resposta: 'ok' | 'mudo' | number = 'ok';
  restricao: string | null = null;
  semRede = false;
  qrs = 0;
  desvinculados = 0;

  readonly fabrica: FabricaSocket = async (o) => {
    const s = new SocketFalso(this, o);
    this.sockets.push(s);
    return s;
  };

  get atual() {
    return this.sockets.at(-1)!;
  }
}

export const TEMPOS_RAPIDOS: Partial<Tempos> = { cicloMs: 200, leaseMs: 5_000, estavelMs: 50, esperaBaseMs: 20, esperaMaximaMs: 80, confirmacaoMs: 300, pareamentoMs: 5_000 };

/** O CRM usa uma conexão única por processo: troca só a parte que falaria com o WhatsApp. */
export function usarWhatsappFalso(w: WhatsappFalso) {
  const c = conexoesWhatsapp as unknown as { fabrica: FabricaSocket; t: Tempos };
  c.fabrica = w.fabrica;
  Object.assign(c.t, TEMPOS_RAPIDOS);
}

export async function esperar(oQue: string, f: () => unknown | Promise<unknown>, ms = 5_000) {
  const ate = Date.now() + ms;
  for (;;) {
    if (await f()) return;
    if (Date.now() > ate) throw new Error(`Não aconteceu a tempo: ${oQue}`);
    await new Promise((ok) => setTimeout(ok, 15));
  }
}

/** Menor JPG com dimensões legíveis (40 × 30). */
export const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x1e, 0x00, 0x28, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
