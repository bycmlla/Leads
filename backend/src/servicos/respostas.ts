/**
 * Respostas dos clientes recebidas pelo webhook do provedor oficial ou pela conexão do WhatsApp da corretora.
 *
 * O sistema só avisa: quem continua a conversa é a corretora. Nada é respondido automaticamente. Pela conexão da
 * corretora (conta pessoal) o texto nunca é guardado: fica só o fato de o cliente ter respondido ou pedido para parar.
 * Idempotente pelo id da mensagem (o provedor reenvia o webhook quando não recebe 200).
 */
import type { Prisma } from '../generated/prisma/client';
import { getPrisma } from '../db/client';
import { normalizarTelefone, variantesTelefone } from '../db/normalize';
import { registrarConsumoWhatsapp } from '../db/repositorio';
import { diaUtc } from '../lib/time';
import { publicar } from '../servidor/eventos';
import type { IdProvedor, RespostaRecebida } from '../whatsapp/provedores';
import { notificar, registrarAtividade, registrarInteracao } from './atividades';
import { notificarTelegram } from './telegram';
import { PEDIDO_PARAR } from './whatsapp';

/** Onde fica, na configuração do corretor, o identificador do número em cada provedor. */
const CAMINHO_CONTA: Partial<Record<IdProvedor, string[]>> = { meta: ['phoneNumberId'], '360dialog': ['phoneNumberId360'] };

export async function processarRespostas(respostas: RespostaRecebida[], provedor: IdProvedor = 'meta'): Promise<number> {
  const path = CAMINHO_CONTA[provedor];
  if (!path) return 0;
  let n = 0;
  for (const r of respostas) {
    const integ = await getPrisma().integracaoCorretor.findFirst({ where: { tipo: 'WHATSAPP', config: { path, equals: r.conta } }, select: { corretorId: true } });
    if (integ && (await receber(integ.corretorId, r, provedor))) n++;
  }
  return n;
}

const SEM_TEXTO = 'O cliente respondeu no WhatsApp. A conversa continua no celular da corretora.';

/** Só interessa quem já recebeu mensagem do sistema: as outras conversas são pessoais e não deixam nenhum registro. */
export async function receberDaConexao(corretorId: string, m: { mensagemId: string; de: string; em: Date; texto: string }): Promise<boolean> {
  const telefone = normalizarTelefone(m.de);
  if (!telefone) return false;
  const db = getPrisma();
  const onde = { corretorId, telefone: { in: variantesTelefone(telefone) } };
  if (!(await db.mensagemWhatsapp.findFirst({ where: { ...onde, direcao: 'SAIDA', leadId: { not: null }, enviadaEm: { not: null } }, select: { id: true } }))) return false;
  const texto = PEDIDO_PARAR.test(m.texto.trim()) ? 'PARAR' : SEM_TEXTO;
  // Basta a primeira de cada tipo: as seguintes são a conversa da corretora com o cliente.
  if (await db.mensagemWhatsapp.findFirst({ where: { ...onde, direcao: 'ENTRADA', provedor: 'baileys', conteudo: texto }, select: { id: true } })) return false;
  return receber(corretorId, { conta: '', mensagemId: m.mensagemId, de: telefone, em: m.em, texto }, 'baileys');
}

async function receber(corretorId: string, r: RespostaRecebida, provedor: IdProvedor): Promise<boolean> {
  const telefone = normalizarTelefone(`+${r.de.replace(/\D/g, '')}`);
  if (!telefone) return false;
  const { texto, em } = r;
  const db = getPrisma();
  const telefones = variantesTelefone(telefone);
  // Vários clientes com o mesmo telefone: a resposta é de quem recebeu a última mensagem.
  const ultima = await db.mensagemWhatsapp.findFirst({ where: { corretorId, direcao: 'SAIDA', telefone: { in: telefones }, leadId: { not: null }, enviadaEm: { not: null } }, orderBy: { enviadaEm: 'desc' }, select: { lead: true } });
  const lead = ultima?.lead ?? (await db.lead.findFirst({ where: { corretorId, telefone: { in: telefones } }, orderBy: { detectadoEm: 'desc' } }));
  const parar = PEDIDO_PARAR.test(texto.trim());

  const nova = await db.$transaction(async (tx: Prisma.TransactionClient) => {
    const { count } = await tx.mensagemWhatsapp.createMany({
      data: [{ corretorId, leadId: lead?.id ?? null, direcao: 'ENTRADA', telefone: lead?.telefone ?? telefone, conteudo: texto, provedor, provedorMensagemId: r.mensagemId.slice(0, 160), status: 'RECEBIDA', recebidaEm: em }],
      skipDuplicates: true,
    });
    if (!count) return false;
    if (lead) {
      await registrarInteracao(tx, { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao: parar ? 'O cliente pediu para não receber mensagens automáticas' : provedor === 'baileys' ? texto : `Cliente respondeu: ${texto.slice(0, 300)}`, autor: lead.nome, em });
      // Só avança quem ainda não estava em atendimento.
      await tx.lead.updateMany({ where: { id: lead.id, etapa: { in: ['NOVO', 'AGUARDANDO_CONTATO'] } }, data: { etapa: 'CONTATADO' } });
    }
    return true;
  });
  if (!nova) return false;

  const quem = lead?.nome ?? telefone;
  await registrarConsumoWhatsapp(db, corretorId, diaUtc(em), { recebidas: 1 }, 'TOTAL', provedor);
  await registrarAtividade({ corretorId, tipo: 'RESPOSTA_CLIENTE', titulo: 'Cliente respondeu', descricao: quem, gravidade: 'SUCESSO', origem: 'SISTEMA', leadId: lead?.id, evento: 'lead' });
  await notificar({ corretorId, tipo: 'SISTEMA', titulo: `${quem} respondeu no WhatsApp`, mensagem: texto.slice(0, 200), chave: `resposta:${r.mensagemId}`.slice(0, 190), ...(lead ? { referencia: { tipo: 'lead', id: lead.id } } : {}) });
  await notificarTelegram(corretorId, 'RESPOSTA_CLIENTE', `💬 ${quem} respondeu:\n${texto.slice(0, 500)}`);
  publicar({ tipo: 'lead', corretorId });
  return true;
}
