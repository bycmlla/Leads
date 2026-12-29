/** Comandos do administrador: automações, conexões e modelos de mensagem. Tudo fica no histórico (quem/quando). */
import { AUTOMACOES, definicao, motivoBloqueio, type ChaveAutomacao } from '../automacao/catalogo';
import { garantirAutomacoes, gerenciador } from '../automacao/manager';
import { FILA_WHATSAPP } from '../automacao/filas';
import { testarConexaoPortal } from '../automacao/portal';
import { getPrisma } from '../db/client';
import { normalizarTelefone } from '../db/normalize';
import type { ModeloWhatsapp, Prisma } from '../generated/prisma/client';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { conflito, invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao, registrarAtividade } from './atividades';
import { garantirConfiguracao } from './horarios';
import { atualizarEstadoIntegracao, conexoesDoCorretor, credenciaisPortal, salvarIntegracao } from './integracoes';
import { NOME_PROVEDOR, provedorDoCorretor, provedorEscolhido, semTemplate } from '../whatsapp/provedores';
import { destinoBloqueado } from '../whatsapp/trava';
import { desconectarWhatsapp, exigirTabelas, reconectarWhatsapp, situacaoWhatsapp } from './conexao-whatsapp';
import { statusApi } from './leads';
import { type EscopoModelo, gerarMensagem, imagensParaEnvio, preencher, textoCompleto, VARIAVEIS, VARIAVEIS_EMPREENDIMENTO, valoresBase, valoresEmpreendimento } from './mensagens';
import { painelAutomacoes } from './painel';
import { enviarTelegram, testarBot, type EventoTelegram } from './telegram';
import { enviarMensagemGravada, registrarBloqueio, testarWhatsapp } from './whatsapp';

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
        ? { ok: true, mensagem: 'Mensagem de exemplo gerada (cliente fictício; nada foi enviado).', detalhes: [g.texto, ...(g.segunda ? [`Segunda mensagem: ${g.segunda}`] : []), `Modelo: ${g.modelo.nome} — ${g.motivo}`] }
        : { ok: false, mensagem: 'Nenhum modelo ativo pôde ser preenchido. Revise os modelos em Mensagens.' };
    }
    case 'envio_whatsapp':
      return testarEnvio(corretorId);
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

export type ConfigWhatsapp =
  | { provedor: 'meta'; phoneNumberId: string; wabaId: string; accessToken?: string; modeloPadrao?: string }
  | { provedor: '360dialog'; phoneNumberId?: string; chaveApi?: string }
  | { provedor: 'baileys' }
  | { provedor: 'assistido' }
  | { provedor: 'simulado' };

/** Troca o modo de envio. As credenciais de cada API continuam salvas: dá para voltar sem cadastrar de novo. */
export async function salvarWhatsapp(corretorId: string, d: ConfigWhatsapp, usuario: Ator) {
  if (d.provedor === 'simulado' && !AMBIENTE.whatsappSimulador) throw invalido('O simulador só existe no ambiente de testes.');
  const config: Record<string, unknown> =
    d.provedor === 'meta'
      ? { phoneNumberId: d.phoneNumberId, wabaId: d.wabaId, ...(d.modeloPadrao !== undefined ? { modeloPadrao: d.modeloPadrao || null } : {}) }
      : d.provedor === '360dialog'
        ? { phoneNumberId360: d.phoneNumberId || null }
        : {};
  const segredo = d.provedor === 'meta' ? d.accessToken : d.provedor === '360dialog' ? d.chaveApi : undefined;
  await salvarIntegracao(corretorId, 'WHATSAPP', {
    ativo: true,
    // Número, nome e bloqueio são da conta anterior: a verificação abaixo preenche de novo.
    config: { ...config, provedor: d.provedor, bloqueio: null, numero: null, nomeConta: null },
    ...(segredo ? { segredos: { [d.provedor === 'meta' ? 'accessToken' : 'chave360dialog']: segredo } } : {}),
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
    depois: { ...config, provedor: d.provedor, tokenAtualizado: !!segredo } as Prisma.InputJsonObject,
    evento: 'conexao',
  });
  if (d.provedor !== 'assistido' && d.provedor !== 'baileys') await testarWhatsapp(corretorId); // só leitura: confirma número e situação da conta
  gerenciador.cutucar();
  return conexoesDoCorretor(corretorId);
}

/**
 * Liga ou desliga o modo produção. Em modo de teste (padrão) nenhum cliente recebe mensagem automática.
 * Ao ligar, só valem os leads que chegarem dali em diante.
 */
export async function definirModoWhatsapp(corretorId: string, d: { modo: 'TESTE' | 'PRODUCAO'; consentimento?: boolean }, usuario: Ator) {
  const db = getPrisma();
  const ligar = d.modo === 'PRODUCAO';
  await exigirTabelas();
  const antes = await db.conexaoWhatsapp.findUnique({ where: { corretorId }, select: { producaoDesde: true } });
  if (ligar === !!antes?.producaoDesde) return situacaoWhatsapp(corretorId);
  if (ligar && !AMBIENTE.whatsappEnvioReal && !AMBIENTE.whatsappSimulador) throw conflito('O modo produção está bloqueado no servidor. Para liberar, defina WHATSAPP_ENVIO_REAL=true.', 'PRODUCAO_BLOQUEADA');
  if (ligar && !d.consentimento) throw invalido('Confirme que os clientes contatados pediram informações e autorizaram o contato.');
  const producaoDesde = ligar ? new Date() : null;
  await db.conexaoWhatsapp.upsert({ where: { corretorId }, create: { corretorId, producaoDesde }, update: { producaoDesde } });
  await registrarAlteracao({
    usuario,
    corretorId,
    acao: ligar ? 'whatsapp_producao_ligada' : 'whatsapp_producao_desligada',
    entidade: 'integracao',
    entidadeId: 'WHATSAPP',
    titulo: ligar ? 'WhatsApp: modo produção ligado' : 'WhatsApp: modo de teste ligado',
    antes: { modo: ligar ? 'TESTE' : 'PRODUCAO' },
    depois: { modo: d.modo, ...(ligar ? { consentimentoDosClientesConfirmado: true } : {}) },
    evento: 'conexao',
  });
  // Sem estas duas o modo produção ligado não enviaria nada.
  if (ligar && (await provedorEscolhido(corretorId)) !== 'assistido') for (const chave of ['geracao_mensagens', 'envio_whatsapp'] as const) await configurarAutomacao(corretorId, chave, true, usuario);
  gerenciador.cutucar();
  return situacaoWhatsapp(corretorId);
}

/** Primeiros contatos automáticos por dia. */
export async function definirLimiteWhatsapp(corretorId: string, limite: number, usuario: Ator) {
  const db = getPrisma();
  const antes = await garantirConfiguracao(db, corretorId);
  if (antes.limiteDiarioMensagens !== limite) {
    await db.configuracaoCorretor.update({ where: { corretorId }, data: { limiteDiarioMensagens: limite } });
    await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_limite', entidade: 'integracao', entidadeId: 'WHATSAPP', titulo: `Limite de primeiros contatos: ${limite} por dia`, antes: { limite: antes.limiteDiarioMensagens }, depois: { limite }, evento: 'conexao' });
    if (limite > antes.limiteDiarioMensagens) await db.tarefaFila.updateMany({ where: { corretorId, fila: FILA_WHATSAPP, status: 'PENDENTE', ultimoErro: { startsWith: 'Limite diário' } }, data: { disponivelEm: new Date() } });
  }
  return situacaoWhatsapp(corretorId);
}

async function testarEnvio(corretorId: string): Promise<Resultado> {
  if ((await provedorEscolhido(corretorId)) !== 'assistido') return testarWhatsapp(corretorId);
  const { whatsapp } = await conexoesDoCorretor(corretorId);
  return { ok: true, mensagem: 'Envio assistido ligado. Nenhuma API é usada.', detalhes: [whatsapp.detalhe] };
}

export async function comandoWhatsapp(corretorId: string, comando: 'testar' | 'desconectar' | 'reconectar', usuario: Ator): Promise<Resultado> {
  const provedor = await provedorEscolhido(corretorId);
  if (provedor === 'baileys' && comando === 'desconectar') {
    const r = await desconectarWhatsapp(corretorId, usuario);
    return { ok: true, mensagem: r.aviso ?? 'WhatsApp desconectado.' };
  }
  if (provedor === 'baileys' && comando === 'reconectar') {
    const r = await reconectarWhatsapp(corretorId);
    return { ok: r.conexao === 'CONECTADO', mensagem: r.conexao === 'CONECTADO' ? 'WhatsApp conectado.' : 'Reconectando. Acompanhe o estado em alguns instantes.' };
  }
  if (comando !== 'desconectar') return testarEnvio(corretorId);
  if (provedor === 'assistido') return { ok: false, mensagem: 'O envio assistido não usa conexão: não há o que desconectar.' };
  await configurarAutomacao(corretorId, 'envio_whatsapp', false, usuario);
  await salvarIntegracao(corretorId, 'WHATSAPP', { ativo: false, estado: 'DESCONECTADO', detalhe: 'Desconectado pelo administrador. As credenciais continuam salvas.' });
  await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_desconectado', entidade: 'integracao', entidadeId: 'WHATSAPP', titulo: 'WhatsApp desconectado', evento: 'conexao' });
  return { ok: true, mensagem: 'WhatsApp desconectado. O envio automático foi desligado.' };
}

export async function mensagemTeste(corretorId: string, telefoneInformado: string, usuario: Ator): Promise<Resultado> {
  const provedor = await provedorEscolhido(corretorId);
  if (provedor === 'assistido') return { ok: false, mensagem: 'No envio assistido quem envia é a corretora: não há mensagem de teste pela API.' };
  if (semTemplate(provedor)) return { ok: false, mensagem: 'Use "Testar envio com último lead aceito", em Conexões. Nenhuma mensagem foi enviada.' };
  if (!AMBIENTE.whatsappEnvioReal && provedor !== 'simulado') return { ok: false, mensagem: 'Envio real desligado no servidor (WHATSAPP_ENVIO_REAL=false). Nenhuma mensagem foi enviada.' };
  const telefone = normalizarTelefone(telefoneInformado);
  if (!telefone) throw invalido('Telefone inválido. Informe DDD e número.');
  const bloqueio = await destinoBloqueado(corretorId, telefone, { simulado: provedor === 'simulado' });
  if (bloqueio) return { ok: false, mensagem: `${bloqueio} Em modo de teste, só o número de teste do servidor recebe. Nenhuma mensagem foi enviada.` };
  const db = getPrisma();
  const modelos = await db.modeloWhatsapp.findMany({ where: { corretorId, ativo: true, statusAprovacao: 'APROVADO', nomeTemplateMeta: { not: null } } });
  const base = await valoresBase(db, { corretorId, nomeCliente: 'Cliente Teste' });
  const emp = await db.empreendimento.findFirst({ where: { ativo: true, statusRevisao: 'APROVADO' }, orderBy: { nome: 'asc' } });
  const valores = { ...base, ...((await valoresEmpreendimento(db, emp?.id)) ?? {}) };
  const escolhido = modelos.map((m) => ({ m, r: preencher(textoCompleto(m.corpo, m.segundaMensagem), valores) })).find((x) => !x.r.faltando.length);
  if (!escolhido) return { ok: false, mensagem: 'Cadastre em Mensagens um modelo marcado como aprovado pela Meta, com o nome do template.' };
  const msg = await db.mensagemWhatsapp.create({ data: { corretorId, modeloId: escolhido.m.id, direcao: 'SAIDA', telefone, conteudo: escolhido.r.texto } });
  const r = await enviarMensagemGravada(msg.id);
  if (!r.ok) await db.mensagemWhatsapp.updateMany({ where: { id: msg.id, status: 'PENDENTE' }, data: { status: 'FALHOU', erroCodigo: r.erroCodigo ?? null, erroMensagem: r.erro?.slice(0, 1000) ?? null } });
  if (r.escopo === 'conta') await registrarBloqueio(corretorId, r.erroCodigo ?? 'CONTA', r.erro ?? 'conta impedida de enviar');
  await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_mensagem_teste', entidade: 'mensagem', entidadeId: msg.id, titulo: r.ok ? `Mensagem de teste aceita pela ${NOME_PROVEDOR[provedor]}` : 'Falha na mensagem de teste' });
  return r.ok ? { ok: true, mensagem: `A ${NOME_PROVEDOR[provedor]} aceitou a mensagem de teste. A entrega aparece quando o webhook confirmar.` } : { ok: false, mensagem: r.erro ?? 'Falha no envio.' };
}

export async function mensagensWhatsapp(corretorId: string) {
  const ms = await getPrisma().mensagemWhatsapp.findMany({ where: { corretorId, direcao: 'SAIDA' }, include: { lead: { select: { nome: true } } }, orderBy: { criadoEm: 'desc' }, take: 50 });
  return ms.map((m) => ({
    id: m.id,
    telefone: m.telefone,
    clienteNome: m.lead?.nome ?? null,
    conteudo: textoCompleto(m.conteudo, m.segundaTexto),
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
//
// Usados pelo painel do administrador e pela própria corretora (sempre no escopo dela — corretorDoEscopo).
// Versões: editar o texto de um modelo APROVADO não interrompe o envio. A edição fica em "corpoEmEdicao"
// (rascunho → pendente → aprovado) e só substitui o texto em uso quando for marcada como aprovada.

const INCLUIR_EMP = { empreendimento: { select: { nome: true } } } as const;
type StatusMeta = 'RASCUNHO' | 'PENDENTE' | 'APROVADO' | 'REJEITADO';
const statusMeta = (s: string | null): StatusMeta => (s === 'PAUSADO' || s === 'DESATIVADO' ? 'REJEITADO' : ((s ?? 'RASCUNHO') as StatusMeta));
const modeloApi = (m: ModeloWhatsapp & { empreendimento: { nome: string } | null }) => ({
  id: m.id,
  nome: m.nome,
  corpo: m.corpo,
  segundaMensagem: m.segundaMensagem,
  escopo: m.escopo as EscopoModelo,
  empreendimentoId: m.empreendimentoId,
  empreendimentoNome: m.empreendimento?.nome ?? null,
  statusMeta: statusMeta(m.statusAprovacao),
  nomeTemplateMeta: m.nomeTemplateMeta,
  ativo: m.ativo,
  comImagens: m.comImagens,
  versao: m.versao,
  edicao: m.corpoEmEdicao !== null ? { corpo: m.corpoEmEdicao, segundaMensagem: m.segundaMensagemEmEdicao, statusMeta: statusMeta(m.statusEdicao), nomeTemplateMeta: m.nomeTemplateEdicao, atualizadoEm: (m.edicaoAtualizadaEm ?? m.atualizadoEm).toISOString() } : null,
  atualizadoEm: m.atualizadoEm.toISOString(),
});

export async function listarModelos(corretorId: string) {
  return (await getPrisma().modeloWhatsapp.findMany({ where: { corretorId, excluidoEm: null }, include: INCLUIR_EMP, orderBy: { criadoEm: 'asc' } })).map(modeloApi);
}

export interface ModeloEntrada {
  nome: string;
  corpo: string;
  /** Segunda mensagem do contato. null = não há; ausente = fica como está. */
  segundaMensagem?: string | null;
  escopo: EscopoModelo;
  empreendimentoId: string | null;
  statusMeta: StatusMeta;
  nomeTemplateMeta: string | null;
  ativo: boolean;
  comImagens?: boolean;
}

const usaEmpreendimento = (corpo: string) => VARIAVEIS_EMPREENDIMENTO.some((v) => corpo.includes(`{${v}}`));

const LIMITE_META = 1024;

function validarModelo(d: ModeloEntrada) {
  const completo = textoCompleto(d.corpo, d.segundaMensagem);
  const usadas = [...new Set([...completo.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]))];
  const desconhecida = usadas.find((v) => !(VARIAVEIS as readonly string[]).includes(v));
  if (desconhecida !== undefined) throw invalido(`Variável desconhecida: {${desconhecida}}`);
  if (d.escopo === 'GENERICA' && usaEmpreendimento(completo)) throw invalido('A mensagem genérica não pode usar variáveis do empreendimento: ela é usada justamente quando esses dados faltam.');
  if (d.escopo === 'GENERICA' && d.comImagens) throw invalido('A mensagem genérica não pode acompanhar imagens: ela é usada quando o empreendimento não foi identificado.');
  if (d.escopo === 'EMPREENDIMENTO' && !d.empreendimentoId) throw invalido('Escolha o empreendimento deste modelo.');
  if (d.statusMeta === 'APROVADO' && !d.nomeTemplateMeta) throw invalido('Informe o nome do template aprovado na Meta.');
  // Na API da Meta as duas mensagens são um template só, e ele não pode começar nem terminar com variável.
  if (d.statusMeta !== 'RASCUNHO') {
    const juntas = d.segundaMensagem ? ' Na API da Meta as duas mensagens vão juntas, em um modelo só.' : '';
    if (/^\s*\{[a-z_]+\}/.test(completo) || /\{[a-z_]+\}\s*$/.test(completo)) throw invalido(`A Meta não aprova modelos que começam ou terminam com uma variável. Coloque um texto fixo antes e depois.${juntas}`);
    if (completo.length > LIMITE_META) throw invalido(`A Meta aceita até ${LIMITE_META} caracteres.${juntas}`);
  }
  return usadas;
}

async function modeloDoCorretor(corretorId: string, id: string) {
  const m = await getPrisma().modeloWhatsapp.findFirst({ where: { id, corretorId, excluidoEm: null } });
  if (!m) throw naoEncontrado('Modelo');
  return m;
}

export async function salvarModelo(corretorId: string, entrada: ModeloEntrada, usuario: Ator, id?: string) {
  const db = getPrisma();
  const antes = id ? await modeloDoCorretor(corretorId, id) : null;
  const temEdicao = !!antes && antes.corpoEmEdicao !== null;
  const segundaMensagem = entrada.segundaMensagem !== undefined ? entrada.segundaMensagem?.trim() || null : ((temEdicao ? antes.segundaMensagemEmEdicao : antes?.segundaMensagem) ?? null);
  const d = { ...entrada, segundaMensagem };
  const usadas = validarModelo(d);
  const gerais = {
    nome: d.nome,
    escopo: d.escopo,
    empreendimentoId: d.escopo === 'EMPREENDIMENTO' ? d.empreendimentoId : null,
    ativo: d.ativo,
    comImagens: d.escopo === 'GENERICA' ? false : !!d.comImagens,
  };
  if (d.escopo === 'PADRAO' && antes?.escopo !== 'PADRAO') throw invalido('Use "Definir como padrão" para trocar a mensagem padrão.');
  if (antes?.escopo === 'PADRAO' && d.escopo !== 'PADRAO') throw invalido('Defina outro modelo como padrão antes de mudar o uso deste.');

  // Modelo aprovado com texto/template alterado: vira nova versão em edição e a aprovada segue em uso.
  // Um texto recém-alterado nunca entra direto como "aprovado": primeiro é salvo, depois marcado como aprovado.
  const mudouConteudo = !!antes && (antes.corpo !== d.corpo || antes.segundaMensagem !== segundaMensagem || antes.nomeTemplateMeta !== d.nomeTemplateMeta);
  const versaoNova = !!antes && antes.statusAprovacao === 'APROVADO' && (temEdicao || mudouConteudo);
  const edicaoMudou = temEdicao ? antes!.corpoEmEdicao !== d.corpo || antes!.segundaMensagemEmEdicao !== segundaMensagem || antes!.nomeTemplateEdicao !== d.nomeTemplateMeta : true;
  const statusEdicao: StatusMeta = d.statusMeta === 'APROVADO' && edicaoMudou ? 'RASCUNHO' : d.statusMeta;
  let dados: Prisma.ModeloWhatsappUncheckedUpdateInput;
  if (versaoNova && statusEdicao !== 'APROVADO') {
    dados = { ...gerais, corpoEmEdicao: d.corpo, segundaMensagemEmEdicao: segundaMensagem, statusEdicao, nomeTemplateEdicao: d.nomeTemplateMeta, edicaoAtualizadaEm: new Date() };
  } else if (versaoNova) {
    // A nova versão foi aprovada na Meta: passa a ser a usada.
    dados = { ...gerais, corpo: d.corpo, segundaMensagem, nomeTemplateMeta: d.nomeTemplateMeta, statusAprovacao: 'APROVADO', variaveis: usadas, versao: { increment: 1 }, corpoEmEdicao: null, segundaMensagemEmEdicao: null, statusEdicao: null, nomeTemplateEdicao: null, edicaoAtualizadaEm: null };
  } else {
    dados = { ...gerais, corpo: d.corpo, segundaMensagem, statusAprovacao: d.statusMeta, nomeTemplateMeta: d.nomeTemplateMeta, variaveis: usadas };
  }
  const salvo = antes
    ? await db.modeloWhatsapp.update({ where: { id: antes.id }, data: dados, include: INCLUIR_EMP })
    : await db.modeloWhatsapp.create({ data: { corretorId, categoria: 'MARKETING', ...gerais, corpo: d.corpo, segundaMensagem, statusAprovacao: d.statusMeta, nomeTemplateMeta: d.nomeTemplateMeta, variaveis: usadas }, include: INCLUIR_EMP }).catch((e) => {
        if ((e as { code?: string }).code === 'P2002') throw conflito('Já existe um modelo com esse nome.', 'DUPLICADO');
        throw e;
      });
  await registrarAlteracao({
    usuario,
    corretorId,
    acao: id ? 'modelo_atualizado' : 'modelo_criado',
    entidade: 'modelo',
    entidadeId: salvo.id,
    titulo: versaoNova && statusEdicao !== 'APROVADO' ? 'Nova versão do modelo em edição (a aprovada continua em uso)' : versaoNova ? 'Nova versão do modelo aprovada e em uso' : 'Modelo de mensagem salvo',
    descricao: d.nome,
    antes: antes ? { corpo: antes.corpo, segundaMensagem: antes.segundaMensagem, status: antes.statusAprovacao } : undefined,
    depois: { corpo: d.corpo, segundaMensagem, status: d.statusMeta },
  });
  return modeloApi(salvo);
}

/** Descarta a versão em edição de um modelo aprovado. */
export async function descartarEdicao(corretorId: string, id: string, usuario: Ator) {
  const m = await modeloDoCorretor(corretorId, id);
  const salvo = await getPrisma().modeloWhatsapp.update({ where: { id: m.id }, data: { corpoEmEdicao: null, segundaMensagemEmEdicao: null, statusEdicao: null, nomeTemplateEdicao: null, edicaoAtualizadaEm: null }, include: INCLUIR_EMP });
  await registrarAlteracao({ usuario, corretorId, acao: 'modelo_edicao_descartada', entidade: 'modelo', entidadeId: id, titulo: 'Versão em edição descartada', descricao: m.nome });
  return modeloApi(salvo);
}

export async function duplicarModelo(corretorId: string, id: string, usuario: Ator) {
  const db = getPrisma();
  const m = await modeloDoCorretor(corretorId, id);
  const nomes = new Set((await db.modeloWhatsapp.findMany({ where: { corretorId }, select: { nome: true } })).map((x) => x.nome));
  let nome = `${m.nome} (cópia)`.slice(0, 120);
  for (let i = 2; nomes.has(nome); i++) nome = `${m.nome.slice(0, 105)} (cópia ${i})`;
  // A cópia nasce inativa e em rascunho: não muda o que é enviado até alguém decidir.
  const copia = await db.modeloWhatsapp.create({
    data: { corretorId, nome, categoria: m.categoria, idioma: m.idioma, corpo: m.corpoEmEdicao ?? m.corpo, segundaMensagem: m.corpoEmEdicao !== null ? m.segundaMensagemEmEdicao : m.segundaMensagem, escopo: m.escopo === 'PADRAO' ? 'RESERVA' : m.escopo, empreendimentoId: m.empreendimentoId, comImagens: m.comImagens, statusAprovacao: 'RASCUNHO', ativo: false, variaveis: m.variaveis ?? [] },
    include: INCLUIR_EMP,
  });
  await registrarAlteracao({ usuario, corretorId, acao: 'modelo_duplicado', entidade: 'modelo', entidadeId: copia.id, titulo: 'Modelo duplicado', descricao: `${m.nome} → ${nome}` });
  return modeloApi(copia);
}

/** Exclui o modelo. Já usado em mensagens: some das listas, mas continua no histórico (exclusão lógica). */
export async function excluirModelo(corretorId: string, id: string, usuario: Ator) {
  const db = getPrisma();
  const m = await modeloDoCorretor(corretorId, id);
  if (m.escopo === 'PADRAO') throw invalido('Defina outro modelo como padrão antes de excluir este.');
  const usado = await db.mensagemWhatsapp.count({ where: { corretorId, modeloId: id } });
  await db.$transaction(async (tx) => {
    await tx.configuracaoCorretor.updateMany({ where: { corretorId, modeloMensagemInicialId: id }, data: { modeloMensagemInicialId: null } });
    if (usado) await tx.modeloWhatsapp.update({ where: { id }, data: { excluidoEm: new Date(), ativo: false, nome: `${m.nome.slice(0, 90)} (excluído ${id.slice(-6)})` } });
    else await tx.modeloWhatsapp.delete({ where: { id } });
  });
  await registrarAlteracao({ usuario, corretorId, acao: 'modelo_excluido', entidade: 'modelo', entidadeId: id, titulo: 'Modelo de mensagem excluído', descricao: m.nome });
  return listarModelos(corretorId);
}

export async function definirModeloPadrao(corretorId: string, id: string, usuario: Ator) {
  const db = getPrisma();
  const m = await modeloDoCorretor(corretorId, id);
  await db.$transaction(async (tx) => {
    for (const p of await tx.modeloWhatsapp.findMany({ where: { corretorId, escopo: 'PADRAO', id: { not: id } } })) {
      // O padrão anterior vira reserva (se usa dados do empreendimento) ou genérico; nada é apagado.
      await tx.modeloWhatsapp.update({ where: { id: p.id }, data: usaEmpreendimento(textoCompleto(p.corpo, p.segundaMensagem)) || p.comImagens ? { escopo: 'RESERVA' } : { escopo: 'GENERICA' } });
    }
    await tx.modeloWhatsapp.update({ where: { id }, data: { escopo: 'PADRAO', empreendimentoId: null, ativo: true } });
  });
  await registrarAlteracao({ usuario, corretorId, acao: 'modelo_padrao', entidade: 'modelo', entidadeId: id, titulo: 'Modelo padrão definido', descricao: m.nome });
  return listarModelos(corretorId);
}

const STATUS_META: Record<string, StatusMeta> = { APPROVED: 'APROVADO', PENDING: 'PENDENTE', IN_APPEAL: 'PENDENTE', REJECTED: 'REJEITADO', PAUSED: 'REJEITADO', DISABLED: 'REJEITADO' };

/** Consulta a situação do template na Meta (pelo nome) e atualiza o modelo; uma edição aprovada passa a valer. */
export async function sincronizarModeloMeta(corretorId: string, id: string, usuario: Ator) {
  const m = await modeloDoCorretor(corretorId, id);
  const emEdicao = m.corpoEmEdicao !== null;
  const nome = emEdicao ? m.nomeTemplateEdicao : m.nomeTemplateMeta;
  if (!nome) throw invalido('Informe o nome do template na Meta antes de consultar.');
  const p = await provedorDoCorretor(corretorId);
  if (!p) throw conflito('O WhatsApp oficial ainda não foi conectado. Peça ao suporte para cadastrar a conta da API em Conexões.', 'WHATSAPP_NAO_CONFIGURADO');
  let bruto: string | null;
  try {
    bruto = await p.statusTemplate(nome, m.idioma);
  } catch (e) {
    throw conflito(`Não foi possível consultar a Meta: ${(e as Error).message}`, 'META_FALHOU');
  }
  if (!bruto) throw naoEncontrado(`Template "${nome}" na Meta`);
  const status = STATUS_META[bruto] ?? 'PENDENTE';
  const entrada: ModeloEntrada = { nome: m.nome, corpo: m.corpoEmEdicao ?? m.corpo, segundaMensagem: emEdicao ? m.segundaMensagemEmEdicao : m.segundaMensagem, escopo: m.escopo as EscopoModelo, empreendimentoId: m.empreendimentoId, statusMeta: status, nomeTemplateMeta: nome, ativo: m.ativo, comImagens: m.comImagens };
  return { modelo: await salvarModelo(corretorId, entrada, usuario, id), statusMeta: bruto };
}

export async function previaModelo(corretorId: string, d: { corpo: string; segundaMensagem?: string | null; empreendimentoId?: string | null; nomeCliente?: string; comImagens?: boolean }) {
  const db = getPrisma();
  const base = await valoresBase(db, { corretorId, nomeCliente: d.nomeCliente?.trim() || 'Mariana Souza' });
  const emp = await valoresEmpreendimento(db, d.empreendimentoId);
  const valores: Record<string, string | null> = { ...base, ...(emp ?? Object.fromEntries(VARIAVEIS_EMPREENDIMENTO.map((v) => [v, null]))) };
  const { texto, faltando } = preencher(d.corpo, valores);
  // Sem o link cadastrado o cliente recebe só a primeira mensagem.
  const segunda = d.segundaMensagem?.trim() ? preencher(d.segundaMensagem.trim(), valores) : null;
  const imagens = emp ? await imagensParaEnvio(db, d.empreendimentoId) : [];
  const pendencias = [
    ...(d.empreendimentoId && !emp ? ['empreendimento ainda sem informações aprovadas'] : []),
    ...(emp && textoCompleto(d.corpo, d.segundaMensagem).includes('{link_empreendimento}') && !emp.link_empreendimento ? ['link do site'] : []),
    ...(emp && d.comImagens && !imagens.length ? ['imagens para o WhatsApp'] : []),
  ];
  return {
    texto,
    segunda: segunda && !segunda.faltando.length ? segunda.texto : null,
    faltandoSegunda: segunda?.faltando ?? [],
    variaveis: Object.fromEntries(Object.entries(valores).map(([k, v]) => [k, v ?? ''])),
    faltando,
    // Só imagens do próprio empreendimento escolhido (nunca de outro).
    imagens: d.comImagens ? imagens.map((i) => i.url) : [],
    link: emp?.link_empreendimento ?? null,
    pendencias,
  };
}
