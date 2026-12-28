/**
 * WhatsApp Cloud API (Meta), por dois caminhos oficiais com o mesmo formato de mensagem:
 *   • direto na Graph API da Meta;
 *   • pela 360dialog, parceira oficial. Só por um parceiro o número continua no WhatsApp Business do celular
 *     junto com a API (coexistência).
 *
 * Regras:
 *  • Conversa iniciada pela empresa exige TEMPLATE APROVADO; os parâmetros seguem a ordem das variáveis do modelo.
 *  • O cabeçalho do template leva UMA imagem.
 *  • `biz_opaque_callback_data` leva o id da mensagem no CRM e volta no webhook de status.
 */
import fs from 'node:fs';
import { safeError } from '../../lib/redact';
import { comTransformacao } from '../midia';
import { type EnvioPreparado, type EscopoFalha, type EventoStatus, type MensagemSaida, NOME_PROVEDOR, type ProvedorWhatsapp, type RespostaRecebida, type ResultadoEnvio, type SituacaoConta } from './tipos';

/** Passageiros: limites de taxa, serviço indisponível, manutenção. */
const TEMPORARIOS = new Set(['1', '2', '4', '80007', '130429', '131000', '131016', '131048', '131056', '131057', '133004']);
/** Token, permissão, conta restrita/bloqueada, pagamento, número não registrado. */
const DA_CONTA = new Set(['0', '3', '10', '190', '368', '131005', '131031', '131042', '131045', '133010']);
/** Template inexistente, não aprovado, pausado, desativado ou com parâmetros diferentes dos cadastrados. */
const DO_MODELO = new Set(['132000', '132001', '132005', '132007', '132012', '132015', '132016']);
const REDE_NAO_SAIU = /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|ENETUNREACH/;

export function escopoDoErro(codigo: string): EscopoFalha | undefined {
  // 200 a 299: permissões da Graph API. 401/403: status HTTP quando a resposta não traz código próprio.
  if (DA_CONTA.has(codigo) || /^2\d\d$/.test(codigo) || codigo === '401' || codigo === '403') return 'conta';
  return DO_MODELO.has(codigo) ? 'modelo' : undefined;
}

export interface TransporteCloud {
  id: 'meta' | '360dialog';
  base: string;
  cabecalhos: Record<string, string>;
  /** Mascarado em qualquer mensagem de erro. */
  segredo: string;
  caminhos: { mensagens: string; midia: string; situacao: string; templates(nome: string, campos: string): string };
}

const CAMPOS_SITUACAO = 'display_phone_number,verified_name,quality_rating,health_status';

export function transporteMeta(o: { versao: string; phoneNumberId: string; wabaId: string | null; token: string }): TransporteCloud {
  return {
    id: 'meta',
    base: `https://graph.facebook.com/${o.versao}/`,
    cabecalhos: { Authorization: `Bearer ${o.token}` },
    segredo: o.token,
    caminhos: {
      mensagens: `${o.phoneNumberId}/messages`,
      midia: `${o.phoneNumberId}/media`,
      situacao: `${o.phoneNumberId}?fields=${CAMPOS_SITUACAO}`,
      templates: (nome, campos) => {
        if (!o.wabaId) throw new Error('Informe o WABA ID na conexão do WhatsApp para consultar os templates.');
        return `${o.wabaId}/message_templates?name=${encodeURIComponent(nome)}&fields=${campos}`;
      },
    },
  };
}

/** Escrito a partir da documentação pública da 360dialog; ainda não validado com uma conta real. */
export function transporte360dialog(o: { chave: string }): TransporteCloud {
  return {
    id: '360dialog',
    base: 'https://waba-v2.360dialog.io/',
    cabecalhos: { 'D360-API-KEY': o.chave },
    segredo: o.chave,
    caminhos: {
      mensagens: 'messages',
      midia: 'media',
      situacao: `health_status?fields=${CAMPOS_SITUACAO}`,
      // A listagem não documenta filtro por nome: traz a página cheia e procura.
      templates: (_nome, campos) => `message_templates?limit=250&fields=${campos}`,
    },
  };
}

type Saude = { can_send_message?: string; entities?: { entity_type?: string; can_send_message?: string; additional_info?: string[]; errors?: { error_code?: number; error_description?: string; possible_solution?: string }[] }[] };
type Template = { name: string; language: string; status?: string; components?: { type: string; format?: string }[] };
const ENTIDADE: Record<string, string> = { PHONE_NUMBER: 'número', WABA: 'conta do WhatsApp (WABA)', BUSINESS: 'portfólio empresarial', APP: 'aplicativo', MESSAGE_TEMPLATE: 'modelo' };

/** Traduz o health_status da Meta: quem está impedido de enviar e o motivo informado por ela. */
export function lerSaude(h: Saude | undefined): { partes: string[]; bloqueio?: { codigo: string; motivo: string }; aviso?: string } {
  const nome = (t?: string) => ENTIDADE[t ?? ''] ?? t ?? 'conta';
  const rotulo: Record<string, string> = { AVAILABLE: 'liberado', LIMITED: 'com limitações', BLOCKED: 'BLOQUEADO' };
  const partes = (h?.entities ?? []).map((e) => {
    const erro = e.errors?.[0];
    const info = erro ? ` (código ${erro.error_code}: ${[erro.error_description, erro.possible_solution].filter(Boolean).join(' ')})` : e.additional_info?.[0] ? ` (${e.additional_info[0]})` : '';
    return `${nome(e.entity_type)}: ${rotulo[e.can_send_message ?? ''] ?? e.can_send_message ?? 'sem informação'}${info}`;
  });
  if (h?.can_send_message === 'BLOCKED') {
    const presas = (h.entities ?? []).filter((e) => e.can_send_message === 'BLOCKED');
    const erro = presas.flatMap((e) => e.errors ?? [])[0];
    const motivo = [erro?.error_description, erro?.possible_solution].filter(Boolean).join(' ');
    return { partes, bloqueio: { codigo: String(erro?.error_code ?? 'BLOCKED'), motivo: `Envio bloqueado pela Meta em: ${presas.map((e) => nome(e.entity_type)).join(', ') || 'conta'}.${motivo ? ` ${motivo}` : ''}` } };
  }
  if (h?.can_send_message === 'LIMITED') {
    const e = (h.entities ?? []).find((x) => x.can_send_message === 'LIMITED');
    return { partes, aviso: `Envio com limitações em: ${nome(e?.entity_type)}.${e?.additional_info?.[0] ? ` ${e.additional_info[0]}` : ''}` };
  }
  return { partes };
}

export class CloudApi implements ProvedorWhatsapp {
  readonly real = true;
  constructor(private readonly t: TransporteCloud) {}
  get id() {
    return this.t.id;
  }
  private get nome() {
    return NOME_PROVEDOR[this.t.id];
  }

  private async chamar<T>(caminho: string, corpo?: object): Promise<T> {
    const form = corpo instanceof FormData;
    const res = await fetch(this.t.base + caminho, {
      method: corpo ? 'POST' : 'GET',
      headers: { ...this.t.cabecalhos, ...(corpo && !form ? { 'Content-Type': 'application/json' } : {}) },
      body: form ? corpo : corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const dados = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
    if (!res.ok || dados.error) {
      const e = new Error(dados.error?.message ?? `${this.nome} respondeu ${res.status}`) as Error & { codigo?: string };
      e.codigo = String(dados.error?.code ?? res.status);
      throw e;
    }
    return dados;
  }

  private erroDe(e: unknown): { codigo?: string; erro: string } {
    return { codigo: (e as { codigo?: string }).codigo, erro: safeError(e, [this.t.segredo]) };
  }

  async verificar(): Promise<SituacaoConta> {
    try {
      const r = await this.chamar<{ display_phone_number?: string; verified_name?: string; quality_rating?: string; health_status?: Saude }>(this.t.caminhos.situacao);
      const conta = { numero: r.display_phone_number, nomeConta: r.verified_name };
      // A Meta devolve os dados do número mesmo com a conta travada: só o health_status diz se dá para enviar.
      const { bloqueio, aviso, partes } = lerSaude(r.health_status);
      if (bloqueio) return { ok: false, ...conta, detalhe: bloqueio.motivo, partes, bloqueio };
      return { ok: true, ...conta, partes, detalhe: `Número verificado (${this.nome})${r.quality_rating ? `, qualidade ${r.quality_rating}` : ''}.${aviso ? ` ${aviso}` : ''}` };
    } catch (e) {
      const { codigo, erro } = this.erroDe(e);
      const daConta = codigo && escopoDoErro(codigo) === 'conta';
      return { ok: false, detalhe: `${this.nome} recusou a consulta: ${erro}`, ...(daConta ? { bloqueio: { codigo, motivo: erro } } : {}) };
    }
  }

  private async template(nome: string, idioma: string, campos: string): Promise<Template | undefined> {
    const r = await this.chamar<{ data?: Template[] }>(this.t.caminhos.templates(nome, campos));
    return r.data?.find((x) => x.name === nome && x.language === idioma);
  }

  async statusTemplate(nome: string, idioma: string) {
    return (await this.template(nome, idioma, 'name,language,status'))?.status ?? null;
  }

  private async subirImagem(img: { caminho: string; tipo: string }): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', img.tipo);
    form.append('file', new Blob([new Uint8Array(fs.readFileSync(img.caminho))], { type: img.tipo }), img.tipo === 'image/png' ? 'imagem.png' : 'imagem.jpg');
    const r = await this.chamar<{ id?: string }>(this.t.caminhos.midia, form);
    if (!r.id) throw new Error(`${this.nome} não devolveu o identificador da imagem.`);
    return r.id;
  }

  async preparar(m: MensagemSaida): Promise<EnvioPreparado> {
    const recusa = (erroCodigo: string, erro: string) => ({ recusa: { ok: false, erroCodigo, erro } });
    const { modelo } = m;
    if (!modelo) return recusa('SEM_MODELO', 'A API oficial só inicia conversas com um modelo aprovado.');
    if (modelo.parametros.some((x) => /[\n\t]| {5,}/.test(x))) return recusa('PARAMETRO_INVALIDO', 'Um dos dados da mensagem tem quebra de linha, o que a Meta não aceita em parâmetros de template. Ajuste o texto do empreendimento.');
    let imagem: { id: string } | { link: string } | undefined;
    try {
      const t = await this.template(modelo.nomeTemplate, modelo.idioma, 'name,language,components');
      if (t?.components?.some((c) => c.type === 'HEADER' && c.format === 'IMAGE')) {
        // A Meta só aceita JPG e PNG no cabeçalho: o Cloudinary converte as outras.
        if (m.imagens.length) imagem = { link: (/\.webp$/i.test(m.imagens[0]) && comTransformacao(m.imagens[0], 'f_jpg')) || m.imagens[0] };
        else if (m.imagemLocal) imagem = { id: await this.subirImagem(m.imagemLocal) };
        else return recusa('SEM_IMAGEM', 'O template aprovado exige imagem e este empreendimento não tem imagem selecionada para o WhatsApp.');
      } else if (m.imagens.length) return recusa('TEMPLATE_SEM_IMAGEM', 'O modelo acompanha imagens, mas o template aprovado na Meta não tem cabeçalho de imagem. Ajuste o template ou desmarque "acompanha imagens".');
    } catch (e) {
      const { codigo, erro } = this.erroDe(e);
      const escopo = codigo ? escopoDoErro(codigo) : undefined;
      return { recusa: { ok: false, erroCodigo: codigo, erro: `Falha ao preparar a mensagem: ${erro}`, ...(escopo ? { escopo } : { temporario: true }) } };
    }
    return { enviar: () => this.enviar(m, modelo, imagem) };
  }

  private async enviar(m: MensagemSaida, modelo: NonNullable<MensagemSaida['modelo']>, imagem: { id: string } | { link: string } | undefined): Promise<ResultadoEnvio> {
    const nome = this.nome;
    try {
      const r = await this.chamar<{ messages?: { id: string }[] }>(this.t.caminhos.mensagens, {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: m.telefone.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: modelo.nomeTemplate,
          language: { code: modelo.idioma },
          components: [
            ...(imagem ? [{ type: 'header', parameters: [{ type: 'image', image: imagem }] }] : []),
            ...(modelo.parametros.length ? [{ type: 'body', parameters: modelo.parametros.map((text) => ({ type: 'text', text })) }] : []),
          ],
        },
        biz_opaque_callback_data: m.referencia,
      });
      const id = r.messages?.[0]?.id;
      return id ? { ok: true, provedorMensagemId: id } : { ok: false, erroCodigo: 'INCERTO', erro: `${nome} respondeu sem o identificador da mensagem. Confira a conversa antes de reenviar.` };
    } catch (e) {
      const { codigo, erro } = this.erroDe(e);
      if (codigo) return { ok: false, erroCodigo: codigo, erro, temporario: TEMPORARIOS.has(codigo) || /^5\d\d$/.test(codigo), escopo: escopoDoErro(codigo) };
      if (REDE_NAO_SAIU.test(String((e as { cause?: { code?: string } }).cause?.code ?? ''))) return { ok: false, erroCodigo: 'REDE', erro: `Sem conexão com ${nome}.`, temporario: true };
      // Sem resposta: o pedido pode ter sido recebido. Reenviar poderia duplicar a mensagem.
      return { ok: false, erroCodigo: 'INCERTO', erro: `${nome} não respondeu a tempo (${erro}). Confira a conversa antes de reenviar.` };
    }
  }
}

// ----------------------------------------------------------------------------- webhook (mesmo formato nos dois caminhos)

const STATUS: Record<string, EventoStatus['status']> = { sent: 'ENVIADA', delivered: 'ENTREGUE', read: 'LIDA', failed: 'FALHOU' };
interface MensagemCloud {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  [tipo: string]: unknown;
}
interface StatusCloud {
  id?: string;
  status?: string;
  timestamp?: string;
  biz_opaque_callback_data?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
type Valor = { metadata?: { phone_number_id?: string }; statuses?: StatusCloud[]; messages?: MensagemCloud[] };
const valores = (corpo: unknown): Valor[] => ((corpo as { entry?: { changes?: { value?: Valor }[] }[] })?.entry ?? []).flatMap((e) => (e.changes ?? []).map((c) => c.value ?? {}));
const instante = (ts?: string) => new Date(Number(ts ?? Date.now() / 1000) * 1000);

export function lerStatusCloud(corpo: unknown): EventoStatus[] {
  return valores(corpo)
    .flatMap((v) => v.statuses ?? [])
    .flatMap((s) => {
      const status = STATUS[String(s.status ?? '')];
      if (!s.id || !status) return [];
      const e = s.errors?.[0];
      const codigo = String(e?.code ?? '');
      return [
        {
          provedorMensagemId: s.id,
          referencia: s.biz_opaque_callback_data ?? null,
          status,
          em: instante(s.timestamp),
          eventoId: `${s.id}:${s.status}:${s.timestamp ?? ''}`,
          ...(status === 'FALHOU' ? { erro: { codigo: codigo || 'FALHOU', mensagem: e?.error_data?.details ?? e?.message ?? e?.title ?? 'A Meta não informou o motivo.', escopo: codigo ? escopoDoErro(codigo) : undefined } } : {}),
        },
      ];
    });
}

const ROTULO: Record<string, string> = { image: 'Imagem', audio: 'Áudio', video: 'Vídeo', document: 'Documento', sticker: 'Figurinha', location: 'Localização', contacts: 'Contato', reaction: 'Reação' };

function textoDe(m: MensagemCloud): string {
  const t = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  if (t) return t.slice(0, 4000);
  const legenda = (m[m.type ?? ''] as { caption?: string } | undefined)?.caption;
  return `[${ROTULO[m.type ?? ''] ?? 'Mensagem não suportada'}]${legenda ? ` ${legenda.slice(0, 3000)}` : ''}`;
}

export function lerRespostasCloud(corpo: unknown): RespostaRecebida[] {
  return valores(corpo).flatMap((v) => {
    const conta = v.metadata?.phone_number_id;
    if (!conta) return [];
    return (v.messages ?? []).flatMap((m) => (m.id && m.from ? [{ conta, mensagemId: m.id, de: m.from, em: instante(m.timestamp), texto: textoDe(m) }] : []));
  });
}
