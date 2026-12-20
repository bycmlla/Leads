/**
 * Clientes (leads): formato da API e fluxo de captura.
 *
 * Fluxo de um lead captado do portal (processarLeadCapturado):
 *   armazenamento (upsert por MDVOP, sem duplicar) → identificação do empreendimento (só correspondência
 *   EXATA/CONFIRMADA) → [fila extração: ficha] → mensagem preparada (dados aprovados) →
 *   [fila registro: fase "Lead em tentativa de contato" no GO CRM, se ligado] →
 *   [fila whatsapp: envio real, se ligado] → [fila registro: anotação da tentativa de contato, se ligado].
 * Cada etapa grava a próxima na fila junto com o próprio resultado: reiniciar o servidor não perde nem repete.
 * Proteção: só é "novo" quem o robô aceitou ou quem chegou depois do início do monitoramento, há menos de
 * 24 h e ainda sem atendimento no portal. Os demais são importados SEM mensagem/notificação.
 */
import type { Lead as LeadDb, Prisma } from '../generated/prisma/client';
import { getPrisma } from '../db/client';
import { normalizarMdvop } from '../db/normalize';
import { enfileirar, salvarLead, type TarefaReservada } from '../db/repositorio';
import { AdiarTarefa, acordarFila, FILA_WHATSAPP, filaExtracao, filaRegistro } from '../automacao/filas';
import { resolverEmpreendimento } from '../empreendimentos/correspondencia';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { notificar, registrarAtividade } from './atividades';
import { gerarMensagem } from './mensagens';
import { notificarTelegram } from './telegram';
import { enviarMensagemGravada, pediuParaParar } from './whatsapp';

/** Depois disso o primeiro contato automático não faz mais sentido. */
const VALIDADE_PRIMEIRO_CONTATO_MS = 24 * 3600_000;

export type StatusMensagemApi = 'SEM_MENSAGEM' | 'PREPARADA' | 'ENFILEIRADA' | 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU' | 'CANCELADA';

export const statusApi = (s: string | null | undefined): StatusMensagemApi =>
  !s ? 'SEM_MENSAGEM' : s === 'PENDENTE' ? 'PREPARADA' : s === 'RECEBIDA' ? 'ENTREGUE' : (s as StatusMensagemApi);

export const INCLUIR_RESUMO = {
  empreendimento: { select: { nome: true, nomeComercial: true } },
  mensagens: { where: { direcao: 'SAIDA' as const }, orderBy: { criadoEm: 'desc' as const }, take: 1, select: { status: true } },
  _count: { select: { mensagens: { where: { direcao: 'ENTRADA' as const } } } },
} satisfies Prisma.LeadInclude;

type LeadComResumo = LeadDb & { empreendimento: { nome: string; nomeComercial: string | null } | null; mensagens: { status: string }[]; _count: { mensagens: number } };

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
    respostas: l._count.mensagens,
    observacoes: l.observacoes,
    proximoRetornoEm: l.proximoRetornoEm?.toISOString() ?? null,
    cadastroManual: l.cadastroManual,
  };
}

export async function detalheLead(id: string) {
  const db = getPrisma();
  const l = await db.lead.findUnique({ where: { id }, include: INCLUIR_RESUMO });
  if (!l) return null;
  const [msg, interacoes, conversa] = await Promise.all([
    db.mensagemWhatsapp.findFirst({ where: { leadId: id, corretorId: l.corretorId, direcao: 'SAIDA' }, orderBy: { criadoEm: 'desc' }, include: { modelo: true } }),
    db.interacaoLead.findMany({ where: { leadId: id, corretorId: l.corretorId }, orderBy: { ocorridoEm: 'desc' }, take: 100 }),
    db.mensagemWhatsapp.findMany({
      where: { leadId: id, corretorId: l.corretorId, OR: [{ direcao: 'ENTRADA' }, { status: { in: ['ENVIADA', 'ENTREGUE', 'LIDA'] } }] },
      orderBy: { criadoEm: 'desc' },
      take: 100,
    }),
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
    conversa: conversa.reverse().map((m) => ({ id: m.id, direcao: m.direcao, texto: m.conteudo, status: statusApi(m.status), em: (m.recebidaEm ?? m.enviadaEm ?? m.criadoEm).toISOString() })),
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

/** O portal mostra que já foi aceito: subfase "Lead sem contato (Lead aceito)", "…tentativa de contato" ou fase mais avançada. */
export function leadAceito(fase: string | null | undefined, subfase: string | null | undefined): boolean {
  if (fase && !/^\s*lead\s*$/i.test(fase)) return true;
  return /lead aceito|tentativa de contato/i.test(subfase ?? '');
}

/** Alguém já está cuidando do cliente no portal: o robô não manda o primeiro contato. */
const emAtendimentoNoPortal = (fase: string | null | undefined, subfase: string | null | undefined) =>
  (!!fase && !/^\s*lead\s*$/i.test(fase)) || /tentativa de contato/i.test(subfase ?? '');

/**
 * Armazena e dá sequência a um lead captado. `novo` = criado agora e posterior à linha de base do
 * monitoramento (só esses recebem mensagem/notificação).
 * `sequencia` (robô): a ficha e a mensagem vão para a fila de extração; sem ela, a mensagem é preparada aqui.
 */
export async function processarLeadCapturado(corretorId: string, c: LeadCapturado, linhaDeBase: Date, o: { sequencia?: { link: string | null; capturar: boolean } } = {}) {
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

  // Sem data legível não há como garantir que é novo: trata como antigo (nunca dispara mensagem na dúvida).
  // Lead que o próprio robô acabou de aceitar é sempre novo, mesmo que a oportunidade tenha sido criada antes.
  const limite = new Date(Math.max(linhaDeBase.getTime(), Date.now() - VALIDADE_PRIMEIRO_CONTATO_MS));
  const oportunidadeNova = !!c.criadoNoPortalEm && c.criadoNoPortalEm >= limite;
  const recente = (!!c.aceitoEm && c.aceitoEm >= limite) || (oportunidadeNova && !emAtendimentoNoPortal(c.fase, c.subfase));
  // Lead novo que a corretora aceitou e já está atendendo: a mensagem fica pronta para ela, sem envio automático.
  const soPreparar = !recente && oportunidadeNova && leadAceito(c.fase, c.subfase);

  const dados = {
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
    status: existia ? undefined : ('ACEITO' as const),
  };
  const lead = existia
    ? await salvarLead(db, corretorId, dados)
    : await db.$transaction(async (tx) => {
        const l = await salvarLead(tx, corretorId, dados);
        if (c.criadoNoPortalEm) await tx.lead.update({ where: { id: l.id }, data: { detectadoEm: c.criadoNoPortalEm } });
        // Só lead novo segue adiante: ficha de lead antigo nunca é aberta.
        if (o.sequencia && recente)
          await enfileirar(tx, { corretorId, fila: filaExtracao(corretorId), tipo: 'novo_lead', prioridade: 10, payload: { leadId: l.id, recente, ...o.sequencia }, chaveIdempotencia: `novo-lead:${l.id}` });
        return l;
      });
  await marcarExecucao(corretorId, 'armazenamento', true);
  if (existia) return { ok: true as const, novo: false, leadId: lead.id };

  await registrarInteracao(db, {
    leadId: lead.id,
    corretorId,
    tipo: 'SISTEMA',
    descricao: soPreparar
      ? 'Lead novo aceito e já em atendimento no Portal GO: mensagem preparada para envio manual, sem envio automático'
      : !recente
      ? 'Cliente importado do Portal GO (antigo ou já em atendimento — sem mensagem automática)'
      : c.aceitoEm
        ? 'Lead aceito pelo robô no Portal GO'
        : leadAceito(c.fase, c.subfase)
          ? 'Lead aceito manualmente no Portal GO: o robô completou as etapas seguintes'
          : 'Cliente captado no Portal GO pelo monitoramento',
    autor: 'Robô',
  });
  if (o.sequencia) acordarFila(filaExtracao(corretorId));
  if (!recente) {
    if (soPreparar) await prepararEEnviar(corretorId, lead.id, { soPreparar: true }).catch(() => undefined);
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

  if (!o.sequencia) await prepararEEnviar(corretorId, lead.id);
  return { ok: true as const, novo: true, leadId: lead.id };
}

/**
 * Depois do aceite e da leitura da ficha: agenda a mudança de fase no GO CRM (Lead → "Lead em tentativa de
 * contato"), antes do WhatsApp. Uma vez por lead (chave de idempotência), só com o registro ligado.
 */
export async function agendarFaseNoPortal(corretorId: string, leadId: string) {
  const db = getPrisma();
  const lead = await db.lead.findFirst({ where: { id: leadId, corretorId }, select: { portalOportunidadeId: true } });
  if (!lead?.portalOportunidadeId || !(await automacaoHabilitada(corretorId, 'registro_portal'))) return false;
  await enfileirar(db, { corretorId, fila: filaRegistro(corretorId), tipo: 'fase', payload: { leadId, em: Date.now() }, maxTentativas: 4, chaveIdempotencia: `registro-fase:${leadId}` });
  acordarFila(filaRegistro(corretorId));
  return true;
}

/** Todas as travas do envio automático liberadas agora? */
const envioLigado = async (corretorId: string) => AMBIENTE.whatsappEnvioReal && (await automacaoHabilitada(corretorId, 'envio_whatsapp'));

/** Gera a mensagem (se a automação estiver ligada) e a coloca na fila de envio somente com todas as travas liberadas. */
/** `soPreparar`: a mensagem fica pronta na ficha e nunca entra na fila de envio automático. */
export async function prepararEEnviar(corretorId: string, leadId: string, o: { soPreparar?: boolean } = {}) {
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
    const enviar = !o.soPreparar && (await envioLigado(corretorId)) && g.modelo.statusAprovacao === 'APROVADO' && !!g.modelo.nomeTemplateMeta;
    const chave = `boas-vindas:${leadId}`;
    const nova = await db.$transaction(async (tx) => {
      const { count } = await tx.mensagemWhatsapp.createMany({
        data: [{ corretorId, leadId, modeloId: g.modelo.id, direcao: 'SAIDA', telefone: lead.telefone!, conteudo: g.texto, status: 'PENDENTE', chaveIdempotencia: chave, midias: g.midias.map((m) => ({ ...m })) }],
        skipDuplicates: true,
      });
      if (!count) return false; // já preparada antes (idempotência)
      if (enviar) {
        const m = await tx.mensagemWhatsapp.findUniqueOrThrow({ where: { corretorId_chaveIdempotencia: { corretorId, chaveIdempotencia: chave } }, select: { id: true } });
        await enfileirar(tx, { corretorId, fila: FILA_WHATSAPP, tipo: 'primeiro_contato', payload: { mensagemId: m.id }, chaveIdempotencia: `primeiro-contato:${leadId}` });
      }
      return true;
    });
    if (!nova) return;
    await registrarInteracao(db, { leadId, corretorId, tipo: 'MENSAGEM', descricao: `Mensagem de boas-vindas preparada (${g.modelo.nome}${g.midias.length ? `, ${g.midias.length} imagem(ns) selecionada(s)` : ''})${o.soPreparar ? ' para envio manual pela corretora' : ''}`, autor: 'Robô' });
    if (g.pendencias.length && lead.empreendimentoId) {
      // Nunca completa com material de outro empreendimento: usa só o que está confirmado e registra a falta.
      const emp = await db.empreendimento.findUnique({ where: { id: lead.empreendimentoId }, select: { nome: true } });
      await registrarInteracao(db, { leadId, corretorId, tipo: 'SISTEMA', descricao: `Materiais pendentes de ${emp?.nome ?? 'empreendimento'}: ${g.pendencias.join(', ')}. A mensagem usou apenas as informações confirmadas.`, autor: 'Robô' });
      await notificar({ corretorId, tipo: 'SISTEMA', titulo: 'Materiais do empreendimento pendentes', mensagem: `${emp?.nome ?? 'Empreendimento'}: falta ${g.pendencias.join(', ')}. Os clientes recebem a mensagem sem esses itens até o cadastro ser completado.`, severidade: 'AVISO', chave: `materiais-pendentes:${lead.empreendimentoId}:${g.pendencias.join(',')}` });
    }
    await marcarExecucao(corretorId, 'geracao_mensagens', true);
    publicar({ tipo: 'lead', corretorId });
    if (enviar) acordarFila(FILA_WHATSAPP);
  } catch (e) {
    await marcarExecucao(corretorId, 'geracao_mensagens', false, safeError(e));
    throw e; // na fila, tenta de novo
  }
}

/**
 * Fila do WhatsApp: envia o primeiro contato (uma vez por lead). Erros temporários da Meta são tentados de
 * novo; sem resposta da Meta o resultado é incerto e a mensagem NÃO é reenviada (evita mandar duas vezes).
 */
export async function enviarPrimeiroContato(t: TarefaReservada): Promise<Record<string, unknown>> {
  const db = getPrisma();
  const m = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: (t.payload as { mensagemId: string }).mensagemId }, include: { lead: true } });
  const { corretorId, lead } = m;
  if (!lead) return { ignorada: 'mensagem sem lead' };
  const quem = lead.nome ?? 'cliente';
  const historico = (descricao: string) => registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao, autor: 'Robô' });
  const cancelar = async (motivo: string) => {
    await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { status: 'CANCELADA', erroMensagem: motivo } });
    await historico(`Mensagem automática não enviada: ${motivo}`);
    publicar({ tipo: 'lead', corretorId });
    return { cancelada: motivo };
  };
  const falhou = async (erro: string) => {
    await marcarExecucao(corretorId, 'envio_whatsapp', false, erro);
    await historico(`Falha no envio pelo WhatsApp: ${erro}`);
    await registrarAtividade({ corretorId, tipo: 'MENSAGEM_FALHOU', titulo: 'Falha no envio da mensagem', descricao: `${quem}: ${erro}`, gravidade: 'ERRO', origem: 'ROBO', leadId: lead.id, evento: 'lead' });
    await notificar({ corretorId, tipo: 'ERRO', titulo: 'Mensagem não enviada', mensagem: `Entre em contato com ${quem}: o WhatsApp automático falhou.`, severidade: 'ERRO', chave: `envio-falhou:${m.id}`, referencia: { tipo: 'lead', id: lead.id } });
    await notificarTelegram(corretorId, 'ERRO', `⚠️ Falha ao enviar WhatsApp para ${quem}: ${erro}`);
    return { falhou: erro };
  };

  if (m.status === 'ENFILEIRADA') {
    // O servidor caiu entre pedir o envio e ouvir a resposta: pode ter chegado ao cliente.
    const erro = 'O servidor reiniciou durante o envio e não há confirmação da Meta. Confira a conversa antes de reenviar.';
    await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { status: 'FALHOU', erroCodigo: 'INCERTO', erroMensagem: erro } });
    return falhou(erro);
  }
  if (m.status !== 'PENDENTE') return { ignorada: `mensagem já está ${m.status}` };
  if (Date.now() - m.criadoEm.getTime() > VALIDADE_PRIMEIRO_CONTATO_MS) return cancelar('passaram mais de 24 h desde o preparo.');
  if (!(await envioLigado(corretorId))) throw new AdiarTarefa('Envio automático desligado no momento.', 5 * 60_000);
  if (await pediuParaParar(corretorId, m.telefone)) return cancelar('o cliente pediu para não receber mensagens.');
  const repetida = await db.mensagemWhatsapp.findFirst({
    where: { corretorId, telefone: m.telefone, id: { not: m.id }, direcao: 'SAIDA', status: { in: ['ENVIADA', 'ENTREGUE', 'LIDA'] }, enviadaEm: { gte: new Date(Date.now() - 30 * 86_400_000) }, lead: { empreendimentoId: lead.empreendimentoId } },
    select: { id: true },
  });
  if (repetida) return cancelar('este telefone já recebeu o primeiro contato sobre o mesmo empreendimento.');
  const cfg = await db.configuracaoCorretor.findUnique({ where: { corretorId }, select: { limiteDiarioMensagens: true } });
  const hoje = await db.mensagemWhatsapp.count({ where: { corretorId, direcao: 'SAIDA', enviadaEm: { gte: new Date(Date.now() - 86_400_000) } } });
  if (cfg && hoje >= cfg.limiteDiarioMensagens) throw new AdiarTarefa('Limite diário de mensagens atingido.', 30 * 60_000);

  const r = await enviarMensagemGravada(m.id);
  if (!r.ok) {
    if (r.temporario && t.tentativas < t.max_tentativas) {
      await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { status: 'PENDENTE' } });
      await marcarExecucao(corretorId, 'envio_whatsapp', false, r.erro);
      throw new Error(r.erro ?? 'Falha temporária da Meta.');
    }
    // Falha antes de chamar a Meta (ex.: template sem imagem): nada saiu, mas a mensagem não pode ficar "preparada" para sempre.
    await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'PENDENTE' }, data: { status: 'FALHOU', erroCodigo: r.erroCodigo ?? null, erroMensagem: r.erro?.slice(0, 1000) ?? null } });
    return falhou(r.erro ?? 'erro desconhecido');
  }
  // Etapa mais avançada definida pela corretora nunca é rebaixada.
  await db.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: lead.id }, data: { primeiroContatoEm: lead.primeiroContatoEm ?? new Date() } });
    await tx.lead.updateMany({ where: { id: lead.id, etapa: 'NOVO' }, data: { etapa: 'AGUARDANDO_CONTATO' } });
    if (lead.portalOportunidadeId && (await automacaoHabilitada(corretorId, 'registro_portal')))
      await enfileirar(tx, { corretorId, fila: filaRegistro(corretorId), tipo: 'primeiro_contato', payload: { leadId: lead.id, em: Date.now() }, maxTentativas: 4, chaveIdempotencia: `registro:${lead.id}` });
  });
  acordarFila(filaRegistro(corretorId));
  await marcarExecucao(corretorId, 'envio_whatsapp', true);
  await historico('Mensagem enviada pelo WhatsApp (aceita pela Meta)');
  const extras = (Array.isArray(m.midias) ? m.midias.length : 0) - 1;
  if (extras > 0) await historico(`${extras} imagem(ns) selecionada(s) além da primeira não foram enviadas: o template da Meta leva uma imagem no cabeçalho. Envie as demais pela conversa quando o cliente responder.`);
  await registrarAtividade({ corretorId, tipo: 'MENSAGEM_ENVIADA', titulo: 'Mensagem enviada', descricao: lead.nome, gravidade: 'SUCESSO', origem: 'ROBO', leadId: lead.id, evento: 'lead' });
  await notificarTelegram(corretorId, 'MENSAGEM_ENVIADA', `✅ Boas-vindas enviada para ${quem}`);
  return { provedorMensagemId: r.provedorMensagemId };
}
