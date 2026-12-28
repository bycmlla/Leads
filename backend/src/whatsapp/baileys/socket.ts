/**
 * O que o CRM precisa de uma conexão de WhatsApp. Só ./fabrica.ts conhece a biblioteca (Baileys): os testes usam uma
 * conexão de mentira com este mesmo formato e nada sai para a rede.
 */
import type { Armazem } from './sessao';

export interface ImagemPronta {
  dados: Buffer;
  tipo: string;
  miniatura: Buffer | null;
  largura: number | null;
  altura: number | null;
}

/** Uma bolha da conversa: texto, imagem ou imagem com legenda. */
export interface ParteMensagem {
  texto: string | null;
  imagem: ImagemPronta | null;
}

export interface ContaConectada {
  /** E.164 (+55…). */
  numero: string;
  nome: string | null;
}

export interface AvisoStatus {
  mensagemId: string;
  status: 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU';
  codigo?: string;
}

export interface MensagemRecebida {
  mensagemId: string;
  /** E.164. */
  de: string;
  em: Date;
  /** Usado só para reconhecer um pedido de PARAR; não é guardado. */
  texto: string;
}

/** Avisos da conexão para o CRM. Nenhum deles pode lançar erro. */
export interface OuvinteSocket {
  aoQr(qr: string): void;
  aoConectar(conta: ContaConectada): void;
  /** `codigo` do WhatsApp: 401 desvinculado, 440 aberto em outro lugar, 515 reinício pedido, 408/428/503 rede. */
  aoFechar(codigo: number | null, motivo: string): void;
  aoStatus(a: AvisoStatus): void;
  aoReceber(m: MensagemRecebida): void;
}

export interface SocketWhatsapp {
  /** Código de 8 caracteres para digitar no celular. `telefone` só com dígitos. */
  codigoPareamento(telefone: string): Promise<string>;
  /** Endereço do número no WhatsApp, ou null se não tiver conta. */
  localizar(telefones: string[]): Promise<{ jid: string; telefone: string } | null>;
  /** Monta a mensagem e envia a imagem aos servidores do WhatsApp. Nada chega ao cliente ainda. */
  montar(jid: string, parte: ParteMensagem, mensagemId: string): Promise<unknown>;
  /** Entrega a mensagem montada. A confirmação chega depois, por `aoStatus`. */
  transmitir(jid: string, montada: unknown, mensagemId: string): Promise<void>;
  /** O próprio WhatsApp está limitando conversas novas desta conta? Devolve o motivo. */
  restricao(): Promise<string | null>;
  /** Fecha sem desvincular: a sessão continua valendo. Espera as gravações pendentes. */
  encerrar(): Promise<void>;
  /** Desvincula do celular (sai da lista de aparelhos conectados). */
  desvincular(): Promise<void>;
}

export interface OpcoesFabrica {
  armazem: Armazem;
  ouvinte: OuvinteSocket;
  /** Leads já contatados (E.164): só as conversas deles interessam. As demais são descartadas sem abrir. */
  contatos: string[];
  /** Consulta a versão atual do WhatsApp Web (quando ele recusa a que veio com a biblioteca). */
  buscarVersao?: boolean;
}

export type FabricaSocket = (o: OpcoesFabrica) => Promise<SocketWhatsapp>;

/** Id no formato que o WhatsApp Web usa; escolhido antes do envio para reconhecer as confirmações depois. */
export const novoIdMensagem = (aleatorio: Buffer) => `3EB0${aleatorio.toString('hex').toUpperCase().slice(0, 18)}`;
