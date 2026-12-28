/**
 * Contrato entre o CRM e qualquer provedor de WhatsApp. O resto do sistema (fila, travas, histórico, painel) só
 * conhece estes tipos: para trocar de provedor, implemente `ProvedorWhatsapp` e registre em ./index.ts.
 *
 * O envio tem duas fases de propósito:
 *   preparar() — confere modelo, imagem e parâmetros. Nada chega ao cliente: pode ser repetido à vontade.
 *   enviar()   — chamado UMA vez, depois que a mensagem foi reservada no banco. Sem resposta = resultado incerto.
 */

/** 'assistido' não é uma API: a mensagem vai pronta para a corretora, que envia do próprio celular. */
export type IdProvedor = 'meta' | '360dialog' | 'baileys' | 'simulado' | 'assistido';
export type IdProvedorApi = Exclude<IdProvedor, 'assistido'>;

/** Como cada um aparece nas mensagens para as pessoas ("aceita pela Meta"). */
export const NOME_PROVEDOR: Record<IdProvedor, string> = { meta: 'Meta', '360dialog': '360dialog', baileys: 'conexão do WhatsApp', simulado: 'API simulada', assistido: 'corretora' };

/**
 * De quem é o problema quando o envio falha:
 *   conta  — nada sai até alguém resolver (conta bloqueada, token vencido, pagamento): vale para todos os clientes;
 *   modelo — o template não pode ser usado: vale para todos os clientes daquele modelo.
 * Ausente = problema só deste envio (ex.: número sem WhatsApp).
 */
export type EscopoFalha = 'conta' | 'modelo';

export interface ResultadoEnvio {
  ok: boolean;
  provedorMensagemId?: string;
  erroCodigo?: string;
  erro?: string;
  /** Recusado por um motivo passageiro: com certeza não foi entregue, pode tentar de novo. */
  temporario?: boolean;
  escopo?: EscopoFalha;
  /** A mensagem foi, mas esta quantidade de imagens complementares não. */
  extrasFalhas?: number;
}

export interface MensagemSaida {
  /** Id da mensagem no CRM. Volta nos avisos de entrega e resolve envios que ficaram sem resposta. */
  referencia: string;
  /** E.164 (+55…). */
  telefone: string;
  /** Texto final, já preenchido. */
  texto: string;
  /** null só nos provedores que não usam template (`semTemplate`). */
  modelo: { nomeTemplate: string; idioma: string; parametros: string[] } | null;
  /** Links https das imagens, a principal primeiro. */
  imagens: string[];
  /** Imagem antiga guardada no disco do servidor (só quando não há imagens por link). */
  imagemLocal: { caminho: string; tipo: string } | null;
  /** Uma pessoa clicou para enviar esta mensagem: vale também no modo de teste. */
  porPessoa?: boolean;
}

/** `mensagemId`: quando o provedor deixa escolher o id antes, ele é gravado na reserva e resolve o envio que ficar sem resposta. */
export type EnvioPreparado = { recusa: ResultadoEnvio } | { mensagemId?: string; enviar(): Promise<ResultadoEnvio> };

export interface SituacaoConta {
  ok: boolean;
  numero?: string;
  nomeConta?: string;
  detalhe: string;
  /** Situação de cada parte da conta (número, WABA, portfólio, aplicativo), quando a API informa. */
  partes?: string[];
  /** Quando a própria API informa que a conta não pode enviar. */
  bloqueio?: { codigo: string; motivo: string };
}

export interface ProvedorWhatsapp {
  readonly id: IdProvedorApi;
  /** false = simulador: nenhuma chamada externa. */
  readonly real: boolean;
  /** Envia texto livre: não depende de modelo aprovado pela Meta. */
  readonly semTemplate?: true;
  /** Só leitura: nunca envia mensagem. */
  verificar(): Promise<SituacaoConta>;
  preparar(m: MensagemSaida): Promise<EnvioPreparado>;
  /** Situação do template (APPROVED, PENDING, REJECTED, PAUSED, DISABLED…) ou null se não existir. */
  statusTemplate(template: string, idioma: string): Promise<string | null>;
}

// ----------------------------------------------------------------------------- avisos recebidos (webhook)

export interface EventoStatus {
  provedorMensagemId: string;
  /** `referencia` enviada em MensagemSaida, quando o provedor a devolve. */
  referencia: string | null;
  status: 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU';
  em: Date;
  /** Identifica o evento: provedores reenviam o mesmo aviso. */
  eventoId: string;
  erro?: { codigo: string; mensagem: string; escopo?: EscopoFalha };
}

export interface RespostaRecebida {
  /** Identificador do número da corretora no provedor (na Meta, o Phone Number ID). */
  conta: string;
  mensagemId: string;
  de: string;
  em: Date;
  texto: string;
}
