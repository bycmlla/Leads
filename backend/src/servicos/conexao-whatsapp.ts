/**
 * O WhatsApp da corretora visto pelo CRM: situação para o painel, confirmações de entrega, respostas e alertas.
 *
 * Queda inesperada:
 *   caiu → 🟡 Reconectando (a conexão tenta sozinha, sem parar) → 2 min sem voltar → 🔴 Desconectado + UM alerta
 *   (e-mail para a corretora e o administrador, sino e Telegram) → voltou e ficou estável → aviso de restabelecimento.
 * O início da queda e o alerta ficam no banco: reiniciar o servidor não repete nem perde aviso.
 * Enquanto isso as mensagens esperam na fila e saem quando a conexão volta.
 */
import { acordarFila, FILA_SEGUNDA, FILA_WHATSAPP } from '../automacao/filas';
import { getPrisma } from '../db/client';
import { registrarOcorrencia } from '../db/repositorio';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { bancoDesatualizado, conflito } from '../servidor/http';
import { conexoesWhatsapp, ErroConexao, type Ganchos } from '../whatsapp/baileys/conexao';
import { apagarEnviadasAntigas } from '../whatsapp/baileys/sessao';
import type { AvisoStatus } from '../whatsapp/baileys/socket';
import { lerConexao, tabelasProntas, type EstadoWhatsapp } from '../whatsapp/estado';
import { erroDoWhatsapp } from '../whatsapp/provedores/baileys';
import { notificar, registrarAlteracao, registrarAtividade } from './atividades';
import { emailConfigurado, enfileirarEmail, montarEmail } from './emails';
import { registrarStatusTeste, type UltimoTeste } from './envio-teste';
import { processarStatus } from './entregas';
import { conexoesDoCorretor, lerIntegracao, salvarIntegracao } from './integracoes';
import { ESPERA_CONEXAO } from './leads';
import { receberDaConexao } from './respostas';
import { notificarTelegram } from './telegram';
import { usoDoDia } from './whatsapp';

type Ator = { id: string; nome: string };

/** Sem voltar neste prazo, o alerta é enviado. */
export const ALERTA_MS = 2 * 60_000;
/** Só conta como restabelecida depois de ficar este tempo no ar: conexão que cai e volta não gera avisos em série. */
export const ESTAVEL_MS = 60_000;
const MONITOR_MS = 10_000;

// ----------------------------------------------------------------------------- situação para o painel

/** O que a bolinha do painel mostra. Nas APIs oficiais vale a situação da conta; nos demais casos, a conexão. */
async function indicador(corretorId: string): Promise<{ estado: EstadoWhatsapp; numero: string | null; motivo: string | null }> {
  const { whatsapp: w } = await conexoesDoCorretor(corretorId);
  if ((w.provedor === 'meta' || w.provedor === '360dialog' || w.provedor === 'simulado') && w.configurado) {
    const estado: EstadoWhatsapp = w.bloqueio || w.estado === 'ERRO' || w.estado === 'DESCONECTADO' ? 'DESCONECTADO' : w.estado === 'CONECTANDO' ? 'RECONECTANDO' : 'CONECTADO';
    return { estado, numero: w.numero, motivo: estado === 'CONECTADO' ? null : (w.bloqueio?.motivo ?? w.detalhe) };
  }
  const c = await lerConexao(corretorId);
  return { estado: c?.estado ?? 'NAO_CONFIGURADO', numero: c?.numero ?? null, motivo: c && c.estado !== 'CONECTADO' ? c.motivo : null };
}

/** Os comandos conferem antes: sem as tabelas, a pessoa recebe o motivo e o terminal não recebe um erro do banco. */
export async function exigirTabelas() {
  if (!(await tabelasProntas())) throw bancoDesatualizado();
}

const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

export async function situacaoWhatsapp(corretorId: string) {
  const db = getPrisma();
  const [pronto, c, i, conexoes, uso, pendentes] = await Promise.all([
    tabelasProntas(),
    lerConexao(corretorId),
    indicador(corretorId),
    conexoesDoCorretor(corretorId),
    usoDoDia(corretorId),
    db.tarefaFila.count({ where: { corretorId, fila: FILA_WHATSAPP, status: { in: ['PENDENTE', 'EM_PROCESSAMENTO'] } } }),
  ]);
  const { pareamento, erro } = conexoesWhatsapp.pareamentoAtual(corretorId);
  const teste = c?.ultimoTeste as unknown as UltimoTeste | null | undefined;
  return {
    corretorId,
    ...i,
    nome: c?.nome ?? null,
    /** Existe um aparelho vinculado, mesmo que caído. */
    vinculado: !!c?.ativa,
    /** Situação da conexão por QR Code/código (o indicador pode ser de uma API oficial). */
    conexao: c?.estado ?? ('NAO_CONFIGURADO' as EstadoWhatsapp),
    conectadaEm: iso(c?.conectadaEm),
    ultimaConexaoEm: iso(c?.ultimaConexaoEm),
    desconectadaEm: iso(c?.desconectadaEm),
    pareamento: pareamento && { modo: pareamento.modo, qr: pareamento.qr, codigo: pareamento.codigo, finalizando: pareamento.finalizando, iniciadoEm: new Date(pareamento.iniciadoEm).toISOString() },
    erroPareamento: erro,
    /** Por que não dá para conectar agora (null = dá). */
    indisponivel: !pronto ? bancoDesatualizado().message : !conexoesWhatsapp.ativo ? 'As conexões estão desligadas neste servidor. Fale com a equipe CodeIn.' : null,
    provedor: conexoes.whatsapp.provedor,
    modo: (c?.producaoDesde ? 'PRODUCAO' : 'TESTE') as 'PRODUCAO' | 'TESTE',
    producaoDesde: iso(c?.producaoDesde),
    /** Por que o modo produção não pode ser ligado agora. */
    bloqueioProducao: AMBIENTE.whatsappEnvioReal ? null : 'Bloqueado no servidor (WHATSAPP_ENVIO_REAL=false).',
    numeroTeste: AMBIENTE.whatsappTesteNumero,
    limiteDiario: uso.limite,
    enviadasHoje: uso.usadas,
    pendentes,
    alertaPorEmail: emailConfigurado(),
    ultimoTeste: teste ? { status: teste.status, em: teste.iniciadoEm, erro: teste.erro, segunda: teste.segunda ?? null, destinatario: teste.destinatario, referencia: teste.referencia, enviadaEm: teste.enviadaEm, entregueEm: teste.entregueEm, lidaEm: teste.lidaEm, proprioNumero: teste.proprioNumero } : null,
  };
}

/** Painel do administrador: uma linha por corretora ativa. */
export async function situacoesWhatsapp() {
  const cs = await getPrisma().corretor.findMany({ where: { status: 'ATIVO' }, select: { id: true, nome: true }, orderBy: { nome: 'asc' } });
  return Promise.all(
    cs.map(async (x) => {
      const [i, c] = await Promise.all([indicador(x.id), lerConexao(x.id)]);
      return { corretorId: x.id, corretorNome: x.nome, ...i, modo: (c?.producaoDesde ? 'PRODUCAO' : 'TESTE') as 'PRODUCAO' | 'TESTE', ultimaConexaoEm: iso(c?.ultimaConexaoEm), desconectadaEm: iso(c?.desconectadaEm) };
    }),
  );
}

// ----------------------------------------------------------------------------- comandos do painel

/** Erros da conexão são mensagens para a pessoa, não falhas do servidor. */
async function comoResposta<T>(f: () => Promise<T>): Promise<T> {
  await exigirTabelas();
  try {
    return await f();
  } catch (e) {
    if (e instanceof ErroConexao) throw conflito(e.message, 'WHATSAPP_CONEXAO');
    throw e;
  }
}

export async function parearWhatsapp(corretorId: string, modo: 'qr' | 'codigo', telefone: string | null, usuario: Ator) {
  await comoResposta(() => conexoesWhatsapp.parear(corretorId, modo, telefone));
  await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_pareamento', entidade: 'integracao', entidadeId: 'WHATSAPP', titulo: `Conexão do WhatsApp iniciada (${modo === 'qr' ? 'QR Code' : 'código'})`, evento: 'conexao' });
  return situacaoWhatsapp(corretorId);
}

export async function cancelarPareamento(corretorId: string) {
  await conexoesWhatsapp.cancelarPareamento(corretorId);
  return situacaoWhatsapp(corretorId);
}

export async function reconectarWhatsapp(corretorId: string) {
  await comoResposta(() => conexoesWhatsapp.reconectar(corretorId));
  return situacaoWhatsapp(corretorId);
}

export async function desconectarWhatsapp(corretorId: string, usuario: Ator) {
  const { desvinculado } = await comoResposta(() => conexoesWhatsapp.desconectar(corretorId));
  await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_desconectado', entidade: 'integracao', entidadeId: 'WHATSAPP', titulo: 'WhatsApp desconectado pelo painel', evento: 'conexao' });
  return { ...(await situacaoWhatsapp(corretorId)), aviso: desvinculado ? null : 'A sessão foi apagada aqui, mas o celular pode continuar mostrando o aparelho "Dione CRM". Remova em WhatsApp > Aparelhos conectados.' };
}

// ----------------------------------------------------------------------------- avisos da conexão

const avisar = (nome: string, f: () => Promise<unknown>) => void f().catch((e) => console.error(`[whatsapp] ${nome}:`, safeError(e)));

/** Confirmação de um envio: do teste ou de uma mensagem de cliente. */
export async function registrarConfirmacao(corretorId: string, a: AvisoStatus) {
  if (await registrarStatusTeste(corretorId, a)) return;
  const erro = a.status === 'FALHOU' ? erroDoWhatsapp(a.codigo) : null;
  await processarStatus([
    { provedorMensagemId: a.mensagemId, referencia: null, status: a.status, em: new Date(), eventoId: `baileys:${a.mensagemId}:${a.status}`, ...(erro ? { erro: { codigo: erro.erroCodigo ?? 'FALHOU', mensagem: erro.erro ?? 'O WhatsApp recusou a mensagem.', escopo: erro.escopo } } : {}) },
  ]);
}

/** As mensagens que esperavam a conexão saem agora. */
async function liberarEspera(corretorId: string) {
  await getPrisma().tarefaFila.updateMany({ where: { corretorId, fila: { in: [FILA_WHATSAPP, FILA_SEGUNDA] }, status: 'PENDENTE', ultimoErro: { startsWith: ESPERA_CONEXAO } }, data: { disponivelEm: new Date() } });
  acordarFila(FILA_SEGUNDA);
  acordarFila(FILA_WHATSAPP);
}

async function aoConectar(corretorId: string, pareouAgora: boolean) {
  if (pareouAgora) {
    // Quem ainda não tinha forma de envio passa a usar este WhatsApp. Uma escolha do administrador não é trocada.
    const { config } = await lerIntegracao(corretorId, 'WHATSAPP');
    if (!config.provedor && !config.phoneNumberId) await salvarIntegracao(corretorId, 'WHATSAPP', { ativo: true, config: { provedor: 'baileys', bloqueio: null } });
    await registrarAtividade({ corretorId, tipo: 'WHATSAPP_CONECTADO', titulo: 'WhatsApp conectado', gravidade: 'SUCESSO', origem: 'SISTEMA', evento: 'conexao' });
  }
  await liberarEspera(corretorId);
}

async function aoCair(corretorId: string, q: { codigo: number | null; motivo: string; tecnico: string; definitivo: boolean }) {
  await registrarAtividade({ corretorId, tipo: 'WHATSAPP_QUEDA', titulo: q.definitivo ? 'WhatsApp desconectado' : 'Conexão do WhatsApp perdida: reconectando', descricao: q.motivo, gravidade: 'AVISO', origem: 'SISTEMA', tecnico: !q.definitivo, evento: 'conexao' });
  await registrarOcorrencia(getPrisma(), { corretorId, severidade: q.definitivo ? 'ERRO' : 'AVISO', categoria: 'WHATSAPP', codigo: 'CONEXAO_PERDIDA', mensagem: q.motivo, detalhes: { codigo: q.codigo, tecnico: q.tecnico, em: new Date().toISOString() } });
}

export const GANCHOS: Ganchos = {
  aoStatus: (id, a) => avisar('confirmação não registrada', () => registrarConfirmacao(id, a)),
  aoReceber: (id, m) => avisar('resposta não registrada', () => receberDaConexao(id, m)),
  aoConectar: (id, o) => avisar('conexão não registrada', () => aoConectar(id, o.pareouAgora)),
  aoCair: (id, q) => avisar('queda não registrada', () => aoCair(id, q)),
};

// ----------------------------------------------------------------------------- alertas de queda

const quando = (d: Date, fuso: string) => ({
  data: new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, dateStyle: 'short' }).format(d),
  horario: new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d),
});

async function destinatarios(corretorId: string) {
  const db = getPrisma();
  const [corretora, admins] = await Promise.all([
    db.usuario.findMany({ where: { ativo: true, papel: 'CORRETOR', acessos: { some: { corretorId } } }, select: { email: true } }),
    db.usuario.findMany({ where: { ativo: true, papel: 'ADMIN' }, select: { email: true } }),
  ]);
  const dela = new Set(corretora.map((u) => u.email.toLowerCase()));
  return { corretora: [...dela], equipe: [...new Set([...admins.map((u) => u.email), ...AMBIENTE.alertaEmails].map((e) => e.toLowerCase()))].filter((e) => !dela.has(e)) };
}

/** Leva direto à tela de conexão; sem sessão aberta, o painel pede o login antes. */
const linkPainel = (corretorId: string | null) => (AMBIENTE.painelUrl ? `${AMBIENTE.painelUrl}${corretorId ? `/ver-como/${corretorId}` : ''}/whatsapp` : null);

async function enviarEmails(corretorId: string, chave: string, montar: (paraEquipe: boolean) => { assunto: string; titulo: string; paragrafos: string[]; botao: string }) {
  if (!emailConfigurado()) return;
  const d = await destinatarios(corretorId);
  for (const [lista, equipe] of [[d.corretora, false], [d.equipe, true]] as const) {
    const { botao, ...m } = montar(equipe);
    const url = linkPainel(equipe ? corretorId : null);
    for (const para of lista) await enfileirarEmail(corretorId, chave, montarEmail({ para, ...m, botao: url ? { texto: botao, url } : null }));
  }
}

async function avisarQueda(corretorId: string, desde: Date, motivo: string | null) {
  const c = await getPrisma().corretor.findUniqueOrThrow({ where: { id: corretorId }, select: { nome: true, fusoHorario: true } });
  const { data, horario } = quando(desde, c.fusoHorario);
  await enviarEmails(corretorId, `wa-queda:${desde.toISOString()}`, (equipe) =>
    equipe
      ? {
          assunto: `⚠️ O WhatsApp de ${c.nome} foi desconectado`,
          titulo: `WhatsApp de ${c.nome} desconectado`,
          paragrafos: [`O WhatsApp de ${c.nome} foi desconectado do sistema em ${data}, às ${horario}.`, ...(motivo ? [`Motivo: ${motivo}`] : []), 'As mensagens automáticas aos novos leads aguardam na fila e saem quando a conexão voltar. Se for preciso conectar de novo, quem tem o celular em mãos deve abrir "Meu WhatsApp" no painel.'],
          botao: 'Abrir a tela de conexão',
        }
      : {
          assunto: '⚠️ Seu WhatsApp foi desconectado',
          titulo: `Olá, ${c.nome.split(/\s+/)[0]}!`,
          paragrafos: [
            `Identificamos que seu WhatsApp foi desconectado do sistema em ${data}, às ${horario}.`,
            'Enquanto estiver desconectado, o envio automático de mensagens aos novos leads ficará temporariamente interrompido.',
            'Para restabelecer a conexão, acesse seu painel e selecione a opção “Meu WhatsApp”.',
          ],
          botao: 'Reconectar meu WhatsApp',
        },
  );
  const mensagem = `Desconectado desde ${data}, às ${horario}. ${motivo ?? ''} As mensagens automáticas aguardam na fila.`.replace(/\s+/g, ' ');
  await registrarAtividade({ corretorId, tipo: 'WHATSAPP_DESCONECTADO', titulo: 'WhatsApp desconectado há mais de 2 minutos', descricao: mensagem, gravidade: 'ERRO', origem: 'SISTEMA', evento: 'conexao' });
  await notificar({ corretorId, tipo: 'INTERVENCAO_NECESSARIA', titulo: 'WhatsApp desconectado', mensagem: `${mensagem} Abra "Meu WhatsApp" para reconectar.`, severidade: 'ERRO', chave: `wa-queda:${corretorId}:${desde.toISOString()}` });
  await notificarTelegram(corretorId, 'ERRO', `⚠️ WhatsApp de ${c.nome} desconectado. ${mensagem}`);
}

async function avisarRetorno(corretorId: string, desde: Date, voltou: Date) {
  const c = await getPrisma().corretor.findUniqueOrThrow({ where: { id: corretorId }, select: { nome: true, fusoHorario: true } });
  const { data, horario } = quando(voltou, c.fusoHorario);
  await enviarEmails(corretorId, `wa-volta:${desde.toISOString()}`, (equipe) => ({
    assunto: equipe ? `✅ O WhatsApp de ${c.nome} voltou a funcionar` : '✅ Seu WhatsApp foi reconectado',
    titulo: equipe ? `WhatsApp de ${c.nome} reconectado` : `Olá, ${c.nome.split(/\s+/)[0]}!`,
    paragrafos: [`${equipe ? `O WhatsApp de ${c.nome}` : 'Seu WhatsApp'} está conectado ao sistema desde ${data}, às ${horario}.`, 'As mensagens que aguardavam na fila voltaram a ser processadas. Nenhuma ação é necessária.'],
    botao: 'Abrir o painel',
  }));
  await registrarAtividade({ corretorId, tipo: 'WHATSAPP_CONECTADO', titulo: 'Conexão do WhatsApp restabelecida', descricao: `Conectado desde ${data}, às ${horario}.`, gravidade: 'SUCESSO', origem: 'SISTEMA', evento: 'conexao' });
  await notificar({ corretorId, tipo: 'SISTEMA', titulo: 'WhatsApp reconectado', mensagem: `Conectado desde ${data}, às ${horario}.`, chave: `wa-volta:${corretorId}:${desde.toISOString()}` });
  await notificarTelegram(corretorId, 'ERRO', `✅ WhatsApp de ${c.nome} reconectado.`);
}

/** Um alerta por queda e um aviso por retorno, mesmo com vários servidores: quem muda a linha no banco é quem avisa. */
export async function verificarQuedas(agora = new Date()) {
  if (!(await tabelasProntas())) return;
  const db = getPrisma();
  const quedas = await db.conexaoWhatsapp.findMany({ where: { estado: { in: ['RECONECTANDO', 'DESCONECTADO'] }, alertaEm: null, desconectadaEm: { lte: new Date(agora.getTime() - ALERTA_MS) } } });
  for (const q of quedas) {
    const { count } = await db.conexaoWhatsapp.updateMany({ where: { corretorId: q.corretorId, alertaEm: null, desconectadaEm: q.desconectadaEm, estado: { in: ['RECONECTANDO', 'DESCONECTADO'] } }, data: { alertaEm: agora, estado: 'DESCONECTADO' } });
    if (!count) continue;
    publicar({ tipo: 'conexao', corretorId: q.corretorId });
    await avisarQueda(q.corretorId, q.desconectadaEm!, q.motivo);
  }
  const voltas = await db.conexaoWhatsapp.findMany({ where: { estado: 'CONECTADO', desconectadaEm: { not: null }, conectadaEm: { lte: new Date(agora.getTime() - ESTAVEL_MS) }, leaseAte: { gt: agora } } });
  for (const v of voltas) {
    const { count } = await db.conexaoWhatsapp.updateMany({ where: { corretorId: v.corretorId, estado: 'CONECTADO', desconectadaEm: v.desconectadaEm, conectadaEm: v.conectadaEm }, data: { desconectadaEm: null, alertaEm: null } });
    if (count && v.alertaEm) await avisarRetorno(v.corretorId, v.desconectadaEm!, v.conectadaEm!);
  }
}

// ----------------------------------------------------------------------------- vida

let monitor: NodeJS.Timeout | null = null;
let limpeza: NodeJS.Timeout | null = null;
let verificando: Promise<void> | null = null;

export function iniciarConexoesWhatsapp() {
  conexoesWhatsapp.ganchos = GANCHOS;
  conexoesWhatsapp.iniciar();
  monitor = setInterval(() => {
    verificando ??= verificarQuedas()
      .catch((e) => console.error('[whatsapp] monitor de quedas:', safeError(e)))
      .finally(() => (verificando = null));
  }, MONITOR_MS);
  limpeza = setInterval(() => void tabelasProntas().then((ok) => (ok ? apagarEnviadasAntigas() : undefined)).catch(() => undefined), 12 * 3600_000);
}

export async function encerrarConexoesWhatsapp() {
  if (monitor) clearInterval(monitor);
  if (limpeza) clearInterval(limpeza);
  await verificando;
  await conexoesWhatsapp.encerrar();
}
