/**
 * Leads descartados no Portal GO. O descarte é feito no portal (por quem atende) e aqui só é espelhado: status
 * DESCARTADO, com o motivo e a data no histórico de fases. O lead continua na lista, com o motivo à vista, e não
 * recebe mensagem automática.
 */
import { getPrisma } from '../db/client';
import { publicar } from '../servidor/eventos';
import { registrarInteracao } from './atividades';

/** Fase usada no histórico para o descarte: `subfase` guarda o motivo e `entradaEm`, quando. */
export const FASE_DESCARTE = 'Descartado';

export const ULTIMO_DESCARTE = { where: { fase: FASE_DESCARTE }, orderBy: { entradaEm: 'desc' as const }, take: 1, select: { subfase: true, entradaEm: true } };

/** Para o painel: motivo e data do descarte. null = lead ativo. */
export const descarteApi = (l: { status: string; historicoFases: { subfase: string | null; entradaEm: Date }[] }) =>
  l.status === 'DESCARTADO' ? { motivo: l.historicoFases[0]?.subfase ?? null, em: l.historicoFases[0]?.entradaEm.toISOString() ?? null } : null;

export interface DescartePortal {
  portalOportunidadeId: string;
  /** Como está no portal (ex.: "Contatos inválidos"). */
  motivo: string | null;
  em: Date;
}

/**
 * Grava o que uma página de "Oportunidades perdidas" mostra. Repetir não duplica nada.
 * Na primeira página, que vem da alteração mais recente para a mais antiga, um descarte já conhecido e recente que
 * não aparece mais foi desfeito no portal: o lead volta a ficar ativo.
 */
export async function gravarDescartes(corretorId: string, pagina: DescartePortal[], o: { primeira: boolean; simular?: boolean }): Promise<{ descartados: string[]; reabertos: string[] }> {
  const db = getPrisma();
  const porId = new Map(pagina.map((d) => [d.portalOportunidadeId.toLowerCase(), d]));
  const select = { id: true, mdvop: true, status: true, portalOportunidadeId: true, historicoFases: ULTIMO_DESCARTE };
  const descartados: string[] = [];
  for (const l of await db.lead.findMany({ where: { corretorId, portalOportunidadeId: { in: [...porId.keys()] } }, select })) {
    const d = porId.get(l.portalOportunidadeId!)!;
    const conhecido = l.status === 'DESCARTADO' ? l.historicoFases[0] : undefined;
    if (conhecido && conhecido.subfase === d.motivo) continue;
    descartados.push(l.mdvop!);
    if (o.simular) continue;
    await db.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: l.id }, data: { status: 'DESCARTADO' } });
      await tx.historicoFaseLead.createMany({ data: [{ leadId: l.id, corretorId, fase: FASE_DESCARTE, subfase: d.motivo, entradaEm: d.em }], skipDuplicates: true });
      await registrarInteracao(tx, { leadId: l.id, corretorId, tipo: 'SISTEMA', descricao: `Lead descartado no Portal GO. Motivo: ${d.motivo ?? 'não informado'}`, autor: 'Portal GO' });
    });
  }

  const reabertos: string[] = [];
  if (o.primeira && pagina.length) {
    const maisAntigo = new Date(Math.min(...pagina.map((d) => d.em.getTime())));
    const sumidos = await db.lead.findMany({ where: { corretorId, status: 'DESCARTADO', portalOportunidadeId: { not: null, notIn: [...porId.keys()] } }, select });
    for (const l of sumidos.filter((x) => x.historicoFases[0] && x.historicoFases[0].entradaEm > maisAntigo)) {
      reabertos.push(l.mdvop!);
      if (!o.simular) await reabrirLead(corretorId, l.id);
    }
  }
  if (!o.simular && (descartados.length || reabertos.length)) publicar({ tipo: 'lead', corretorId });
  return { descartados, reabertos };
}

/** O portal voltou a mostrar a oportunidade como aberta. */
export async function reabrirLead(corretorId: string, leadId: string) {
  const db = getPrisma();
  const { count } = await db.lead.updateMany({ where: { id: leadId, corretorId, status: 'DESCARTADO' }, data: { status: 'ACEITO' } });
  if (count) await registrarInteracao(db, { leadId, corretorId, tipo: 'SISTEMA', descricao: 'Descarte desfeito no Portal GO: o lead voltou a ficar ativo', autor: 'Portal GO' });
}
