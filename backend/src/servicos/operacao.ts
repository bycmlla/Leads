/** Comandos do administrador: automações, conexões e modelos de mensagem. Tudo fica no histórico (quem/quando). */
import { AUTOMACOES, definicao, motivoBloqueio, type ChaveAutomacao } from '../automacao/catalogo';
import { garantirAutomacoes, gerenciador } from '../automacao/manager';
import { testarConexaoPortal } from '../automacao/portal';
import { getPrisma } from '../db/client';
import { normalizarTelefone } from '../db/normalize';
import type { ModeloWhatsapp } from '../generated/prisma/client';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { conflito, invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao, registrarAtividade } from './atividades';
import { garantirConfiguracao } from './horarios';
import { atualizarEstadoIntegracao, conexoesDoCorretor, credenciaisPortal, salvarIntegracao } from './integracoes';
import { statusApi } from './leads';
import { gerarMensagem, preencher, VARIAVEIS, VARIAVEIS_EMPREENDIMENTO, valoresBase, valoresEmpreendimento } from './mensagens';
import { painelAutomacoes } from './painel';
import { enviarTelegram, testarBot, type EventoTelegram } from './telegram';
import { enviarMensagemGravada, testarWhatsapp } from './whatsapp';

type Ator = { id: string; nome: string };
export interface Resultado {
  ok: boolean;
  mensagem: string;
  detalhes?: string[];
}

// ----------------------------------------------------------------------------- automações

export async function configurarAutomacao(corretorId: string, chave: ChaveAutomacao, habilitada: boolean, usuario: Ator) {
  const bloqueio = motivoBloqueio(chave);
  if (habilitada && bloqueio) throw conflito(bloqueio, 'AUTOMACAO_BLOQUEADA');
  await garantirAutomacoes(corretorId);
  const db = getPrisma();
  const where = { corretorId_chave: { corretorId, chave } };
  const antes = await db.automacaoCorretor.findUniqueOrThrow({ where });
  if (antes.habilitada !== habilitada) {
    await db.automacaoCorretor.update({ where, data: { habilitada, alteradoPor: usuario.nome } });
    await registrarAlteracao({
      usuario,
      corretorId,
      acao: habilitada ? 'automacao_ativada' : 'automacao_desativada',
      entidade: 'automacao',
      entidadeId: chave,
      titulo: `${definicao(chave).nome}: ${habilitada ? 'ativada' : 'desativada'}`,
      antes: { habilitada: antes.habilitada },
      depois: { habilitada },
      evento: 'automacao',
    });
  }
  if (chave === 'monitoramento_portal' && !habilitada) await gerenciador.pararAgora(corretorId, 'Monitoramento desligado pelo administrador');
  // Aceitar só funciona com o monitoramento e a corretora Online: ligar o aceite liga os dois.
  if (chave === 'aceite_automatico' && habilitada) {
    const desligadas = await db.automacaoCorretor.findMany({ where: { corretorId, chave: { in: definicao(chave).depende }, habilitada: false }, select: { chave: true } });
    for (const d of desligadas) await configurarAutomacao(corretorId, d.chave as ChaveAutomacao, true, usuario);
  }
  gerenciador.cutucar();
  return painelAutomacoes(corretorId);
}

export type ComandoOperacao = 'start' | 'stop' | 'restart' | 'pause' | 'resume';

export async function comandoOperacao(corretorId: string, comando: ComandoOperacao, usuario: Ator) {
  const db = getPrisma();
  await garantirAutomacoes(corretorId);
  const antes = await garantirConfiguracao(db, corretorId);
  const ligar = comando === 'start' || comando === 'resume' || comando === 'restart';
  await db.configuracaoCorretor.update({ where: { corretorId }, data: { operacaoAtiva: ligar, pausadoAte: null } });
  const titulo = { start: 'Operação iniciada', resume: 'Operação retomada', restart: 'Automações reiniciadas', stop: 'Todas as automações pausadas', pause: 'Todas as automações pausadas' }[comando];
  await registrarAtividade({ corretorId, tipo: ligar ? 'OPERACAO_INICIADA' : 'OPERACAO_PAUSADA', titulo, gravidade: ligar ? 'INFO' : 'AVISO', usuario, evento: 'automacao' });
  await registrarAlteracao({ usuario, corretorId, acao: `operacao_${comando}`, entidade: 'operacao', entidadeId: corretorId, titulo, antes: { operacaoAtiva: antes.operacaoAtiva }, depois: { operacaoAtiva: ligar } });
  if (!ligar) await gerenciador.pararAgora(corretorId, 'Operação pausada pelo administrador');
  else if (comando === 'restart') await gerenciador.reiniciar(corretorId);
  else gerenciador.cutucar();
  return painelAutomacoes(corretorId);
}

/** Testes sem ação comercial: nada é enviado a clientes nem gravado no portal. */
export async function testarAutomacao(corretorId: string, chave: ChaveAutomacao): Promise<Resultado> {
  const db = getPrisma();
  if (!AUTOMACOES.find((a) => a.chave === chave)?.testavel) throw invalido('Esta automação não tem teste manual.');
  switch (chave) {
    case 'monitoramento_portal':
    case 'captura_dados':
      return testarPortal(corretorId);
    case 'armazenamento': {
      const t = Date.now();
      const total = await db.lead.count({ where: { corretorId } });
      return { ok: true, mensagem: `Banco de dados respondeu em ${Date.now() - t} ms.`, detalhes: [`${total} cliente(s) armazenado(s) para este corretor.`] };
    }
    case 'identificacao_empreendimento': {
      const [emps, variacoes] = await Promise.all([
        db.empreendimento.count({ where: { ativo: true, statusRevisao: 'APROVADO' } }),
        db.aliasEmpreendimento.count({ where: { statusRevisao: 'APROVADO' } }),
      ]);
      return { ok: emps > 0, mensagem: emps ? `${emps} empreendimento(s) aprovado(s) disponíveis para reconhecimento.` : 'Nenhum empreendimento aprovado.', detalhes: [`${variacoes} variação(ões) de nome aprovadas.`] };
    }
    case 'geracao_mensagens': {
      const emp = await db.empreendimento.findFirst({ where: { ativo: true, statusRevisao: 'APROVADO' }, orderBy: { nome: 'asc' } });
      const g = await gerarMensagem(db, { corretorId, nomeCliente: 'Mariana Souza', empreendimentoId: emp?.id ?? null });
      return g
        ? { ok: true, mensagem: 'Mensagem de exemplo gerada (cliente fictício; nada foi enviado).', detalhes: [g.texto, `Modelo: ${g.modelo.nome} — ${g.motivo}`] }
        : { ok: false, mensagem: 'Nenhum modelo ativo pôde ser preenchido. Revise os modelos em Mensagens.' };
    }
    case 'envio_whatsapp':
      return testarWhatsapp(corretorId);
    case 'notificacoes_telegram':
      return testarBot(corretorId);
    default:
      throw invalido('Esta automação não tem teste manual.');
  }
}

// ----------------------------------------------------------------------------- portal

const testando = new Set<string>();

async function testarPortal(corretorId: string): Promise<Resultado> {
  const ativa = gerenciador.infoExecucao(corretorId);
  if (ativa) return { ok: ativa.estado === 'ATIVO', mensagem: ativa.detalhe, detalhes: [`Presença exibida pelo portal: ${ativa.presenca}`, 'Sessão do robô em execução neste servidor.'] };
  const cred = await credenciaisPortal(corretorId);
  if (!cred) return { ok: false, mensagem: 'Cadastre as credenciais do Portal GO antes de testar.' };
  if (testando.has(corretorId)) throw conflito('Já existe um teste em andamento para este corretor.', 'EM_ANDAMENTO');
  testando.add(corretorId);
  try {
    const r = await testarConexaoPortal(corretorId, cred);
    // O teste abre e fecha uma sessão: credenciais válidas, mas sem conexão permanente.
    await atualizarEstadoIntegracao(corretorId, 'PORTAL', r.ok ? 'DESCONECTADO' : 'ERRO', r.ok ? 'Credenciais validadas. Ligue o monitoramento para manter a conexão.' : r.mensagem);
    publicar({ tipo: 'conexao', corretorId });
    return r;
  } finally {
    testando.delete(corretorId);
  }
}

export async function comandoPortal(corretorId: string, comando: 'conectar' | 'desconectar' | 'reconectar' | 'testar', usuario: Ator): Promise<Resultado> {
  if (comando === 'testar') return testarPortal(corretorId);
  if (comando === 'desconectar') {
    await configurarAutomacao(corretorId, 'monitoramento_portal', false, usuario);
    return { ok: true, mensagem: 'Sessão do portal encerrada e monitoramento desligado.' };
  }
  if (!(await credenciaisPortal(corretorId))) return { ok: false, mensagem: 'Cadastre as credenciais do Portal GO antes de conectar.' };
  if (!AMBIENTE.automacoesNesteProcesso) return { ok: false, mensagem: 'As automações estão desativadas neste servidor (AUTOMACOES_ATIVAS=false).' };
  await configurarAutomacao(corretorId, 'monitoramento_portal', true, usuario);
  if (comando === 'reconectar') await gerenciador.reiniciar(corretorId);
  const s = await gerenciador.situacao(corretorId);
  if (s.motivoPausa) return { ok: false, mensagem: `Monitoramento ligado, mas a conexão só abre com a operação ativa. ${s.motivoPausa}` };
  return { ok: true, mensagem: 'Conexão solicitada. Acompanhe o estado em alguns instantes.' };
}

export async function salvarCredenciaisPortal(corretorId: string, d: { usuario: string; senha: string }, usuario: Ator) {
  await salvarIntegracao(corretorId, 'PORTAL', { segredos: d, estado: 'DESCONECTADO', detalhe: 'Credenciais salvas. Use "Testar" ou ligue o monitoramento.' });
  await registrarAlteracao({ usuario, corretorId, acao: 'credenciais_portal_salvas', entidade: 'integracao', entidadeId: 'PORTAL', titulo: 'Credenciais do Portal GO atualizadas', evento: 'conexao' });
  // Sessão aberta com a credencial anterior é encerrada; o gerenciador reabre com a nova.
  await gerenciador.reiniciar(corretorId);
  return conexoesDoCorretor(corretorId);
}

// ----------------------------------------------------------------------------- WhatsApp

export async function salvarWhatsapp(corretorId: string, d: { phoneNumberId: string; wabaId: string; accessToken?: string; modeloPadrao?: string }, usuario: Ator) {
  await salvarIntegracao(corretorId, 'WHATSAPP', {
    ativo: true,
    config: { phoneNumberId: d.phoneNumberId, wabaId: d.wabaId, ...(d.modeloPadrao !== undefined ? { modeloPadrao: d.modeloPadrao || null } : {}) },
    ...(d.accessToken ? { segredos: { accessToken: d.accessToken } } : {}),
    estado: 'DESCONECTADO',
    detalhe: 'Configuração salva, ainda não verificada.',
  });
  await registrarAlteracao({
    usuario,
    corretorId,
    acao: 'whatsapp_configurado',
    entidade: 'integracao',
    entidadeId: 'WHATSAPP',
    titulo: 'Configuração do WhatsApp atualizada',
    depois: { phoneNumberId: d.phoneNumberId, wabaId: d.wabaId, tokenAtualizado: !!d.accessToken },
    evento: 'conexao',
  });
  await testarWhatsapp(corretorId); // consulta de leitura à Meta: confirma número e conta
  return conexoesDoCorretor(corretorId);
}

export async function comandoWhatsapp(corretorId: string, comando: 'testar' | 'desconectar' | 'reconectar', usuario: Ator): Promise<Resultado> {
  if (comando !== 'desconectar') return testarWhatsapp(corretorId);
  await configurarAutomacao(corretorId, 'envio_whatsapp', false, usuario);
  await salvarIntegracao(corretorId, 'WHATSAPP', { ativo: false, estado: 'DESCONECTADO', detalhe: 'Desconectado pelo administrador. As credenciais continuam salvas.' });
  await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_desconectado', entidade: 'integracao', entidadeId: 'WHATSAPP', titulo: 'WhatsApp desconectado', evento: 'conexao' });
  return { ok: true, mensagem: 'WhatsApp desconectado. O envio automático foi desligado.' };
}

export async function mensagemTeste(corretorId: string, telefoneInformado: string, usuario: Ator): Promise<Resultado> {
  if (!AMBIENTE.whatsappEnvioReal) return { ok: false, mensagem: 'Envio real desligado no servidor (WHATSAPP_ENVIO_REAL=false). Nenhuma mensagem foi enviada.' };
  const telefone = normalizarTelefone(telefoneInformado);
  if (!telefone) throw invalido('Telefone inválido. Informe DDD e número.');
  const db = getPrisma();
  const modelos = await db.modeloWhatsapp.findMany({ where: { corretorId, ativo: true, statusAprovacao: 'APROVADO', nomeTemplateMeta: { not: null } } });
  const base = await valoresBase(db, { corretorId, nomeCliente: 'Cliente Teste' });
  const emp = await db.empreendimento.findFirst({ where: { ativo: true, statusRevisao: 'APROVADO' }, orderBy: { nome: 'asc' } });
  const valores = { ...base, ...((await valoresEmpreendimento(db, emp?.id)) ?? {}) };
  const escolhido = modelos.map((m) => ({ m, r: preencher(m.corpo, valores) })).find((x) => !x.r.faltando.length);
  if (!escolhido) return { ok: false, mensagem: 'Cadastre em Mensagens um modelo marcado como aprovado pela Meta, com o nome do template.' };
  const msg = await db.mensagemWhatsapp.create({ data: { corretorId, modeloId: escolhido.m.id, direcao: 'SAIDA', telefone, conteudo: escolhido.r.texto } });
  const r = await enviarMensagemGravada(msg.id);
  await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_mensagem_teste', entidade: 'mensagem', entidadeId: msg.id, titulo: r.ok ? 'Mensagem de teste aceita pela Meta' : 'Falha na mensagem de teste' });
  return r.ok ? { ok: true, mensagem: 'A Meta aceitou a mensagem de teste. A entrega aparece quando o webhook confirmar.' } : { ok: false, mensagem: r.erro ?? 'Falha no envio.' };
}

export async function mensagensWhatsapp(corretorId: string) {
  const ms = await getPrisma().mensagemWhatsapp.findMany({ where: { corretorId, direcao: 'SAIDA' }, include: { lead: { select: { nome: true } } }, orderBy: { criadoEm: 'desc' }, take: 50 });
  return ms.map((m) => ({
    id: m.id,
    telefone: m.telefone,
    clienteNome: m.lead?.nome ?? null,
    conteudo: m.conteudo,
    status: statusApi(m.status),
    criadaEm: m.criadoEm.toISOString(),
    enviadaEm: m.enviadaEm?.toISOString() ?? null,
    erro: m.erroMensagem,
  }));
}

// ----------------------------------------------------------------------------- Telegram

export async function salvarTelegram(corretorId: string, d: { botToken?: string; chatId: string; ativo: boolean; eventos: EventoTelegram[] }, usuario: Ator) {
  await salvarIntegracao(corretorId, 'TELEGRAM', {
    ativo: d.ativo,
    config: { chatId: d.chatId, eventos: d.eventos },
    ...(d.botToken ? { segredos: { botToken: d.botToken }, estado: 'DESCONECTADO' as const, detalhe: 'Token salvo, ainda não verificado.' } : {}),
  });
  await registrarAlteracao({
    usuario,
    corretorId,
    acao: 'telegram_configurado',
    entidade: 'integracao',
    entidadeId: 'TELEGRAM',
    titulo: 'Configuração do Telegram atualizada',
    depois: { ativo: d.ativo, eventos: d.eventos, tokenAtualizado: !!d.botToken },
    evento: 'conexao',
  });
  return (await conexoesDoCorretor(corretorId)).telegram;
}

export async function comandoTelegram(corretorId: string, comando: 'testar' | 'notificacao-teste'): Promise<Resultado> {
  const r = comando === 'testar' ? await testarBot(corretorId) : await enviarTelegram(corretorId, '🔔 Notificação de teste do Dione CRM.', { forcar: true });
  publicar({ tipo: 'conexao', corretorId });
  return r;
}

// ----------------------------------------------------------------------------- modelos de mensagem

const INCLUIR_EMP = { empreendimento: { select: { nome: true } } } as const;
const modeloApi = (m: ModeloWhatsapp & { empreendimento: { nome: string } | null }) => ({
  id: m.id,
  nome: m.nome,
  corpo: m.corpo,
  escopo: m.escopo as 'PADRAO' | 'GENERICA' | 'EMPREENDIMENTO',
  empreendimentoId: m.empreendimentoId,
  empreendimentoNome: m.empreendimento?.nome ?? null,
  statusMeta: m.statusAprovacao === 'PAUSADO' || m.statusAprovacao === 'DESATIVADO' ? 'REJEITADO' : m.statusAprovacao,
  nomeTemplateMeta: m.nomeTemplateMeta,
  ativo: m.ativo,
  atualizadoEm: m.atualizadoEm.toISOString(),
});

export async function listarModelos(corretorId: string) {
  return (await getPrisma().modeloWhatsapp.findMany({ where: { corretorId }, include: INCLUIR_EMP, orderBy: { criadoEm: 'asc' } })).map(modeloApi);
}

export interface ModeloEntrada {
  nome: string;
  corpo: string;
  escopo: 'PADRAO' | 'GENERICA' | 'EMPREENDIMENTO';
  empreendimentoId: string | null;
  statusMeta: 'RASCUNHO' | 'PENDENTE' | 'APROVADO' | 'REJEITADO';
  nomeTemplateMeta: string | null;
  ativo: boolean;
}

const usaEmpreendimento = (corpo: string) => VARIAVEIS_EMPREENDIMENTO.some((v) => corpo.includes(`{${v}}`));

export async function salvarModelo(corretorId: string, d: ModeloEntrada, usuario: Ator, id?: string) {
  const db = getPrisma();
  const usadas = [...new Set([...d.corpo.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]))];
  const desconhecida = usadas.find((v) => !(VARIAVEIS as readonly string[]).includes(v));
  if (desconhecida !== undefined) throw invalido(`Variável desconhecida: {${desconhecida}}`);
  if (d.escopo === 'GENERICA' && usaEmpreendimento(d.corpo)) throw invalido('A mensagem genérica não pode usar variáveis do empreendimento: ela é usada justamente quando esses dados faltam.');
  if (d.escopo === 'EMPREENDIMENTO' && !d.empreendimentoId) throw invalido('Escolha o empreendimento deste modelo.');
  if (d.statusMeta === 'APROVADO' && !d.nomeTemplateMeta) throw invalido('Informe o nome do template aprovado na Meta.');
  const antes = id ? await db.modeloWhatsapp.findFirst({ where: { id, corretorId } }) : null;
  if (id && !antes) throw naoEncontrado('Modelo');
  const dados = {
    nome: d.nome,
    corpo: d.corpo,
    escopo: d.escopo,
    empreendimentoId: d.escopo === 'EMPREENDIMENTO' ? d.empreendimentoId : null,
    statusAprovacao: d.statusMeta,
    nomeTemplateMeta: d.nomeTemplateMeta,
    ativo: d.ativo,
    variaveis: usadas,
  };
  const salvo = id
    ? await db.modeloWhatsapp.update({ where: { id }, data: dados, include: INCLUIR_EMP })
    : await db.modeloWhatsapp.create({ data: { corretorId, categoria: 'MARKETING', ...dados }, include: INCLUIR_EMP });
  await registrarAlteracao({
    usuario,
    corretorId,
    acao: id ? 'modelo_atualizado' : 'modelo_criado',
    entidade: 'modelo',
    entidadeId: salvo.id,
    titulo: 'Modelo de mensagem salvo',
    descricao: d.nome,
    antes: antes ? { corpo: antes.corpo, status: antes.statusAprovacao } : undefined,
    depois: { corpo: d.corpo, status: d.statusMeta },
  });
  return modeloApi(salvo);
}

export async function definirModeloPadrao(corretorId: string, id: string, usuario: Ator) {
  const db = getPrisma();
  const m = await db.modeloWhatsapp.findFirst({ where: { id, corretorId } });
  if (!m) throw naoEncontrado('Modelo');
  await db.$transaction(async (tx) => {
    for (const p of await tx.modeloWhatsapp.findMany({ where: { corretorId, escopo: 'PADRAO', id: { not: id } } })) {
      // Modelo com dados de empreendimento não serve de genérico: é desativado (não apagado) em vez de virar GENERICA.
      await tx.modeloWhatsapp.update({ where: { id: p.id }, data: usaEmpreendimento(p.corpo) ? { ativo: false } : { escopo: 'GENERICA' } });
    }
    await tx.modeloWhatsapp.update({ where: { id }, data: { escopo: 'PADRAO', empreendimentoId: null, ativo: true } });
  });
  await registrarAlteracao({ usuario, corretorId, acao: 'modelo_padrao', entidade: 'modelo', entidadeId: id, titulo: 'Modelo padrão definido', descricao: m.nome });
  return listarModelos(corretorId);
}

export async function previaModelo(corretorId: string, d: { corpo: string; empreendimentoId?: string | null; nomeCliente?: string }) {
  const db = getPrisma();
  const base = await valoresBase(db, { corretorId, nomeCliente: d.nomeCliente?.trim() || 'Mariana Souza' });
  const valores: Record<string, string | null> = { ...base, ...((await valoresEmpreendimento(db, d.empreendimentoId)) ?? Object.fromEntries(VARIAVEIS_EMPREENDIMENTO.map((v) => [v, null]))) };
  const { texto, faltando } = preencher(d.corpo, valores);
  return { texto, variaveis: Object.fromEntries(Object.entries(valores).map(([k, v]) => [k, v ?? ''])), faltando };
}
