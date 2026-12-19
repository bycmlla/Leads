/**
 * Clientes (leads): formato da API e fluxo de captura.
 *
 * Fluxo de um lead captado do portal (processarLeadCapturado):
 *   armazenamento (upsert por MDVOP, sem duplicar) → identificação do empreendimento (só correspondência
 *   EXATA/CONFIRMADA) → mensagem preparada (dados aprovados) → envio real opcional → notificações.
 * Proteção: leads anteriores ao início do monitoramento são importados SEM mensagem/notificação
 * (evita mandar boas-vindas para clientes antigos ao ligar o sistema).
 */
import type { Lead as LeadDb, Prisma } from '../generated/prisma/client';
import { getPrisma } from '../db/client';
import { normalizarMdvop } from '../db/normalize';
import { salvarLead } from '../db/repositorio';
import { resolverEmpreendimento } from '../empreendimentos/correspondencia';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { notificar, registrarAtividade } from './atividades';
import { gerarMensagem } from './mensagens';
import { notificarTelegram } from './telegram';
import { enviarMensagemGravada } from './whatsapp';

export type StatusMensagemApi = 'SEM_MENSAGEM' | 'PREPARADA' | 'ENFILEIRADA' | 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU' | 'CANCELADA';

export const statusApi = (s: string | null | undefined): StatusMensagemApi =>
  !s ? 'SEM_MENSAGEM' : s === 'PENDENTE' ? 'PREPARADA' : s === 'RECEBIDA' ? 'ENTREGUE' : (s as StatusMensagemApi);

export const INCLUIR_RESUMO = {
  empreendimento: { select: { nome: true, nomeComercial: true } },
  mensagens: { where: { direcao: 'SAIDA' as const }, orderBy: { criadoEm: 'desc' as const }, take: 1, select: { status: true } },
} satisfies Prisma.LeadInclude;

type LeadComResumo = LeadDb & { empreendimento: { nome: string; nomeComercial: string | null } | null; mensagens: { status: string }[] };

export function paraApi(l: LeadComResumo) {
  return {
    id: l.id,
    corretorId: l.corretorId,
    nome: l.nome,
    telefone: l.telefone,
    email: l.email,
    empreendimentoId: l.empreendimentoId,
    empreendimentoNome: l.empreendimento?.nome ?? l.empreendimentoTexto ?? null,
    origem: l.canalOrigem ?? l.midiaOrigem ?? (l.cadastroManual ? 'Cadastro manual' : null),
    mdvop: l.mdvop,
    recebidoEm: l.detectadoEm.toISOString(),
    aceitoEm: l.aceitoEm?.toISOString() ?? null,
    tempoReacaoSeg: l.aceitoEm ? Math.max(0, Math.round((l.aceitoEm.getTime() - l.detectadoEm.getTime()) / 1000)) : null,
    etapa: l.etapa,
    statusMensagem: statusApi(l.mensagens[0]?.status),
    observacoes: l.observacoes,
    proximoRetornoEm: l.proximoRetornoEm?.toISOString() ?? null,
    cadastroManual: l.cadastroManual,
  };
}

export async function detalheLead(id: string) {
  const db = getPrisma();
  const l = await db.lead.findUnique({ where: { id }, include: INCLUIR_RESUMO });
  if (!l) return null;
  const [msg, interacoes] = await Promise.all([
    db.mensagemWhatsapp.findFirst({ where: { leadId: id, corretorId: l.corretorId, direcao: 'SAIDA' }, orderBy: { criadoEm: 'desc' }, include: { modelo: true } }),
    db.interacaoLead.findMany({ where: { leadId: id, corretorId: l.corretorId }, orderBy: { ocorridoEm: 'desc' }, take: 100 }),
  ]);
  return {
    ...paraApi(l),
    campanha: l.campanha,
    mensagem: msg
      ? {
          texto: msg.conteudo,
          status: statusApi(msg.status),
          modelo: msg.modelo?.nome ?? null,
          modeloAprovadoMeta: msg.modelo?.statusAprovacao === 'APROVADO' && !!msg.modelo.nomeTemplateMeta,
          preparadaEm: msg.criadoEm.toISOString(),
          enviadaEm: msg.enviadaEm?.toISOString() ?? null,
          entregueEm: msg.entregueEm?.toISOString() ?? null,
          lidaEm: msg.lidaEm?.toISOString() ?? null,
          erro: msg.erroMensagem,
        }
      : null,
    historico: interacoes.map((i) => ({ id: i.id, tipo: i.tipo, descricao: i.descricao, autor: i.autor, ocorridoEm: i.ocorridoEm.toISOString() })),
  };
}

export function registrarInteracao(db: Prisma.TransactionClient | ReturnType<typeof getPrisma>, o: { leadId: string; corretorId: string; tipo: string; descricao: string; autor?: string | null; usuarioId?: string | null; em?: Date }) {
  return db.interacaoLead.create({
    data: { leadId: o.leadId, corretorId: o.corretorId, tipo: o.tipo, descricao: o.descricao.slice(0, 2000), autor: o.autor ?? null, usuarioId: o.usuarioId ?? null, ...(o.em ? { ocorridoEm: o.em } : {}) },
  });
}

async function automacaoHabilitada(corretorId: string, chave: string) {
  const a = await getPrisma().automacaoCorretor.findUnique({ where: { corretorId_chave: { corretorId, chave } } });
  return !!a?.habilitada;
}

export async function marcarExecucao(corretorId: string, chave: string, ok: boolean, erro?: string) {
  const agora = new Date();
  await getPrisma()
    .automacaoCorretor.update({
      where: { corretorId_chave: { corretorId, chave } },
      data: ok ? { ultimaExecucaoEm: agora, ultimoSucessoEm: agora } : { ultimaExecucaoEm: agora, ultimoErroEm: agora, ultimoErro: erro?.slice(0, 500) ?? null },
    })
    .catch(() => undefined);
}

export interface LeadCapturado {
  mdvop: string;
  portalOportunidadeId?: string | null;
  portalClienteId?: string | null;
  nome?: string | null;
  telefone?: string | null;
  email?: string | null;
  empreendimentoTexto?: string | null;
  campanha?: string | null;
  canalOrigem?: string | null;
  midiaOrigem?: string | null;
  fase?: string | null;
  subfase?: string | null;
  /** Data de criação da oportunidade no portal. */
  criadoNoPortalEm?: Date | null;
  expiraEm?: Date | null;
  aceitoEm?: Date | null;
}

/**
 * Armazena e dá sequência a um lead captado. `novo` = criado agora e posterior à linha de base do
 * monitoramento (só esses recebem mensagem/notificação).
 */
export async function processarLeadCapturado(corretorId: string, c: LeadCapturado, linhaDeBase: Date) {
  const db = getPrisma();
  const mdvop = normalizarMdvop(c.mdvop);
  if (!mdvop) return { ok: false as const, motivo: 'MDVOP inválido' };
  if (!(await automacaoHabilitada(corretorId, 'armazenamento'))) return { ok: false as const, motivo: 'armazenamento desligado' };

  const existia = await db.lead.findUnique({ where: { corretorId_mdvop: { corretorId, mdvop } }, select: { id: true, empreendimentoId: true } });

  // Identificação do empreendimento: só correspondência utilizável (nunca associa sozinho em caso de dúvida).
  let empreendimentoId: string | null = existia?.empreendimentoId ?? null;
  if (!empreendimentoId && c.empreendimentoTexto && (await automacaoHabilitada(corretorId, 'identificacao_empreendimento'))) {
    try {
      const r = await resolverEmpreendimento(db, c.empreendimentoTexto, { registrar: true });
      if (r.utilizavel && r.empreendimentoId) empreendimentoId = r.empreendimentoId;
      await marcarExecucao(corretorId, 'identificacao_empreendimento', true);
    } catch (e) {
      await marcarExecucao(corretorId, 'identificacao_empreendimento', false, safeError(e));
    }
  }

  const lead = await salvarLead(db, corretorId, {
    mdvop,
    portalOportunidadeId: c.portalOportunidadeId,
    portalClienteId: c.portalClienteId,
    nome: c.nome,
    telefone: c.telefone,
    email: c.email,
    empreendimentoId,
    empreendimentoTexto: c.empreendimentoTexto,
    campanha: c.campanha,
    canalOrigem: c.canalOrigem,
    midiaOrigem: c.midiaOrigem,
    fase: c.fase,
    subfase: c.subfase,
    expiraEm: c.expiraEm,
    aceitoEm: c.aceitoEm,
    status: existia ? undefined : 'ACEITO',
  });
  if (!existia && c.criadoNoPortalEm) await db.lead.update({ where: { id: lead.id }, data: { detectadoEm: c.criadoNoPortalEm } });
  await marcarExecucao(corretorId, 'armazenamento', true);
  if (existia) return { ok: true as const, novo: false, leadId: lead.id };

  // Sem data legível não há como garantir que é novo: trata como antigo (nunca dispara mensagem na dúvida).
  // Lead que o próprio robô acabou de aceitar é sempre novo, mesmo que a oportunidade tenha sido criada antes.
  const recente = (!!c.aceitoEm && c.aceitoEm >= linhaDeBase) || (!!c.criadoNoPortalEm && c.criadoNoPortalEm >= linhaDeBase);
  await registrarInteracao(db, {
    leadId: lead.id,
    corretorId,
    tipo: 'SISTEMA',
    descricao: recente ? 'Cliente captado no Portal GO pelo monitoramento' : 'Cliente importado do Portal GO (anterior ao início do monitoramento — sem mensagem automática)',
    autor: 'Robô',
  });
  if (!recente) {
    publicar({ tipo: 'lead', corretorId });
    return { ok: true as const, novo: false, leadId: lead.id };
  }

  const nomeEmp = empreendimentoId ? (await db.empreendimento.findUnique({ where: { id: empreendimentoId }, select: { nome: true } }))?.nome : c.empreendimentoTexto;
  if (empreendimentoId) await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'SISTEMA', descricao: `Empreendimento identificado: ${nomeEmp}`, autor: 'Robô' });
  else if (c.empreendimentoTexto) {
    // Sem certeza de qual é o empreendimento: o cliente recebe a mensagem genérica e a equipe é avisada.
    await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'SISTEMA', descricao: `Empreendimento "${c.empreendimentoTexto}" não reconhecido no cadastro: usada a mensagem genérica`, autor: 'Robô' });
    await notificar({ corretorId, tipo: 'SISTEMA', titulo: 'Empreendimento não reconhecido', mensagem: `"${c.empreendimentoTexto}" veio do portal e não corresponde com certeza a nenhum cadastro. Os clientes dele recebem a mensagem genérica.`, severidade: 'AVISO', chave: `emp-nao-reconhecido:${corretorId}:${c.empreendimentoTexto.trim().toLowerCase().slice(0, 100)}` });
  }
  await registrarAtividade({ corretorId, tipo: 'CLIENTE_CAPTADO', titulo: 'Novo cliente recebido', descricao: `${c.nome ?? 'Cliente'}${nomeEmp ? ` — ${nomeEmp}` : ''}`, gravidade: 'SUCESSO', origem: 'ROBO', leadId: lead.id, evento: 'lead' });
  await notificar({ corretorId, tipo: 'NOVO_LEAD', titulo: 'Novo cliente recebido', mensagem: `${c.nome ?? 'Cliente'}${nomeEmp ? ` · ${nomeEmp}` : ''}`, chave: `novo-lead:${mdvop}`, referencia: { tipo: 'lead', id: lead.id } });
  await notificarTelegram(corretorId, 'NOVO_LEAD', `🏠 Novo cliente: ${c.nome ?? 'sem nome'}${nomeEmp ? `\nEmpreendimento: ${nomeEmp}` : ''}\nMDVOP: ${mdvop}`);

  await prepararEEnviar(corretorId, lead.id);
  return { ok: true as const, novo: true, leadId: lead.id };
}

/** Gera a mensagem (se a automação estiver ligada) e envia de verdade somente com todas as travas liberadas. */
export async function prepararEEnviar(corretorId: string, leadId: string) {
  const db = getPrisma();
  if (!(await automacaoHabilitada(corretorId, 'geracao_mensagens'))) return;
  const lead = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
  if (!lead.telefone) {
    await registrarInteracao(db, { leadId, corretorId, tipo: 'MENSAGEM', descricao: 'Mensagem não preparada: cliente sem telefone válido', autor: 'Robô' });
    return;
  }
  try {
    const g = await gerarMensagem(db, { corretorId, nomeCliente: lead.nome, empreendimentoId: lead.empreendimentoId });
    if (!g) {
      await marcarExecucao(corretorId, 'geracao_mensagens', false, 'Nenhum modelo ativo pôde ser preenchido');
      return;
    }
    const { count } = await db.mensagemWhatsapp.createMany({
      data: [{ corretorId, leadId, modeloId: g.modelo.id, direcao: 'SAIDA', telefone: lead.telefone, conteudo: g.texto, status: 'PENDENTE', chaveIdempotencia: `boas-vindas:${leadId}` }],
      skipDuplicates: true,
    });
    if (!count) return; // já preparada antes (idempotência)
    await registrarInteracao(db, { leadId, corretorId, tipo: 'MENSAGEM', descricao: `Mensagem de boas-vindas preparada (${g.modelo.nome})`, autor: 'Robô' });
    await marcarExecucao(corretorId, 'geracao_mensagens', true);
    publicar({ tipo: 'lead', corretorId });

    const podeEnviar = AMBIENTE.whatsappEnvioReal && (await automacaoHabilitada(corretorId, 'envio_whatsapp')) && g.modelo.statusAprovacao === 'APROVADO' && !!g.modelo.nomeTemplateMeta;
    if (!podeEnviar) return;
    const m = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { corretorId_chaveIdempotencia: { corretorId, chaveIdempotencia: `boas-vindas:${leadId}` } } });
    const r = await enviarMensagemGravada(m.id);
    await marcarExecucao(corretorId, 'envio_whatsapp', r.ok, r.erro);
    await registrarInteracao(db, { leadId, corretorId, tipo: 'MENSAGEM', descricao: r.ok ? 'Mensagem enviada pelo WhatsApp (aceita pela Meta)' : `Falha no envio pelo WhatsApp: ${r.erro}`, autor: 'Robô' });
    if (r.ok) {
      await db.lead.update({ where: { id: leadId }, data: { primeiroContatoEm: new Date(), etapa: 'AGUARDANDO_CONTATO' } });
      await notificarTelegram(corretorId, 'MENSAGEM_ENVIADA', `✅ Boas-vindas enviada para ${lead.nome ?? lead.telefone}`);
    } else await notificarTelegram(corretorId, 'ERRO', `⚠️ Falha ao enviar WhatsApp para ${lead.nome ?? lead.telefone}: ${r.erro}`);
    await registrarAtividade({ corretorId, tipo: r.ok ? 'MENSAGEM_ENVIADA' : 'MENSAGEM_FALHOU', titulo: r.ok ? 'Mensagem enviada' : 'Falha no envio da mensagem', descricao: lead.nome, gravidade: r.ok ? 'SUCESSO' : 'ERRO', origem: 'ROBO', leadId, evento: 'lead' });
  } catch (e) {
    await marcarExecucao(corretorId, 'geracao_mensagens', false, safeError(e));
  }
}
