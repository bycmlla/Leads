/**
 * WhatsApp — abstração de provedor (WhatsAppProvider) com implementação da API oficial da Meta
 * (WhatsApp Business Cloud API, Graph API).
 *
 * Regras:
 *  • Mensagem só é marcada ENVIADA quando a Meta devolve o id (wamid). ENTREGUE/LIDA/FALHOU só por webhook.
 *  • Gerar a mensagem ou abrir o wa.me NUNCA altera o status (fica PREPARADA = PENDENTE no banco).
 *  • Conversa iniciada pela empresa exige TEMPLATE APROVADO pela Meta; os parâmetros seguem a ordem
 *    das variáveis {…} no corpo do modelo.
 *  • Envio real só com WHATSAPP_ENVIO_REAL=true no servidor.
 *  • Embedded Signup (cadastro guiado da Meta) exige App aprovado na Meta: preparado na configuração
 *    manual (phoneNumberId, wabaId, token permanente) — ver docs/integracoes.md.
 */
import crypto from 'node:crypto';
import type { Request } from 'express';
import { getPrisma } from '../db/client';
import { registrarConsumoWhatsapp } from '../db/repositorio';
import { safeError } from '../lib/redact';
import { diaUtc } from '../lib/time';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { atualizarEstadoIntegracao, lerIntegracao, lerSegredos, salvarIntegracao } from './integracoes';

export interface ResultadoEnvio {
  ok: boolean;
  provedorMensagemId?: string;
  erroCodigo?: string;
  erro?: string;
}

export interface WhatsAppProvider {
  readonly nome: string;
  verificar(): Promise<{ ok: boolean; numero?: string; nomeConta?: string; detalhe: string }>;
  enviarTemplate(telefoneE164: string, template: string, idioma: string, parametros: string[]): Promise<ResultadoEnvio>;
}

class MetaCloudApi implements WhatsAppProvider {
  readonly nome = 'meta';
  constructor(
    private phoneNumberId: string,
    private token: string,
  ) {}

  private async graph<T>(caminho: string, corpo?: unknown): Promise<T> {
    const res = await fetch(`https://graph.facebook.com/${AMBIENTE.whatsappApiVersao}/${caminho}`, {
      method: corpo ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${this.token}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const dados = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
    if (!res.ok || dados.error) {
      const e = new Error(dados.error?.message ?? `Meta respondeu ${res.status}`) as Error & { codigo?: string };
      e.codigo = String(dados.error?.code ?? res.status);
      throw e;
    }
    return dados;
  }

  async verificar() {
    try {
      const r = await this.graph<{ display_phone_number?: string; verified_name?: string; quality_rating?: string }>(
        `${this.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`,
      );
      return { ok: true, numero: r.display_phone_number, nomeConta: r.verified_name, detalhe: `Número verificado na Meta${r.quality_rating ? ` (qualidade ${r.quality_rating})` : ''}.` };
    } catch (e) {
      return { ok: false, detalhe: `A Meta recusou as credenciais: ${safeError(e, [this.token])}` };
    }
  }

  async enviarTemplate(telefone: string, template: string, idioma: string, parametros: string[]): Promise<ResultadoEnvio> {
    try {
      const r = await this.graph<{ messages?: { id: string }[] }>(`${this.phoneNumberId}/messages`, {
        messaging_product: 'whatsapp',
        to: telefone.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: template,
          language: { code: idioma },
          ...(parametros.length ? { components: [{ type: 'body', parameters: parametros.map((text) => ({ type: 'text', text })) }] } : {}),
        },
      });
      const id = r.messages?.[0]?.id;
      return id ? { ok: true, provedorMensagemId: id } : { ok: false, erro: 'A Meta não devolveu o identificador da mensagem.' };
    } catch (e) {
      return { ok: false, erroCodigo: (e as { codigo?: string }).codigo, erro: safeError(e, [this.token]) };
    }
  }
}

export async function provedorDoCorretor(corretorId: string): Promise<WhatsAppProvider | null> {
  const integ = await lerIntegracao(corretorId, 'WHATSAPP');
  const s = await lerSegredos(corretorId, 'WHATSAPP').catch(() => null);
  const phoneNumberId = integ.config.phoneNumberId as string | undefined;
  if (!phoneNumberId || !s?.accessToken) return null;
  return new MetaCloudApi(phoneNumberId, s.accessToken);
}

export async function testarWhatsapp(corretorId: string) {
  const p = await provedorDoCorretor(corretorId);
  if (!p) return { ok: false, mensagem: 'Cadastre Phone Number ID e token de acesso antes de testar.' };
  const r = await p.verificar();
  await atualizarEstadoIntegracao(corretorId, 'WHATSAPP', r.ok ? 'CONECTADO' : 'ERRO', r.detalhe);
  if (r.ok) await salvarIntegracao(corretorId, 'WHATSAPP', { config: { numero: r.numero ?? null, nomeConta: r.nomeConta ?? null } });
  publicar({ tipo: 'conexao', corretorId });
  return { ok: r.ok, mensagem: r.ok ? `Conectado: ${r.numero ?? ''} ${r.nomeConta ? `(${r.nomeConta})` : ''}`.trim() : r.detalhe };
}

/**
 * Envia uma mensagem já gravada (status PENDENTE) usando o template aprovado. Atualiza status e consumo.
 * Chamadores devem checar as travas (automação habilitada + WHATSAPP_ENVIO_REAL).
 */
export async function enviarMensagemGravada(mensagemId: string): Promise<ResultadoEnvio> {
  const db = getPrisma();
  const m = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: mensagemId }, include: { modelo: true } });
  if (m.status !== 'PENDENTE' && m.status !== 'FALHOU') return { ok: false, erro: `Mensagem já está ${m.status}.` };
  if (!AMBIENTE.whatsappEnvioReal) return { ok: false, erro: 'Envio real desligado no servidor (WHATSAPP_ENVIO_REAL).' };
  if (!m.modelo || m.modelo.statusAprovacao !== 'APROVADO' || !m.modelo.nomeTemplateMeta) return { ok: false, erro: 'Modelo sem template aprovado pela Meta.' };
  const p = await provedorDoCorretor(m.corretorId);
  if (!p) return { ok: false, erro: 'WhatsApp não configurado.' };
  const parametros = ((m as unknown as { parametros?: string[] }).parametros ?? parametrosDaMensagem(m.conteudo, m.modelo.corpo)) as string[];
  await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { status: 'ENFILEIRADA', tentativas: { increment: 1 } } });
  const r = await p.enviarTemplate(m.telefone, m.modelo.nomeTemplateMeta, m.modelo.idioma, parametros);
  const agora = new Date();
  if (r.ok) {
    await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { status: 'ENVIADA', provedorMensagemId: r.provedorMensagemId, enviadaEm: agora, erroCodigo: null, erroMensagem: null } });
    await db.statusMensagemHistorico.create({ data: { mensagemId: m.id, status: 'ENVIADA', ocorridoEm: agora, detalhe: { origem: 'api' } } });
    await registrarConsumoWhatsapp(db, m.corretorId, diaUtc(agora), { enviadas: 1, chamadasApi: 1 });
  } else {
    await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { status: 'FALHOU', erroCodigo: r.erroCodigo ?? null, erroMensagem: r.erro?.slice(0, 1000) ?? null } });
    await db.statusMensagemHistorico.create({ data: { mensagemId: m.id, status: 'FALHOU', ocorridoEm: agora, detalhe: { erro: r.erro ?? null } } });
    await registrarConsumoWhatsapp(db, m.corretorId, diaUtc(agora), { falhas: 1, chamadasApi: 1 });
  }
  publicar({ tipo: 'lead', corretorId: m.corretorId });
  return r;
}

/**
 * Recupera os valores das variáveis a partir do texto final e do corpo do modelo ({a} … {b}),
 * na ordem em que aparecem — a mesma ordem dos parâmetros {{1}}, {{2}}… do template da Meta.
 */
export function parametrosDaMensagem(texto: string, corpo: string): string[] {
  const partesFixas = corpo.split(/\{[a-z_]+\}/);
  const re = new RegExp(`^${partesFixas.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`, 's');
  const m = texto.match(re);
  return m ? m.slice(1) : [];
}

// ----------------------------------------------------------------------------- webhook da Meta

export function verificarAssinatura(req: Request & { corpoBruto?: Buffer }): boolean {
  if (!AMBIENTE.whatsappAppSecret) return false;
  const assinatura = req.headers['x-hub-signature-256'];
  if (typeof assinatura !== 'string' || !req.corpoBruto) return false;
  const esperado = 'sha256=' + crypto.createHmac('sha256', AMBIENTE.whatsappAppSecret).update(req.corpoBruto).digest('hex');
  const a = Buffer.from(assinatura);
  const b = Buffer.from(esperado);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const MAPA_STATUS: Record<string, 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU'> = { sent: 'ENVIADA', delivered: 'ENTREGUE', read: 'LIDA', failed: 'FALHOU' };
const ORDEM = ['PENDENTE', 'ENFILEIRADA', 'ENVIADA', 'ENTREGUE', 'LIDA'];

/** Processa statuses de mensagens (sent/delivered/read/failed). Idempotente pelo id do evento. */
export async function processarWebhook(corpo: unknown): Promise<number> {
  const db = getPrisma();
  let n = 0;
  const entradas = (corpo as { entry?: { changes?: { value?: { statuses?: Record<string, unknown>[] } }[] }[] })?.entry ?? [];
  for (const e of entradas)
    for (const c of e.changes ?? [])
      for (const s of c.value?.statuses ?? []) {
        const id = String(s.id ?? '');
        const status = MAPA_STATUS[String(s.status ?? '')];
        if (!id || !status) continue;
        const m = await db.mensagemWhatsapp.findUnique({ where: { provedorMensagemId: id } });
        if (!m) continue;
        const quando = new Date(Number(s.timestamp ?? Date.now() / 1000) * 1000);
        const eventoId = `${id}:${s.status}:${s.timestamp ?? ''}`;
        const { count } = await db.statusMensagemHistorico.createMany({
          data: [{ mensagemId: m.id, status, provedorEventoId: eventoId, ocorridoEm: quando, detalhe: { erros: (s.errors as object) ?? null } }],
          skipDuplicates: true,
        });
        if (!count) continue;
        // Status só avança (webhooks podem chegar fora de ordem); FALHOU sempre registra.
        const avanca = status === 'FALHOU' || ORDEM.indexOf(status) > ORDEM.indexOf(m.status);
        if (avanca) {
          await db.mensagemWhatsapp.update({
            where: { id: m.id },
            data: {
              status,
              ...(status === 'ENTREGUE' ? { entregueEm: quando } : {}),
              ...(status === 'LIDA' ? { lidaEm: quando } : {}),
              ...(status === 'FALHOU' ? { erroMensagem: JSON.stringify(s.errors ?? null).slice(0, 1000) } : {}),
            },
          });
        }
        const inc = status === 'ENTREGUE' ? { entregues: 1 } : status === 'LIDA' ? { lidas: 1 } : status === 'FALHOU' ? { falhas: 1 } : null;
        if (inc) await registrarConsumoWhatsapp(db, m.corretorId, diaUtc(quando), inc);
        publicar({ tipo: 'lead', corretorId: m.corretorId });
        n++;
      }
  return n;
}
