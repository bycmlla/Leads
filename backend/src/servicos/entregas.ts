/**
 * Avisos de entrega (webhook ou conexão do WhatsApp): enviada, entregue, lida ou falhou. Igual para qualquer provedor.
 *
 *  • Idempotente pelo id do evento: o provedor reenvia o aviso quando não recebe 200.
 *  • O status só avança: avisos podem chegar fora de ordem.
 *  • Resolve o envio sem resposta (INCERTO): o aviso traz o id da mensagem no CRM, então a confirmação chega mesmo que
 *    a resposta da API tenha se perdido.
 *  • A segunda mensagem do contato tem o próprio id e o próprio status: não mexe no da primeira.
 *  • Falha avisada depois do envio também tem consequência: conta bloqueada suspende o automático e a corretora assume.
 */
import { getPrisma } from '../db/client';
import { registrarConsumoWhatsapp } from '../db/repositorio';
import { diaUtc } from '../lib/time';
import { publicar } from '../servidor/eventos';
import { semTemplate, type EventoStatus, type IdProvedor } from '../whatsapp/provedores';
import { avisarFalha, concluirPrimeiroContato, passarParaCorretora } from './contato';
import { avisarFalhaDaSegunda } from './segunda-mensagem';
import { liberarSegunda, registrarBloqueio } from './whatsapp';

const ORDEM = ['PENDENTE', 'ENFILEIRADA', 'ENVIADA', 'ENTREGUE', 'LIDA'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function processarStatus(eventos: EventoStatus[]): Promise<number> {
  let n = 0;
  for (const e of eventos) if (await registrarStatus(e)) n++;
  return n;
}

async function registrarStatus(e: EventoStatus): Promise<boolean> {
  const db = getPrisma();
  const m =
    (await db.mensagemWhatsapp.findUnique({ where: { provedorMensagemId: e.provedorMensagemId }, include: { lead: true } })) ??
    (e.referencia && UUID.test(e.referencia) ? await db.mensagemWhatsapp.findFirst({ where: { id: e.referencia, direcao: 'SAIDA', provedorMensagemId: null }, include: { lead: true } }) : null);
  if (!m) return registrarStatusDaSegunda(e);

  const r = await db.$transaction(async (tx) => {
    // Trava a linha: o aviso pode chegar no mesmo instante em que o envio grava o resultado.
    await tx.$executeRaw`SELECT 1 FROM "mensagens_whatsapp" WHERE "id" = ${m.id}::uuid FOR UPDATE`;
    const { count } = await tx.statusMensagemHistorico.createMany({
      data: [{ mensagemId: m.id, status: e.status, provedorEventoId: e.eventoId.slice(0, 160), ocorridoEm: e.em, detalhe: { origem: 'webhook', ...(e.erro ? { erro: { ...e.erro } } : {}) } }],
      skipDuplicates: true,
    });
    if (!count) return null;
    const atual = await tx.mensagemWhatsapp.findUniqueOrThrow({ where: { id: m.id }, select: { status: true, erroCodigo: true, enviadaEm: true, provedor: true } });
    const falhou = e.status === 'FALHOU';
    const entregue = atual.status === 'ENTREGUE' || atual.status === 'LIDA';
    // Já resolvida pela corretora (enviou ou vai enviar pelo celular): uma falha atrasada da API não muda isso.
    const avanca = falhou ? !entregue && atual.status !== 'FALHOU' && atual.provedor !== 'assistido' : ORDEM.indexOf(e.status) > ORDEM.indexOf(atual.status);
    await tx.mensagemWhatsapp.update({
      where: { id: m.id },
      data: {
        provedorMensagemId: e.provedorMensagemId,
        ...(e.status === 'ENTREGUE' ? { entregueEm: e.em } : {}),
        ...(e.status === 'LIDA' ? { lidaEm: e.em } : {}),
        ...(avanca ? { status: e.status, ...(falhou ? { erroCodigo: e.erro?.codigo.slice(0, 40) ?? null, erroMensagem: e.erro?.mensagem.slice(0, 1000) ?? null } : { erroCodigo: null, erroMensagem: null, enviadaEm: atual.enviadaEm ?? e.em }) } : {}),
      },
    });
    return { avanca, eraIncerto: atual.status === 'FALHOU' && atual.erroCodigo === 'INCERTO' };
  });
  if (!r) return false;

  const recuperada = r.eraIncerto && r.avanca;
  const inc = { ...(e.status === 'ENTREGUE' ? { entregues: 1 } : e.status === 'LIDA' ? { lidas: 1 } : e.status === 'FALHOU' ? { falhas: 1 } : {}), ...(recuperada ? { enviadas: 1 } : {}) };
  if (Object.keys(inc).length) await registrarConsumoWhatsapp(db, m.corretorId, diaUtc(e.em), inc, 'TOTAL', m.provedor);

  if (recuperada && m.lead) await concluirPrimeiroContato(m, m.lead, { como: 'confirmação recebida depois pelo aviso de entrega', autor: 'Robô', semTemplate: semTemplate(m.provedor as IdProvedor) });
  // A primeira ficou sem resposta e agora se sabe que chegou: a segunda, que esperava por isso, pode sair.
  if (recuperada && m.segundaTexto) await liberarSegunda(m);
  if (e.status === 'FALHOU' && r.avanca) {
    const { codigo, mensagem, escopo } = e.erro ?? { codigo: 'FALHOU', mensagem: 'sem motivo informado', escopo: undefined };
    if (escopo === 'conta') await registrarBloqueio(m.corretorId, codigo, mensagem);
    if (m.lead) await (escopo ? passarParaCorretora(m, m.lead.id, `código ${codigo}: ${mensagem}`) : avisarFalha(m, m.lead, mensagem));
  }
  publicar({ tipo: 'lead', corretorId: m.corretorId });
  return true;
}

/** Aviso da segunda mensagem do primeiro contato. Mesmas regras: uma vez por aviso, e o status só avança. */
async function registrarStatusDaSegunda(e: EventoStatus): Promise<boolean> {
  const db = getPrisma();
  const m = await db.mensagemWhatsapp.findUnique({ where: { segundaProvedorId: e.provedorMensagemId }, include: { lead: { select: { nome: true } } } });
  if (!m) return false;
  const falhou = e.status === 'FALHOU';
  const erro = e.erro?.mensagem.slice(0, 1000) ?? 'sem motivo informado';
  const avancou = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "mensagens_whatsapp" WHERE "id" = ${m.id}::uuid FOR UPDATE`;
    const { count } = await tx.statusMensagemHistorico.createMany({
      data: [{ mensagemId: m.id, status: e.status, provedorEventoId: e.eventoId.slice(0, 160), ocorridoEm: e.em, detalhe: { etapa: 2, origem: 'webhook', ...(e.erro ? { erro: { ...e.erro } } : {}) } }],
      skipDuplicates: true,
    });
    if (!count) return null;
    const atual = await tx.mensagemWhatsapp.findUniqueOrThrow({ where: { id: m.id }, select: { segundaStatus: true, segundaEnviadaEm: true } });
    const status = atual.segundaStatus ?? 'PENDENTE';
    if (falhou ? ['ENTREGUE', 'LIDA', 'FALHOU'].includes(status) : ORDEM.indexOf(e.status) <= ORDEM.indexOf(status)) return false;
    await tx.mensagemWhatsapp.update({
      where: { id: m.id },
      data: {
        segundaStatus: e.status,
        segundaErroCodigo: falhou ? (e.erro?.codigo.slice(0, 40) ?? null) : null,
        segundaErro: falhou ? erro : null,
        ...(falhou ? {} : { segundaEnviadaEm: atual.segundaEnviadaEm ?? e.em }),
      },
    });
    return true;
  });
  if (avancou === null) return false;
  if (falhou && avancou) {
    if (e.erro?.escopo === 'conta') await registrarBloqueio(m.corretorId, e.erro.codigo, erro);
    await avisarFalhaDaSegunda(m, erro);
  }
  publicar({ tipo: 'lead', corretorId: m.corretorId });
  return true;
}
