/**
 * Clientes (leads): formato da API e fluxo de captura.
 *
 * Fluxo de um lead captado do portal (processarLeadCapturado):
 *   armazenamento (upsert por MDVOP, sem duplicar) → identificação do empreendimento (só correspondência
 *   EXATA/CONFIRMADA) → [fila registro: subfase "Lead em tentativa de contato" no GO CRM, se ligado] →
 *   [fila extração: ficha] → mensagem preparada (dados aprovados) →
 *   [fila whatsapp: envio automático, só em modo produção | fila whatsapp-assistido: a corretora envia do celular] →
 *   [fila registro: anotação da tentativa de contato, se ligado].
 * Cada etapa grava a próxima na fila junto com o próprio resultado: reiniciar o servidor não perde nem repete.
 * Proteção: só é "novo" quem o robô aceitou ou quem chegou depois do início do monitoramento, há menos de
 * 24 h e ainda sem atendimento no portal. Os demais são importados SEM mensagem/notificação.
 */
import type { Lead as LeadDb, Prisma } from '../generated/prisma/client';
import { getPrisma } from '../db/client';
import { normalizarMdvop, variantesTelefone } from '../db/normalize';
import { enfileirar, salvarLead, type TarefaReservada } from '../db/repositorio';
import { AdiarTarefa, acordarFila, FILA_ASSISTIDO, FILA_WHATSAPP, filaExtracao, filaRegistro } from '../automacao/filas';
import { resolverEmpreendimento } from '../empreendimentos/correspondencia';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { conexoesWhatsapp } from '../whatsapp/baileys/conexao';
import { NOME_PROVEDOR, provedorEscolhido, semTemplate } from '../whatsapp/provedores';
import { lerConexao } from '../whatsapp/estado';
import { producaoDesde } from '../whatsapp/trava';
import { automacaoHabilitada, marcarExecucao, notificar, registrarAtividade, registrarInteracao } from './atividades';
import { avisarFalha, cancelarMensagem, concluirPrimeiroContato, passarParaCorretora, textoParaEnvioManual } from './contato';
import { descarteApi, reabrirLead, ULTIMO_DESCARTE } from './descartes';
import { dadosDaMensagem, gerarMensagem, textoCompleto, textosDeAgora } from './mensagens';
import { imagensDaPrevia, imagensEnviadas } from './preparadas';
import { situacaoCorretor } from './situacao';
import { notificarTelegram } from './telegram';
import { contaSuspensa, contatoRepetido, enviarMensagemGravada, linksDasMidias, pediuParaParar, registrarBloqueio, usoDoDia } from './whatsapp';

export { marcarExecucao, registrarInteracao };

/** Depois disso o primeiro contato automático não faz mais sentido. */
export const VALIDADE_PRIMEIRO_CONTATO_MS = 24 * 3600_000;
/** Mensagem que ficou esperando mais que isso só sai dentro do plantão. Antes disso ela é a continuação do aceite. */
export const TOLERANCIA_PLANTAO_MS = 15 * 60_000;
/** Início do motivo das tarefas que esperam o WhatsApp voltar (servicos/conexao-whatsapp.ts as libera na volta). */
export const ESPERA_CONEXAO = 'WhatsApp desconectado';

export type StatusMensagemApi = 'SEM_MENSAGEM' | 'PREPARADA' | 'ENFILEIRADA' | 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU' | 'CANCELADA';

export const statusApi = (s: string | null | undefined): StatusMensagemApi =>
  !s ? 'SEM_MENSAGEM' : s === 'PENDENTE' ? 'PREPARADA' : s === 'RECEBIDA' ? 'ENTREGUE' : (s as StatusMensagemApi);

export const INCLUIR_RESUMO = {
  empreendimento: { select: { nome: true, nomeComercial: true } },
  mensagens: { where: { direcao: 'SAIDA' as const }, orderBy: { criadoEm: 'desc' as const }, take: 1, select: { status: true } },
  _count: { select: { mensagens: { where: { direcao: 'ENTRADA' as const } } } },
  historicoFases: ULTIMO_DESCARTE,
} satisfies Prisma.LeadInclude;

type LeadComResumo = LeadDb & { empreendimento: { nome: string; nomeComercial: string | null } | null; mensagens: { status: string }[]; _count: { mensagens: number }; historicoFases: { subfase: string | null; entradaEm: Date }[] };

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
    /** Descartado no Portal GO: o motivo que está lá e quando. null = lead ativo. */
    descarte: descarteApi(l),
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
  const [msg, emp, interacoes, conversa] = await Promise.all([
    db.mensagemWhatsapp.findFirst({ where: { leadId: id, corretorId: l.corretorId, direcao: 'SAIDA' }, orderBy: { criadoEm: 'desc' }, include: { modelo: true } }),
    l.empreendimentoId ? db.empreendimento.findUnique({ where: { id: l.empreendimentoId }, select: { slug: true, linkSite: true } }) : null,
    db.interacaoLead.findMany({ where: { leadId: id, corretorId: l.corretorId }, orderBy: { ocorridoEm: 'desc' }, take: 100 }),
    db.mensagemWhatsapp.findMany({
      where: { leadId: id, corretorId: l.corretorId, OR: [{ direcao: 'ENTRADA' }, { status: { in: ['ENVIADA', 'ENTREGUE', 'LIDA'] } }] },
      orderBy: { criadoEm: 'desc' },
      take: 100,
      include: { historico: { where: { status: 'ENVIADA' }, select: { detalhe: true } } },
    }),
  ]);
  const previa = msg && !msg.enviadaEm ? await imagensDaPrevia(msg, l.empreendimentoId) : null;
  const etapas = msg && previa ? await textosDeAgora(db, msg) : { texto: msg?.conteudo ?? '', segunda: msg?.segundaTexto ?? null };
  // Na API da Meta e no envio assistido o link vai na mesma mensagem.
  const separadas = !previa || semTemplate(await provedorEscolhido(l.corretorId));
  const completo = textoCompleto(etapas.texto, etapas.segunda);
  return {
    ...paraApi(l),
    campanha: l.campanha,
    mensagem: msg
      ? {
          texto: separadas ? etapas.texto : completo,
          /** Segunda mensagem, logo depois da primeira. null = é uma mensagem só. */
          segunda: separadas && etapas.segunda ? { texto: etapas.segunda, status: statusApi(msg.segundaStatus), enviadaEm: msg.segundaEnviadaEm?.toISOString() ?? null, erro: msg.segundaErro } : null,
          /** Prontas para enviar: as que o cliente recebe junto do texto. Já enviada: ver `conversa`. */
          imagens: previa?.imagens ?? [],
          avisoImagens: previa?.aviso ?? null,
          /** Para copiar ou abrir no WhatsApp: com o link que mostra a imagem na conversa, quando configurado. */
          textoEnvio: textoParaEnvioManual(completo, emp, linksDasMidias(msg.midias).length > 0),
          provedor: msg.provedor,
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
    // Em ordem de chegada ao sistema: a hora que o WhatsApp informa só tem precisão de segundos.
    conversa: conversa
      .flatMap((m) => [
        { ordem: m.criadoEm, id: m.id, direcao: m.direcao, texto: m.conteudo, imagens: m.direcao === 'SAIDA' ? imagensEnviadas(m) : [], status: statusApi(m.status), em: (m.recebidaEm ?? m.enviadaEm ?? m.criadoEm).toISOString() },
        ...(m.segundaTexto && m.segundaEnviadaEm ? [{ ordem: m.segundaEnviadaEm, id: `${m.id}:2`, direcao: m.direcao, texto: m.segundaTexto, imagens: [], status: statusApi(m.segundaStatus), em: m.segundaEnviadaEm.toISOString() }] : []),
      ])
      .sort((a, b) => a.ordem.getTime() - b.ordem.getTime())
      .map(({ ordem: _, ...m }) => m),
    historico: interacoes.map((i) => ({ id: i.id, tipo: i.tipo, descricao: i.descricao, autor: i.autor, ocorridoEm: i.ocorridoEm.toISOString() })),
  };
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

  const existia = await db.lead.findUnique({ where: { corretorId_mdvop: { corretorId, mdvop } }, select: { id: true, empreendimentoId: true, status: true } });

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
  const registrarFase = (!!c.aceitoEm || leadAceito(c.fase, c.subfase)) && (await automacaoHabilitada(corretorId, 'registro_portal'));
  const lead = existia
    ? await salvarLead(db, corretorId, dados)
    : await db.$transaction(async (tx) => {
        const l = await salvarLead(tx, corretorId, dados);
        if (c.criadoNoPortalEm) await tx.lead.update({ where: { id: l.id }, data: { detectadoEm: c.criadoNoPortalEm } });
        // Só lead novo segue adiante: ficha de lead antigo nunca é aberta.
        if (o.sequencia && recente) {
          // Aceite confirmado: a subfase muda no GO CRM antes de a ficha ser aberta (a extração espera por ela).
          if (registrarFase && l.portalOportunidadeId) await enfileirar(tx, tarefaFase(corretorId, l.id));
          await enfileirar(tx, { corretorId, fila: filaExtracao(corretorId), tipo: 'novo_lead', prioridade: 10, payload: { leadId: l.id, recente, ...o.sequencia }, chaveIdempotencia: `novo-lead:${l.id}` });
        }
        return l;
      });
  await marcarExecucao(corretorId, 'armazenamento', true);
  if (existia) {
    // Está na lista de oportunidades abertas: se constava como descartado, o descarte foi desfeito.
    if (existia.status === 'DESCARTADO') {
      await reabrirLead(corretorId, lead.id);
      publicar({ tipo: 'lead', corretorId });
    }
    return { ok: true as const, novo: false, leadId: lead.id };
  }

  // Com o WhatsApp da corretora em modo produção, todo lead aceito recebe a mensagem, também o que ela aceitou à mão.
  const automatico = soPreparar && semTemplate(await provedorEscolhido(corretorId)) && (await envioLigado(corretorId));
  await registrarInteracao(db, {
    leadId: lead.id,
    corretorId,
    tipo: 'SISTEMA',
    descricao: soPreparar
      ? `Lead novo aceito e já em atendimento no Portal GO: ${automatico ? 'a mensagem sai automaticamente' : 'mensagem preparada para envio manual, sem envio automático'}`
      : !recente
      ? 'Cliente importado do Portal GO (antigo ou já em atendimento — sem mensagem automática)'
      : c.aceitoEm
        ? 'Lead aceito pelo robô no Portal GO'
        : leadAceito(c.fase, c.subfase)
          ? 'Lead aceito manualmente no Portal GO: o robô completou as etapas seguintes'
          : 'Cliente captado no Portal GO pelo monitoramento',
    autor: 'Robô',
  });
  if (o.sequencia) {
    acordarFila(filaRegistro(corretorId));
    acordarFila(filaExtracao(corretorId));
  }
  if (!recente) {
    if (soPreparar) await prepararEEnviar(corretorId, lead.id, { soPreparar: !automatico }).catch(() => undefined);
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

const tarefaFase = (corretorId: string, leadId: string) => ({ corretorId, fila: filaRegistro(corretorId), tipo: 'fase', prioridade: 10, payload: { leadId, em: Date.now() }, maxTentativas: 4, chaveIdempotencia: `registro-fase:${leadId}` });

/** Quanto a leitura da ficha espera pela mudança de subfase. Passado o prazo, segue: um problema ali não atrasa o contato. */
const ESPERA_FASE_MS = 75_000;

export async function faseEmAndamento(corretorId: string, leadId: string): Promise<boolean> {
  const t = await getPrisma().tarefaFila.findFirst({ where: { corretorId, chaveIdempotencia: `${corretorId}:registro-fase:${leadId}`, status: { in: ['PENDENTE', 'EM_PROCESSAMENTO'] } }, select: { criadoEm: true, tentativas: true, status: true } });
  // Já falhou uma vez: a próxima tentativa demora, então a ficha não espera por ela.
  return !!t && Date.now() - t.criadoEm.getTime() < ESPERA_FASE_MS && !(t.status === 'PENDENTE' && t.tentativas > 0);
}

/**
 * Mudança de subfase no GO CRM (Lead → "Lead em tentativa de contato"), antes do WhatsApp. Já vem agendada desde o
 * aceite; aqui cobre o lead cujo aceite só foi confirmado pela ficha. Uma vez por lead (chave de idempotência).
 */
export async function agendarFaseNoPortal(corretorId: string, leadId: string) {
  const db = getPrisma();
  const lead = await db.lead.findFirst({ where: { id: leadId, corretorId }, select: { portalOportunidadeId: true } });
  if (!lead?.portalOportunidadeId || !(await automacaoHabilitada(corretorId, 'registro_portal'))) return false;
  await enfileirar(db, tarefaFase(corretorId, leadId));
  acordarFila(filaRegistro(corretorId));
  return true;
}

/** Todas as travas do envio automático liberadas agora? Em modo de teste a mensagem fica só preparada, na ficha. */
export const envioLigado = async (corretorId: string) => (AMBIENTE.whatsappEnvioReal || AMBIENTE.whatsappSimulador) && (await automacaoHabilitada(corretorId, 'envio_whatsapp')) && !!(await producaoDesde(corretorId));

/**
 * Gera a mensagem (se a automação estiver ligada) e a coloca na fila: a do envio automático, só com todas as travas
 * liberadas, ou a do envio assistido, que apenas avisa a corretora.
 * `soPreparar`: a mensagem fica pronta na ficha e não entra em fila nenhuma.
 */
export async function prepararEEnviar(corretorId: string, leadId: string, o: { soPreparar?: boolean } = {}) {
  const db = getPrisma();
  if (!(await automacaoHabilitada(corretorId, 'geracao_mensagens'))) return;
  const lead = await db.lead.findUniqueOrThrow({ where: { id: leadId } });
  if (lead.status === 'DESCARTADO') return;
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
    const provedor = await provedorEscolhido(corretorId);
    const assistido = !o.soPreparar && provedor === 'assistido';
    const enviar = !o.soPreparar && !assistido && (await envioLigado(corretorId)) && (semTemplate(provedor) || (g.modelo.statusAprovacao === 'APROVADO' && !!g.modelo.nomeTemplateMeta));
    const chave = `boas-vindas:${leadId}`;
    const nova = await db.$transaction(async (tx) => {
      const { count } = await tx.mensagemWhatsapp.createMany({
        data: [{ ...dadosDaMensagem(g), corretorId, leadId, direcao: 'SAIDA', telefone: lead.telefone!, status: 'PENDENTE', chaveIdempotencia: chave, ...(assistido ? { provedor: 'assistido' } : {}) }],
        skipDuplicates: true,
      });
      if (!count) return false; // já preparada antes (idempotência)
      if (enviar || assistido) {
        const m = await tx.mensagemWhatsapp.findUniqueOrThrow({ where: { corretorId_chaveIdempotencia: { corretorId, chaveIdempotencia: chave } }, select: { id: true } });
        await enfileirar(tx, assistido
          ? { corretorId, fila: FILA_ASSISTIDO, tipo: 'avisar_corretora', payload: { mensagemId: m.id }, chaveIdempotencia: `assistido:${leadId}` }
          : { corretorId, fila: FILA_WHATSAPP, tipo: 'primeiro_contato', payload: { mensagemId: m.id }, chaveIdempotencia: `primeiro-contato:${leadId}` });
      }
      return true;
    });
    if (!nova) return;
    await registrarInteracao(db, { leadId, corretorId, tipo: 'MENSAGEM', descricao: `Mensagem de boas-vindas preparada (${g.modelo.nome}${g.midias.length ? `, ${g.midias.length} imagem(ns) selecionada(s)` : ''})${o.soPreparar || assistido ? ' para envio manual pela corretora' : ''}`, autor: 'Robô' });
    if (g.pendencias.length && lead.empreendimentoId) {
      // Nunca completa com material de outro empreendimento: usa só o que está confirmado e registra a falta.
      const emp = await db.empreendimento.findUnique({ where: { id: lead.empreendimentoId }, select: { nome: true } });
      await registrarInteracao(db, { leadId, corretorId, tipo: 'SISTEMA', descricao: `Materiais pendentes de ${emp?.nome ?? 'empreendimento'}: ${g.pendencias.join(', ')}. A mensagem usou apenas as informações confirmadas.`, autor: 'Robô' });
      await notificar({ corretorId, tipo: 'SISTEMA', titulo: 'Materiais do empreendimento pendentes', mensagem: `${emp?.nome ?? 'Empreendimento'}: falta ${g.pendencias.join(', ')}. Os clientes recebem a mensagem sem esses itens até o cadastro ser completado.`, severidade: 'AVISO', chave: `materiais-pendentes:${lead.empreendimentoId}:${g.pendencias.join(',')}` });
    }
    await marcarExecucao(corretorId, 'geracao_mensagens', true);
    publicar({ tipo: 'lead', corretorId });
    if (enviar || assistido) acordarFila(assistido ? FILA_ASSISTIDO : FILA_WHATSAPP);
  } catch (e) {
    await marcarExecucao(corretorId, 'geracao_mensagens', false, safeError(e));
    throw e; // na fila, tenta de novo
  }
}

/**
 * WhatsApp da corretora em modo produção: todo lead aceito e não descartado recebe a mensagem. Coloca na fila as que
 * ficaram prontas sem tarefa de envio, por exemplo quando o aceite foi feito por outro servidor. Uma vez por lead, e só
 * as preparadas depois de ligar o modo produção: lead antigo nunca é disparado.
 */
export async function enfileirarProntas(corretorId: string): Promise<number> {
  const desde = await producaoDesde(corretorId);
  if (!desde || !semTemplate(await provedorEscolhido(corretorId)) || !(await envioLigado(corretorId))) return 0;
  const db = getPrisma();
  const prontas = await db.mensagemWhatsapp.findMany({
    where: { corretorId, direcao: 'SAIDA', status: 'PENDENTE', provedor: { not: 'assistido' }, criadoEm: { gte: desde }, chaveIdempotencia: { startsWith: 'boas-vindas:' }, lead: { status: { not: 'DESCARTADO' } } },
    select: { id: true, leadId: true, lead: { select: { aceitoEm: true, fase: true, subfase: true } } },
    orderBy: { criadoEm: 'asc' },
  });
  let novas = 0;
  for (const m of prontas) {
    if (!m.lead || !(m.lead.aceitoEm || leadAceito(m.lead.fase, m.lead.subfase))) continue;
    if ((await enfileirar(db, { corretorId, fila: FILA_WHATSAPP, tipo: 'primeiro_contato', payload: { mensagemId: m.id }, chaveIdempotencia: `primeiro-contato:${m.leadId}` })).criada) novas++;
  }
  if (novas) acordarFila(FILA_WHATSAPP);
  return novas;
}

/** A mensagem fica pronta na ficha, para a corretora usar se quiser, e nunca mais sai sozinha. */
async function manterPreparada(corretorId: string, leadId: string, motivo: string) {
  await registrarInteracao(getPrisma(), { leadId, corretorId, tipo: 'MENSAGEM', descricao: `Mensagem não enviada automaticamente (${motivo.replace(/\.$/, '')}). Ela continua pronta na ficha.`, autor: 'Robô' });
  publicar({ tipo: 'lead', corretorId });
  return { ignorada: motivo };
}

async function avisarLimite(corretorId: string, uso: { limite: number; dia: string }) {
  const mensagem = `O limite de ${uso.limite} primeiros contatos automáticos de hoje foi atingido. Os próximos aguardam na fila até o limite ser renovado ou aumentado.`;
  if (await notificar({ corretorId, tipo: 'SISTEMA', titulo: 'Limite diário de mensagens atingido', mensagem, severidade: 'AVISO', chave: `limite-diario:${corretorId}:${uso.dia}` })) await notificarTelegram(corretorId, 'ERRO', `⚠️ ${mensagem}`);
}

/** Sem conexão neste servidor a mensagem espera na fila, sem gastar tentativa. */
export async function exigirConexao(corretorId: string) {
  if (conexoesWhatsapp.conectado(corretorId)) return;
  // Conectado em outro servidor: devolve logo, para ele pegar.
  if ((await lerConexao(corretorId))?.estado === 'CONECTADO') throw new AdiarTarefa('O WhatsApp está conectado em outro servidor, que faz o envio.', 3_000);
  throw new AdiarTarefa(`${ESPERA_CONEXAO}: a mensagem continua na fila.`, 60_000);
}

/**
 * Fila do WhatsApp: envia o primeiro contato (uma vez por lead). A segunda mensagem segue em segunda-mensagem.ts.
 *   • Modo de teste, ou mensagem preparada antes de ligar o modo produção: não sai; continua pronta na ficha.
 *   • WhatsApp da corretora desconectado, limite do dia ou fora do plantão: espera na fila, sem gastar tentativa.
 *   • Recusa passageira: tenta de novo.
 *   • Sem resposta: resultado incerto, NÃO reenvia (evita mandar duas vezes); o aviso de entrega resolve depois.
 *   • Conta bloqueada ou modelo recusado: nada chegou ao cliente, então a corretora recebe a mensagem pronta.
 *   • Problema do próprio envio (ex.: número sem WhatsApp): falha registrada e aviso para a corretora.
 */
export async function enviarPrimeiroContato(t: TarefaReservada): Promise<Record<string, unknown>> {
  const db = getPrisma();
  const m = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: (t.payload as { mensagemId: string }).mensagemId }, include: { lead: true } });
  const { corretorId, lead } = m;
  if (!lead) return { ignorada: 'mensagem sem lead' };

  if (m.status === 'ENFILEIRADA') {
    // O servidor caiu entre pedir o envio e ouvir a resposta: pode ter chegado ao cliente.
    const erro = 'O servidor reiniciou durante o envio e não há confirmação do WhatsApp. Confira a conversa antes de reenviar.';
    const { count } = await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'ENFILEIRADA' }, data: { status: 'FALHOU', erroCodigo: 'INCERTO', erroMensagem: erro } });
    return count ? avisarFalha(m, lead, erro) : { ignorada: 'confirmada pelo aviso de entrega' };
  }
  if (m.status !== 'PENDENTE') return { ignorada: `mensagem já está ${m.status}` };
  if (m.provedor === 'assistido') return { ignorada: 'a corretora está com este envio' };
  const provedor = await provedorEscolhido(corretorId);
  const idade = Date.now() - m.criadoEm.getTime();
  // Esperou a conexão ou o limite do dia por tempo demais: a corretora decide, em vez de o cliente ficar sem contato.
  if (idade > VALIDADE_PRIMEIRO_CONTATO_MS) return semTemplate(provedor) && (await producaoDesde(corretorId)) ? passarParaCorretora(m, lead.id, 'passaram mais de 24 h desde o aceite') : cancelarMensagem(m, lead.id, 'passaram mais de 24 h desde o preparo.');
  if (lead.status === 'DESCARTADO') return cancelarMensagem(m, lead.id, 'o lead foi descartado no Portal GO.');
  if (await pediuParaParar(corretorId, m.telefone)) return cancelarMensagem(m, lead.id, 'o cliente pediu para não receber mensagens.');
  if (provedor === 'assistido') return passarParaCorretora(m, lead.id, 'envio assistido escolhido em Conexões');
  // O telefone do cadastro mudou depois do preparo: a mensagem não pode ir para o número antigo.
  if (lead.telefone && !variantesTelefone(lead.telefone).includes(m.telefone)) return passarParaCorretora(m, lead.id, 'o telefone do cliente mudou depois do preparo');
  const producao = await producaoDesde(corretorId);
  if (!producao || m.criadoEm < producao) return manterPreparada(corretorId, lead.id, producao ? 'preparada antes de ligar o modo produção' : 'modo de teste ativo');
  if (!(await envioLigado(corretorId))) throw new AdiarTarefa('Envio automático desligado no momento.', 5 * 60_000);
  // Conferido de novo, com trava, na hora de enviar: aqui só evita trabalho à toa.
  const repetido = await contatoRepetido(db, { ...m, empreendimentoId: lead.empreendimentoId });
  if (repetido) return cancelarMensagem(m, lead.id, repetido);
  const s = await situacaoCorretor(corretorId);
  if (s.motivoPausa && (!s.operacaoAtiva || s.pausadaAte || idade > TOLERANCIA_PLANTAO_MS)) throw new AdiarTarefa(`Envio em espera: ${s.motivoPausa}`, 5 * 60_000);
  const uso = await usoDoDia(corretorId);
  if (uso.usadas >= uso.limite) {
    await avisarLimite(corretorId, uso);
    throw new AdiarTarefa('Limite diário de mensagens atingido.', 30 * 60_000);
  }
  if (provedor === 'baileys') await exigirConexao(corretorId);
  const bloqueio = await contaSuspensa(corretorId);
  if (bloqueio) return passarParaCorretora(m, lead.id, `conta suspensa, código ${bloqueio.codigo}`);

  let r = await enviarMensagemGravada(m.id);
  if (r.erroCodigo === 'IMAGEM' && t.tentativas >= t.max_tentativas) {
    // A imagem continua fora do ar: melhor o texto do que nada.
    await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'SISTEMA', descricao: `${r.erro} A mensagem seguiu sem as imagens.`, autor: 'Robô' });
    r = await enviarMensagemGravada(m.id, { semImagens: true });
  }
  if (r.ok) {
    await concluirPrimeiroContato(m, lead, { como: `aceita pela ${NOME_PROVEDOR[provedor]}`, autor: 'Robô', semTemplate: semTemplate(provedor), extrasFalhas: r.extrasFalhas });
    return { provedorMensagemId: r.provedorMensagemId };
  }
  const erro = r.erro ?? 'erro desconhecido';
  if (r.erroCodigo === 'REPETIDA') return cancelarMensagem(m, lead.id, erro);
  if (r.erroCodigo === 'JA_PROCESSADA') return { ignorada: erro };
  const devolver = () => db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'FALHOU' }, data: { status: 'PENDENTE', erroCodigo: null, erroMensagem: null } });
  if (r.erroCodigo === 'BLOQUEADO') {
    // Voltaram para o modo de teste no meio do caminho: nada saiu.
    await devolver();
    return manterPreparada(corretorId, lead.id, erro);
  }
  if (r.erroCodigo === 'DESCONECTADO') {
    await devolver();
    throw new AdiarTarefa(`${ESPERA_CONEXAO}: a mensagem continua na fila.`, 60_000);
  }
  if (r.temporario && t.tentativas < t.max_tentativas) {
    await devolver();
    await marcarExecucao(corretorId, 'envio_whatsapp', false, erro);
    throw new Error(erro);
  }
  if (r.escopo) {
    await marcarExecucao(corretorId, 'envio_whatsapp', false, erro);
    if (r.escopo === 'conta') await registrarBloqueio(corretorId, r.erroCodigo ?? 'CONTA', erro);
    return passarParaCorretora(m, lead.id, `código ${r.erroCodigo}: ${erro}`);
  }
  // Falha antes de chamar o provedor (ex.: template sem imagem): nada saiu, mas a mensagem não pode ficar "preparada" para sempre.
  await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'PENDENTE' }, data: { status: 'FALHOU', erroCodigo: r.erroCodigo ?? null, erroMensagem: erro.slice(0, 1000) } });
  return avisarFalha(m, lead, erro);
}
