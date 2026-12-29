/**
 * Envio e situação do WhatsApp, sem depender de um provedor específico (os provedores ficam em
 * ../whatsapp/provedores: Meta, 360dialog, WhatsApp da corretora e simulador).
 *
 * Regras:
 *  • Mensagem só é marcada ENVIADA quando o provedor devolve o id. ENTREGUE/LIDA/FALHOU só pelo webhook (entregas.ts).
 *  • Gerar a mensagem ou abrir o wa.me NUNCA altera o status (fica PREPARADA = PENDENTE no banco).
 *  • Cada mensagem é RESERVADA no banco antes de sair, com uma trava por telefone: dois processos ou duas
 *    oportunidades do mesmo cliente nunca enviam ao mesmo tempo.
 *  • O primeiro contato tem até duas etapas no mesmo registro: a segunda (segunda-mensagem.ts) é agendada na reserva da
 *    primeira e só sai depois que esta foi aceita. Contam como um contato só.
 *  • Sem resposta do provedor o resultado é INCERTO e nada é reenviado; o webhook resolve depois, se chegar.
 *  • Problema da CONTA (bloqueio, token, pagamento) suspende o envio automático em vez de queimar um cliente por vez.
 *  • Em modo de teste (padrão) só o número de teste recebe. Clientes, só em modo produção e com WHATSAPP_ENVIO_REAL=true
 *    no servidor (../whatsapp/trava.ts).
 */
import crypto from 'node:crypto';
import type { Request } from 'express';
import type { Prisma } from '../generated/prisma/client';
import { acordarFila, FILA_SEGUNDA } from '../automacao/filas';
import { getPrisma } from '../db/client';
import { variantesTelefone } from '../db/normalize';
import { type Db, registrarConsumoWhatsapp } from '../db/repositorio';
import { diaUtc } from '../lib/time';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { MAX_IMAGENS_ENVIO } from '../whatsapp/midia';
import { provedorDoCorretor, type ResultadoEnvio } from '../whatsapp/provedores';
import { destinoBloqueado } from '../whatsapp/trava';
import { notificar, registrarAtividade } from './atividades';
import { imagemDoEmpreendimento } from './imagens';
import { atualizarEstadoIntegracao, lerIntegracao, salvarIntegracao } from './integracoes';
import { textoCompleto, textosDeAgora } from './mensagens';
import { notificarTelegram } from './telegram';
import { diaLocal, inicioDoDia } from './tempo';

/** Cliente pedindo para não receber mensagens (nunca mais recebe o primeiro contato automático). */
export const PEDIDO_PARAR = /^\W*(parar|pare|para de mandar|sair|stop|cancelar|descadastrar|remover|n[aã]o quero (mais )?(receber|contato|mensage)|n[aã]o me (mande|envie))/i;

export async function pediuParaParar(corretorId: string, telefone: string): Promise<boolean> {
  const ms = await getPrisma().mensagemWhatsapp.findMany({ where: { corretorId, direcao: 'ENTRADA', telefone: { in: variantesTelefone(telefone) } }, select: { conteudo: true }, orderBy: { criadoEm: 'desc' }, take: 50 });
  return ms.some((m) => PEDIDO_PARAR.test(m.conteudo.trim()));
}

// ----------------------------------------------------------------------------- situação da conta

export interface BloqueioConta {
  codigo: string;
  motivo: string;
  desde: string;
  /** Antes disto o provedor nem é consultado: as mensagens vão direto para o envio pela corretora. */
  reavaliarEm: string;
}

const REAVALIAR_MS = 30 * 60_000;

export async function bloqueioDaConta(corretorId: string): Promise<BloqueioConta | null> {
  return ((await lerIntegracao(corretorId, 'WHATSAPP')).config.bloqueio as BloqueioConta | null | undefined) ?? null;
}

/** Suspende o envio automático deste corretor até a conta voltar. Avisa a equipe uma vez por dia e por motivo. */
export async function registrarBloqueio(corretorId: string, codigo: string, motivo: string) {
  const anterior = await bloqueioDaConta(corretorId);
  const agora = Date.now();
  const bloqueio: BloqueioConta = { codigo, motivo: motivo.slice(0, 300), desde: anterior?.codigo === codigo ? anterior.desde : new Date(agora).toISOString(), reavaliarEm: new Date(agora + REAVALIAR_MS).toISOString() };
  await salvarIntegracao(corretorId, 'WHATSAPP', { config: { bloqueio }, estado: 'ERRO', detalhe: `Envio automático suspenso (código ${codigo}): ${motivo}`, verificadoAgora: true });
  const mensagem = `O provedor recusou o envio (código ${codigo}): ${motivo} As próximas mensagens vão prontas para a corretora enviar.`;
  const nova = await notificar({ corretorId, tipo: 'INTERVENCAO_NECESSARIA', titulo: 'WhatsApp automático suspenso', mensagem, severidade: 'ERRO', chave: `whatsapp-suspenso:${codigo}:${new Date(agora).toISOString().slice(0, 10)}` });
  if (nova) {
    await registrarAtividade({ corretorId, tipo: 'WHATSAPP_SUSPENSO', titulo: 'WhatsApp automático suspenso', descricao: `Código ${codigo}: ${motivo}`, gravidade: 'ERRO', origem: 'SISTEMA', tecnico: true, evento: 'conexao' });
    await notificarTelegram(corretorId, 'ERRO', `⚠️ ${mensagem}`);
  }
  publicar({ tipo: 'conexao', corretorId });
}

export async function testarWhatsapp(corretorId: string) {
  const p = await provedorDoCorretor(corretorId);
  if (!p) return { ok: false, mensagem: 'Nenhuma API de WhatsApp configurada. Cadastre as credenciais ou use o envio assistido.' };
  const r = await p.verificar();
  if (r.ok) {
    await salvarIntegracao(corretorId, 'WHATSAPP', { config: { numero: r.numero ?? null, nomeConta: r.nomeConta ?? null, bloqueio: null }, estado: 'CONECTADO', detalhe: r.detalhe, verificadoAgora: true });
    publicar({ tipo: 'conexao', corretorId });
    return { ok: true, mensagem: `Conectado: ${r.numero ?? ''} ${r.nomeConta ? `(${r.nomeConta})` : ''}`.trim(), detalhes: [r.detalhe, ...(r.partes ?? [])] };
  }
  if (r.bloqueio) await registrarBloqueio(corretorId, r.bloqueio.codigo, r.bloqueio.motivo);
  else await atualizarEstadoIntegracao(corretorId, 'WHATSAPP', 'ERRO', r.detalhe);
  publicar({ tipo: 'conexao', corretorId });
  return { ok: false, mensagem: r.detalhe, ...(r.partes?.length ? { detalhes: r.partes } : {}) };
}

/** Continua bloqueada? Passado o prazo, consulta a situação (só leitura) em vez de arriscar com um cliente. */
export async function contaSuspensa(corretorId: string): Promise<BloqueioConta | null> {
  const b = await bloqueioDaConta(corretorId);
  if (!b || Date.now() < Date.parse(b.reavaliarEm)) return b;
  if ((await testarWhatsapp(corretorId)).ok) return null;
  // Falha de rede na consulta também não libera: tenta de novo no próximo prazo.
  const atual = (await bloqueioDaConta(corretorId)) ?? b;
  if (Date.now() >= Date.parse(atual.reavaliarEm)) await salvarIntegracao(corretorId, 'WHATSAPP', { config: { bloqueio: { ...atual, reavaliarEm: new Date(Date.now() + REAVALIAR_MS).toISOString() } } });
  return atual;
}

// ----------------------------------------------------------------------------- prevenção de duplicados

const DIAS_SEM_REPETIR = 30;

/**
 * O mesmo cliente já recebeu (ou pode ter recebido) o primeiro contato sobre o mesmo empreendimento?
 * Conta também o envio em andamento e o que ficou sem confirmação: na dúvida, não manda outra vez.
 */
export async function contatoRepetido(db: Db, m: { id: string; corretorId: string; telefone: string; empreendimentoId: string | null }): Promise<string | null> {
  const outra = await db.mensagemWhatsapp.findFirst({
    where: {
      corretorId: m.corretorId,
      id: { not: m.id },
      direcao: 'SAIDA',
      telefone: { in: variantesTelefone(m.telefone) },
      criadoEm: { gte: new Date(Date.now() - DIAS_SEM_REPETIR * 86_400_000) },
      lead: { empreendimentoId: m.empreendimentoId },
      OR: [{ status: { in: ['ENFILEIRADA', 'ENVIADA', 'ENTREGUE', 'LIDA'] } }, { status: 'FALHOU', erroCodigo: 'INCERTO' }],
    },
    orderBy: { criadoEm: 'desc' },
    select: { status: true },
  });
  if (!outra) return null;
  return ['ENVIADA', 'ENTREGUE', 'LIDA'].includes(outra.status) ? 'este telefone já recebeu o primeiro contato sobre o mesmo empreendimento.' : 'há um envio anterior para este telefone, sobre o mesmo empreendimento, ainda sem confirmação.';
}

/** Trava por telefone até o fim da transação. Vale entre processos e servidores diferentes (fica no PostgreSQL). */
export async function travarTelefone(tx: Prisma.TransactionClient, corretorId: string, telefone: string) {
  const [canonico] = variantesTelefone(telefone);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${corretorId}:${canonico}`}, 0))`;
}

/** Primeiros contatos automáticos de hoje (fuso do corretor), contando os que estão saindo e os sem confirmação. */
export async function usoDoDia(corretorId: string): Promise<{ limite: number; usadas: number; dia: string }> {
  const db = getPrisma();
  const c = await db.corretor.findUniqueOrThrow({ where: { id: corretorId }, select: { fusoHorario: true, configuracao: { select: { limiteDiarioMensagens: true } } } });
  const dia = diaLocal(new Date(), c.fusoHorario);
  const desde = inicioDoDia(dia, c.fusoHorario);
  const usadas = await db.mensagemWhatsapp.count({
    where: { corretorId, direcao: 'SAIDA', leadId: { not: null }, provedor: { not: 'assistido' }, OR: [{ enviadaEm: { gte: desde } }, { status: 'ENFILEIRADA' }, { status: 'FALHOU', erroCodigo: 'INCERTO', atualizadoEm: { gte: desde } }] },
  });
  return { limite: c.configuracao?.limiteDiarioMensagens ?? 10, usadas, dia };
}

const chaveSegunda = (m: { id: string; corretorId: string }) => `${m.corretorId}:segunda-mensagem:${m.id}`;
/** Mais que o tempo máximo da primeira etapa (mensagem e segunda imagem). Só vale se o servidor cair no meio do caminho. */
const RESERVA_SEGUNDA_MS = 90_000;

/**
 * A segunda etapa fica agendada junto com a reserva da primeira, antes de qualquer envio: uma queda entre as duas não a
 * perde. Uma tarefa por mensagem; uma nova tentativa da primeira reaproveita a mesma.
 */
async function agendarSegunda(tx: Prisma.TransactionClient, m: { id: string; corretorId: string }, porPessoa: boolean) {
  const dados = { payload: { mensagemId: m.id, porPessoa }, disponivelEm: new Date(Date.now() + RESERVA_SEGUNDA_MS) };
  await tx.tarefaFila.upsert({
    where: { chaveIdempotencia: chaveSegunda(m) },
    create: { ...dados, corretorId: m.corretorId, fila: FILA_SEGUNDA, tipo: 'segunda_mensagem', chaveIdempotencia: chaveSegunda(m) },
    update: { ...dados, status: 'PENDENTE', tentativas: 0, bloqueadaPor: null, bloqueadaAte: null, ultimoErro: null, concluidaEm: null },
  });
}

/** A primeira mensagem foi aceita: a segunda pode sair agora. */
export async function liberarSegunda(m: { id: string; corretorId: string }) {
  const { count } = await getPrisma().tarefaFila.updateMany({ where: { chaveIdempotencia: chaveSegunda(m), status: 'PENDENTE' }, data: { disponivelEm: new Date() } });
  if (count) acordarFila(FILA_SEGUNDA);
}

type Reserva = { ok: true } | { ok: false; erroCodigo: string; erro: string };

/**
 * PENDENTE → ENFILEIRADA, uma única vez. Só quem conseguir a reserva pode chamar o provedor. Grava o texto que vai sair;
 * sem `segunda`, as duas etapas foram juntas nele.
 */
async function reservarEnvio(
  m: { id: string; corretorId: string; telefone: string; leadId: string | null; empreendimentoId: string | null },
  o: { provedor: string; provedorMensagemId?: string; texto: string; segunda: string | null; porPessoa: boolean },
): Promise<Reserva> {
  return getPrisma().$transaction(async (tx) => {
    await travarTelefone(tx, m.corretorId, m.telefone);
    const repetido = m.leadId ? await contatoRepetido(tx, m) : null;
    if (repetido) return { ok: false, erroCodigo: 'REPETIDA', erro: repetido };
    const { count } = await tx.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'PENDENTE' }, data: { status: 'ENFILEIRADA', provedor: o.provedor, conteudo: o.texto, segundaTexto: o.segunda, segundaStatus: o.segunda ? 'PENDENTE' : null, tentativas: { increment: 1 }, ...(o.provedorMensagemId ? { provedorMensagemId: o.provedorMensagemId } : {}) } });
    if (!count) return { ok: false, erroCodigo: 'JA_PROCESSADA', erro: 'Mensagem já está sendo enviada ou já foi enviada.' };
    if (o.segunda) await agendarSegunda(tx, m, o.porPessoa);
    return { ok: true };
  });
}

// ----------------------------------------------------------------------------- envio

/**
 * Imagens cadastradas AGORA para o empreendimento do lead, entre as escolhidas no preparo e na mesma ordem. Imagem que
 * mudou de empreendimento, foi desmarcada ou removida depois do preparo não vai.
 */
export async function imagensConferidas(midias: unknown, empreendimentoId: string | null): Promise<string[]> {
  const ids = (Array.isArray(midias) ? (midias as { imagemId?: string }[]) : []).map((x) => x?.imagemId).filter((x): x is string => typeof x === 'string');
  if (!ids.length || !empreendimentoId) return [];
  const xs = await getPrisma().empreendimentoImagem.findMany({ where: { id: { in: ids }, empreendimentoId, enviarWhatsapp: true }, select: { id: true, url: true } });
  const url = new Map(xs.map((x) => [x.id, x.url]));
  return ids.map((id) => url.get(id)).filter((u): u is string => !!u && /^https:\/\//i.test(u));
}

/**
 * Envia uma mensagem já gravada (status PENDENTE): com o template aprovado nas APIs oficiais, ou com o texto e as imagens
 * no WhatsApp da corretora, onde o link segue depois, na segunda etapa. Atualiza status, histórico e consumo. Chamadores checam a automação; o modo de teste e a
 * trava do servidor são conferidos aqui. `porPessoa`: alguém clicou para enviar esta mensagem a este cliente.
 */
export async function enviarMensagemGravada(mensagemId: string, o: { semImagens?: boolean; porPessoa?: boolean } = {}): Promise<ResultadoEnvio> {
  const db = getPrisma();
  const m = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: mensagemId }, include: { modelo: true, lead: { select: { empreendimentoId: true } } } });
  if (m.status !== 'PENDENTE') return { ok: false, erroCodigo: 'JA_PROCESSADA', erro: `Mensagem já está ${m.status}.` };
  const p = await provedorDoCorretor(m.corretorId);
  const bloqueio = await destinoBloqueado(m.corretorId, m.telefone, { simulado: p?.real === false, porPessoa: o.porPessoa });
  if (bloqueio) return { ok: false, erroCodigo: 'BLOQUEADO', erro: bloqueio };
  if (!p) return { ok: false, erro: 'WhatsApp não configurado.' };
  const etapas = await textosDeAgora(db, m);
  // As APIs oficiais só abrem conversa com um template: as duas etapas vão nele, juntas.
  const texto = p.semTemplate ? etapas.texto : textoCompleto(etapas.texto, etapas.segunda);
  const segunda = p.semTemplate ? etapas.segunda : null;
  const template = !p.semTemplate && m.modelo?.statusAprovacao === 'APROVADO' && m.modelo.nomeTemplateMeta ? { nomeTemplate: m.modelo.nomeTemplateMeta, idioma: m.modelo.idioma, parametros: parametrosDaMensagem(texto, textoCompleto(m.modelo.corpo, m.modelo.segundaMensagem)) } : null;
  if (!p.semTemplate && !template) return { ok: false, erro: 'Modelo sem template aprovado pela Meta.' };
  const empreendimentoId = m.lead?.empreendimentoId ?? null;
  // Imagens escolhidas no preparo (do próprio empreendimento do lead), a principal primeiro.
  const imagens = o.semImagens ? [] : p.semTemplate ? await imagensConferidas(m.midias, empreendimentoId) : linksDasMidias(m.midias);

  // Antes de reservar: nada aqui chega ao cliente, então pode ser repetido à vontade.
  const preparo = await p.preparar({
    referencia: m.id,
    telefone: m.telefone,
    texto,
    modelo: template,
    imagens,
    porPessoa: o.porPessoa,
    imagemLocal: !p.semTemplate && !imagens.length && empreendimentoId ? imagemDoEmpreendimento(empreendimentoId) : null,
  });
  if ('recusa' in preparo) return preparo.recusa;
  const reserva = await reservarEnvio({ ...m, empreendimentoId }, { provedor: p.id, provedorMensagemId: preparo.mensagemId, texto, segunda, porPessoa: !!o.porPessoa });
  if (!reserva.ok) return reserva;

  const r = await preparo.enviar();
  const agora = new Date();
  if (r.ok) {
    // O webhook pode chegar antes desta linha: o status dele, mais avançado, não é rebaixado.
    await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'ENFILEIRADA' }, data: { status: 'ENVIADA' } });
    await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { provedorMensagemId: r.provedorMensagemId, enviadaEm: agora, erroCodigo: null, erroMensagem: null } });
    await db.statusMensagemHistorico.create({ data: { mensagemId: m.id, status: 'ENVIADA', ocorridoEm: agora, detalhe: { origem: 'api', provedor: p.id, ...(p.semTemplate ? { imagens: imagens.slice(0, Math.min(imagens.length, MAX_IMAGENS_ENVIO) - (r.extrasFalhas ?? 0)) } : {}) } } });
    await registrarConsumoWhatsapp(db, m.corretorId, diaUtc(agora), { enviadas: 1, chamadasApi: 1 }, 'TOTAL', p.id);
    if (segunda) await liberarSegunda(m);
  } else {
    const { count } = await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'ENFILEIRADA' }, data: { status: 'FALHOU', erroCodigo: r.erroCodigo ?? null, erroMensagem: r.erro?.slice(0, 1000) ?? null } });
    // Sem resposta, mas o webhook já confirmou enquanto esperávamos: foi enviada.
    if (!count && segunda) await liberarSegunda(m);
    if (!count) return { ok: true, provedorMensagemId: (await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: m.id } })).provedorMensagemId ?? undefined };
    await db.statusMensagemHistorico.create({ data: { mensagemId: m.id, status: 'FALHOU', ocorridoEm: agora, detalhe: { origem: 'api', provedor: p.id, codigo: r.erroCodigo ?? null, erro: r.erro ?? null } } });
    await registrarConsumoWhatsapp(db, m.corretorId, diaUtc(agora), { falhas: 1, chamadasApi: 1 }, 'TOTAL', p.id);
  }
  publicar({ tipo: 'lead', corretorId: m.corretorId });
  return r;
}

export const linksDasMidias = (midias: unknown): string[] => (Array.isArray(midias) ? (midias as { url?: string }[]) : []).map((x) => x?.url).filter((u): u is string => typeof u === 'string' && /^https:\/\//.test(u));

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

// ----------------------------------------------------------------------------- autenticação dos webhooks

const iguais = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Meta: HMAC do corpo original com o App Secret. */
export function verificarAssinatura(req: Request & { corpoBruto?: Buffer }): boolean {
  if (!AMBIENTE.whatsappAppSecret) return false;
  const assinatura = req.headers['x-hub-signature-256'];
  if (typeof assinatura !== 'string' || !req.corpoBruto) return false;
  return iguais(assinatura, 'sha256=' + crypto.createHmac('sha256', AMBIENTE.whatsappAppSecret).update(req.corpoBruto).digest('hex'));
}

/** 360dialog: o cabeçalho Authorization cadastrado junto com a URL do webhook. */
export function verificarSegredoWebhook(req: Request): boolean {
  return !!AMBIENTE.whatsappWebhookSegredo && iguais(req.headers.authorization ?? '', `Bearer ${AMBIENTE.whatsappWebhookSegredo}`);
}
