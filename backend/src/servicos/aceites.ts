/**
 * Leads aceitos pelo robô hoje (fuso do corretor), para o painel e para o terminal.
 * Fonte: evento "Aceite-robo", gravado só depois que o portal confirma. O nome vem do cadastro do lead;
 * até ele ser gravado, vale o nome lido na janela de aceite (só em memória).
 */
import { getPrisma } from '../db/client';
import { AMBIENTE } from '../servidor/ambiente';
import { descarteApi, ULTIMO_DESCARTE } from './descartes';
import { diaLocal, inicioDoDia } from './tempo';

export interface LeadAceito {
  id: string;
  leadId: string | null;
  nome: string | null;
  empreendimento: string | null;
  em: string;
  /** Aceito e depois descartado no Portal GO. */
  descarte: ReturnType<typeof descarteApi>;
}

const nomes = new Map<string, string>();
/** Aceites anunciados no terminal sem nome: o nome é completado quando a lista do portal for lida. */
const semNome = new Set<string>();

const fusoDe = async (corretorId: string) => (await getPrisma().corretor.findUnique({ where: { id: corretorId }, select: { fusoHorario: true } }))?.fusoHorario ?? AMBIENTE.fusoPadrao;
export const horaAceite = (d: Date | string, fuso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(d));

export async function aceitosHoje(corretorId: string, fuso?: string): Promise<LeadAceito[]> {
  const db = getPrisma();
  const f = fuso ?? (await fusoDe(corretorId));
  const desde = inicioDoDia(diaLocal(new Date(), f), f);
  const eventos = await db.eventoOportunidade.findMany({ where: { corretorId, tipo: 'Aceite-robo', recebidoEm: { gte: desde } }, select: { id: true, portalOportunidadeId: true, recebidoEm: true } });
  const guids = eventos.map((e) => e.portalOportunidadeId).filter((g): g is string => !!g);
  const leads = await db.lead.findMany({
    where: { corretorId, OR: [{ aceitoEm: { gte: desde } }, { portalOportunidadeId: { in: guids } }] },
    select: { id: true, nome: true, aceitoEm: true, portalOportunidadeId: true, empreendimentoTexto: true, empreendimento: { select: { nome: true } }, status: true, historicoFases: ULTIMO_DESCARTE },
  });
  const por = new Map(leads.map((l) => [l.portalOportunidadeId, l]));
  const item = (id: string, em: Date, l: (typeof leads)[number] | undefined, guid: string | null): LeadAceito => ({
    id,
    leadId: l?.id ?? null,
    nome: l?.nome ?? (guid ? (nomes.get(guid) ?? null) : null),
    empreendimento: l?.empreendimento?.nome ?? l?.empreendimentoTexto ?? null,
    em: em.toISOString(),
    descarte: l ? descarteApi(l) : null,
  });
  return [
    ...eventos.map((e) => item(e.id, e.recebidoEm, e.portalOportunidadeId ? por.get(e.portalOportunidadeId) : undefined, e.portalOportunidadeId)),
    ...leads.filter((l) => l.aceitoEm && l.aceitoEm >= desde && !guids.includes(l.portalOportunidadeId ?? '')).map((l) => item(l.id, l.aceitoEm!, l, null)),
  ].sort((a, b) => a.em.localeCompare(b.em));
}

/** "Lead aceito às 15:04 - Maria Joana". */
export async function tituloAceite(corretorId: string, em: Date, nome: string | null) {
  return `Lead aceito às ${horaAceite(em, await fusoDe(corretorId))}${nome ? ` - ${nome}` : ''}`;
}

/** Guarda o nome lido na janela do portal, antes de o cliente ser gravado. */
export function lembrarNome(guid: string, nome: string | null) {
  if (nome) nomes.set(guid, nome);
  else semNome.add(guid);
}

/** Lista do dia no terminal. Sem aceites, diz isso. */
export async function escreverAceitosHoje(corretorId: string) {
  const f = await fusoDe(corretorId);
  const xs = await aceitosHoje(corretorId, f);
  if (!xs.length) return console.log('[aceite] Nenhum lead aceito hoje até agora.');
  console.log([`[aceite] ${xs.length} ${xs.length === 1 ? 'lead aceito' : 'leads aceitos'} hoje:`, ...xs.map((x) => `  ${horaAceite(x.em, f)} - ${x.nome ?? 'nome ainda não lido no portal'}`)].join('\n'));
}

/** O cliente foi gravado: se o aceite tinha saído sem nome, repete a lista já com ele. */
export async function completarNome(corretorId: string, guid: string | null | undefined, nome: string | null | undefined) {
  if (!guid || !nome) return;
  nomes.delete(guid);
  if (semNome.delete(guid)) await escreverAceitosHoje(corretorId);
}
