/**
 * Segunda etapa do primeiro contato: o link do empreendimento, em uma mensagem própria, logo depois da apresentação.
 *
 *   • É agendada na reserva da primeira (whatsapp.ts) e só sai depois que o WhatsApp aceitou a primeira.
 *   • Falha entre as duas: só esta é retomada, nunca a primeira. Cada uma é reservada no banco antes de sair.
 *   • Sem resposta do WhatsApp: resultado incerto, NÃO reenvia; o aviso de entrega resolve depois (entregas.ts).
 *   • Faz parte do mesmo contato: não conta outra vez no limite do dia e segue quem liberou a primeira (o modo produção
 *     ou a pessoa que clicou em enviar).
 */
import { AdiarTarefa } from '../automacao/filas';
import { getPrisma } from '../db/client';
import type { TarefaReservada } from '../db/repositorio';
import type { MensagemWhatsapp } from '../generated/prisma/client';
import { publicar } from '../servidor/eventos';
import { provedorDoCorretor, type ResultadoEnvio } from '../whatsapp/provedores';
import { producaoDesde } from '../whatsapp/trava';
import { notificar, registrarAtividade, registrarInteracao } from './atividades';
import { envioLigado, exigirConexao, ESPERA_CONEXAO, TOLERANCIA_PLANTAO_MS, VALIDADE_PRIMEIRO_CONTATO_MS } from './leads';
import { textosDeAgora } from './mensagens';
import { situacaoCorretor } from './situacao';
import { notificarTelegram } from './telegram';
import { contaSuspensa, pediuParaParar, registrarBloqueio } from './whatsapp';

const ACEITAS = ['ENVIADA', 'ENTREGUE', 'LIDA'] as const;
const aceita = (s: string) => (ACEITAS as readonly string[]).includes(s);

export async function enviarSegundaMensagem(t: TarefaReservada): Promise<Record<string, unknown>> {
  const db = getPrisma();
  const { mensagemId, porPessoa } = t.payload as { mensagemId: string; porPessoa?: boolean };
  const m = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: mensagemId }, include: { lead: true, modelo: true } });
  const { corretorId, lead } = m;
  if (!m.segundaTexto || !lead) return { ignorada: 'mensagem única' };
  if (m.segundaStatus === 'ENFILEIRADA') return semConfirmacao(m, 'O servidor reiniciou durante o envio da segunda mensagem e não há confirmação do WhatsApp.');
  if (m.segundaStatus !== 'PENDENTE') return { ignorada: `segunda mensagem já está ${m.segundaStatus}` };

  const idade = Date.now() - (m.enviadaEm ?? m.atualizadoEm).getTime();
  if (!aceita(m.status)) {
    // A primeira ainda pode ser confirmada: em andamento, de volta à fila ou sem resposta do WhatsApp.
    const aguarda = m.provedor !== 'assistido' && (m.status === 'PENDENTE' || m.status === 'ENFILEIRADA' || (m.status === 'FALHOU' && m.erroCodigo === 'INCERTO'));
    if (!aguarda) return { ignorada: 'a primeira mensagem não foi enviada' };
    if (idade > VALIDADE_PRIMEIRO_CONTATO_MS) return cancelar(m, 'a primeira mensagem ficou sem confirmação.');
    throw new AdiarTarefa('Aguardando a confirmação da primeira mensagem.', Math.min(Math.max(idade / 2, 30_000), 30 * 60_000));
  }
  if (idade > VALIDADE_PRIMEIRO_CONTATO_MS) return cancelar(m, 'passaram mais de 24 h desde a primeira.');
  if (lead.status === 'DESCARTADO') return cancelar(m, 'o lead foi descartado no Portal GO.');
  if (await pediuParaParar(corretorId, m.telefone)) return cancelar(m, 'o cliente pediu para não receber mensagens.');
  if (!porPessoa) {
    if (!(await producaoDesde(corretorId))) return cancelar(m, 'modo de teste ativo.');
    if (!(await envioLigado(corretorId))) throw new AdiarTarefa('Envio automático desligado no momento.', 5 * 60_000);
    const s = await situacaoCorretor(corretorId);
    // Logo depois da primeira ela é a continuação do contato; se esperou muito, respeita o plantão.
    if (s.motivoPausa && idade > TOLERANCIA_PLANTAO_MS) throw new AdiarTarefa(`Envio em espera: ${s.motivoPausa}`, 5 * 60_000);
  }
  const p = await provedorDoCorretor(corretorId);
  if (!p?.semTemplate) return cancelar(m, 'a forma de envio do WhatsApp mudou em Conexões.');
  await exigirConexao(corretorId);
  const suspensa = await contaSuspensa(corretorId);
  if (suspensa) throw new AdiarTarefa(`Conta do WhatsApp suspensa (código ${suspensa.codigo}).`, 30 * 60_000);

  const texto = (await textosDeAgora(db, m)).segunda!;
  const preparo = await p.preparar({ referencia: m.id, telefone: m.telefone, texto, modelo: null, imagens: [], imagemLocal: null, porPessoa });
  let r: ResultadoEnvio;
  if ('recusa' in preparo) r = preparo.recusa;
  else {
    const reserva = await db.mensagemWhatsapp.updateMany({
      where: { id: m.id, segundaStatus: 'PENDENTE', status: { in: [...ACEITAS] } },
      data: { segundaStatus: 'ENFILEIRADA', segundaTexto: texto, segundaProvedorId: preparo.mensagemId ?? null },
    });
    if (!reserva.count) return { ignorada: 'segunda mensagem já processada' };
    r = await preparo.enviar();
  }

  if (r.ok) {
    const agora = new Date();
    // O aviso de entrega pode chegar antes desta linha: o status dele, mais avançado, não é rebaixado.
    await db.mensagemWhatsapp.updateMany({ where: { id: m.id, segundaStatus: 'ENFILEIRADA' }, data: { segundaStatus: 'ENVIADA' } });
    await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { segundaEnviadaEm: agora, segundaErroCodigo: null, segundaErro: null } });
    await db.statusMensagemHistorico.create({ data: { mensagemId: m.id, status: 'ENVIADA', ocorridoEm: agora, detalhe: { etapa: 2, origem: 'api', provedor: p.id } } });
    await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao: 'Segunda mensagem enviada pelo WhatsApp', autor: 'Robô' });
    publicar({ tipo: 'lead', corretorId });
    return { provedorMensagemId: r.provedorMensagemId };
  }

  const erro = r.erro ?? 'erro desconhecido';
  if (r.erroCodigo === 'INCERTO') return semConfirmacao(m, 'O WhatsApp não confirmou a segunda mensagem a tempo.');
  // Daqui em diante é certo que ela não chegou ao cliente.
  const devolver = () => db.mensagemWhatsapp.updateMany({ where: { id: m.id, segundaStatus: 'ENFILEIRADA' }, data: { segundaStatus: 'PENDENTE', segundaProvedorId: null } });
  if (r.erroCodigo === 'BLOQUEADO') {
    await devolver();
    return cancelar(m, erro);
  }
  if (r.erroCodigo === 'DESCONECTADO') {
    await devolver();
    throw new AdiarTarefa(`${ESPERA_CONEXAO}: a segunda mensagem continua na fila.`, 60_000);
  }
  if (r.temporario && t.tentativas < t.max_tentativas) {
    await devolver();
    throw new Error(erro);
  }
  if (r.escopo === 'conta') await registrarBloqueio(corretorId, r.erroCodigo ?? 'CONTA', erro);
  return falhar(m, r.erroCodigo ?? 'ERRO', erro);
}

async function cancelar(m: MensagemWhatsapp, motivo: string) {
  const db = getPrisma();
  const { count } = await db.mensagemWhatsapp.updateMany({ where: { id: m.id, segundaStatus: 'PENDENTE' }, data: { segundaStatus: 'CANCELADA', segundaErro: `Não enviada: ${motivo}` } });
  if (count) await registrarInteracao(db, { leadId: m.leadId!, corretorId: m.corretorId, tipo: 'MENSAGEM', descricao: `Segunda mensagem não enviada: ${motivo}`, autor: 'Robô' });
  publicar({ tipo: 'lead', corretorId: m.corretorId });
  return { cancelada: motivo };
}

const semConfirmacao = (m: MensagemWhatsapp, erro: string) => falhar(m, 'INCERTO', `${erro} Confira a conversa antes de reenviar.`);

/** A primeira chegou, esta não (ou não se sabe): fica registrado e a corretora é avisada, porque nada é reenviado sozinho. */
async function falhar(m: MensagemWhatsapp & { lead?: { nome: string | null } | null }, codigo: string, erro: string) {
  const db = getPrisma();
  const { corretorId } = m;
  const { count } = await db.mensagemWhatsapp.updateMany({ where: { id: m.id, segundaStatus: { in: ['PENDENTE', 'ENFILEIRADA'] } }, data: { segundaStatus: 'FALHOU', segundaErroCodigo: codigo.slice(0, 40), segundaErro: erro.slice(0, 1000) } });
  if (!count) return { ignorada: 'confirmada pelo aviso de entrega' };
  await avisarFalhaDaSegunda(m, erro);
  publicar({ tipo: 'lead', corretorId });
  return { falhou: erro };
}

export async function avisarFalhaDaSegunda(m: { id: string; corretorId: string; leadId: string | null; lead?: { nome: string | null } | null }, erro: string) {
  if (!m.leadId) return;
  const { corretorId, leadId } = m;
  const quem = m.lead?.nome ?? 'cliente';
  await registrarInteracao(getPrisma(), { leadId, corretorId, tipo: 'MENSAGEM', descricao: `A primeira mensagem foi enviada, mas a segunda não foi confirmada: ${erro}`, autor: 'Robô' });
  await registrarAtividade({ corretorId, tipo: 'MENSAGEM_FALHOU', titulo: 'Segunda mensagem não confirmada', descricao: `${quem}: ${erro}`, gravidade: 'AVISO', origem: 'ROBO', leadId, evento: 'lead' });
  await notificar({ corretorId, tipo: 'ERRO', titulo: 'Segunda mensagem não confirmada', mensagem: `${quem} recebeu a apresentação, mas o envio da mensagem com o link não foi confirmado. Confira a conversa.`, severidade: 'AVISO', chave: `segunda-falhou:${m.id}`, referencia: { tipo: 'lead', id: leadId } });
  await notificarTelegram(corretorId, 'ERRO', `⚠️ ${quem} recebeu a apresentação, mas o envio da mensagem com o link não foi confirmado. Confira a conversa.`);
}
