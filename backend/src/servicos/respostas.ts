/**
 * Respostas dos clientes recebidas pelo webhook oficial da Meta (campo `messages`).
 *
 * O sistema só guarda e avisa: quem continua a conversa é a corretora. Nada é respondido automaticamente.
 * Idempotente pelo id da mensagem (a Meta reenvia o webhook quando não recebe 200).
 */
import type { Prisma } from '../generated/prisma/client';
import { getPrisma } from '../db/client';
import { normalizarTelefone, variantesTelefone } from '../db/normalize';
import { registrarConsumoWhatsapp } from '../db/repositorio';
import { diaUtc } from '../lib/time';
import { publicar } from '../servidor/eventos';
import { notificar, registrarAtividade } from './atividades';
import { registrarInteracao } from './leads';
import { notificarTelegram } from './telegram';
import { PEDIDO_PARAR } from './whatsapp';

interface MensagemMeta {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  [tipo: string]: unknown;
}

const ROTULO: Record<string, string> = { image: 'Imagem', audio: 'Áudio', video: 'Vídeo', document: 'Documento', sticker: 'Figurinha', location: 'Localização', contacts: 'Contato', reaction: 'Reação' };

function textoDe(m: MensagemMeta): string {
  const t = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title;
  if (t) return t.slice(0, 4000);
  const legenda = (m[m.type ?? ''] as { caption?: string } | undefined)?.caption;
  return `[${ROTULO[m.type ?? ''] ?? 'Mensagem não suportada'}]${legenda ? ` ${legenda.slice(0, 3000)}` : ''}`;
}

export async function processarRespostas(corpo: unknown): Promise<number> {
  const db = getPrisma();
  let n = 0;
  type Valor = { metadata?: { phone_number_id?: string }; messages?: MensagemMeta[] };
  const entradas = (corpo as { entry?: { changes?: { value?: Valor }[] }[] })?.entry ?? [];
  for (const e of entradas)
    for (const c of e.changes ?? []) {
      const numero = c.value?.metadata?.phone_number_id;
      if (!numero || !c.value?.messages?.length) continue;
      const integ = await db.integracaoCorretor.findFirst({ where: { tipo: 'WHATSAPP', config: { path: ['phoneNumberId'], equals: numero } }, select: { corretorId: true } });
      if (!integ) continue;
      for (const m of c.value.messages) if (await receber(integ.corretorId, m)) n++;
    }
  return n;
}

async function receber(corretorId: string, m: MensagemMeta): Promise<boolean> {
  const telefone = normalizarTelefone(m.from ? `+${m.from.replace(/\D/g, '')}` : null);
  if (!m.id || !telefone) return false;
  const db = getPrisma();
  const texto = textoDe(m);
  const em = new Date(Number(m.timestamp ?? Date.now() / 1000) * 1000);
  const telefones = variantesTelefone(telefone);
  // Vários clientes com o mesmo telefone: a resposta é de quem recebeu a última mensagem.
  const ultima = await db.mensagemWhatsapp.findFirst({ where: { corretorId, direcao: 'SAIDA', telefone: { in: telefones }, leadId: { not: null }, enviadaEm: { not: null } }, orderBy: { enviadaEm: 'desc' }, select: { lead: true } });
  const lead = ultima?.lead ?? (await db.lead.findFirst({ where: { corretorId, telefone: { in: telefones } }, orderBy: { detectadoEm: 'desc' } }));
  const parar = PEDIDO_PARAR.test(texto.trim());

  const nova = await db.$transaction(async (tx: Prisma.TransactionClient) => {
    const { count } = await tx.mensagemWhatsapp.createMany({
      data: [{ corretorId, leadId: lead?.id ?? null, direcao: 'ENTRADA', telefone: lead?.telefone ?? telefone, conteudo: texto, provedorMensagemId: m.id!.slice(0, 160), status: 'RECEBIDA', recebidaEm: em }],
      skipDuplicates: true,
    });
    if (!count) return false;
    if (lead) {
      await registrarInteracao(tx, { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao: parar ? 'O cliente pediu para não receber mensagens automáticas' : `Cliente respondeu: ${texto.slice(0, 300)}`, autor: lead.nome, em });
      // Só avança quem ainda não estava em atendimento.
      await tx.lead.updateMany({ where: { id: lead.id, etapa: { in: ['NOVO', 'AGUARDANDO_CONTATO'] } }, data: { etapa: 'CONTATADO' } });
    }
    return true;
  });
  if (!nova) return false;

  const quem = lead?.nome ?? telefone;
  await registrarConsumoWhatsapp(db, corretorId, diaUtc(em), { recebidas: 1 });
  await registrarAtividade({ corretorId, tipo: 'RESPOSTA_CLIENTE', titulo: 'Cliente respondeu', descricao: quem, gravidade: 'SUCESSO', origem: 'SISTEMA', leadId: lead?.id, evento: 'lead' });
  await notificar({ corretorId, tipo: 'SISTEMA', titulo: `${quem} respondeu no WhatsApp`, mensagem: texto.slice(0, 200), chave: `resposta:${m.id}`.slice(0, 190), ...(lead ? { referencia: { tipo: 'lead', id: lead.id } } : {}) });
  await notificarTelegram(corretorId, 'RESPOSTA_CLIENTE', `💬 ${quem} respondeu:\n${texto.slice(0, 500)}`);
  publicar({ tipo: 'lead', corretorId });
  return true;
}
