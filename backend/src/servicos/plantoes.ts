/**
 * Plantões da corretora e o efeito do "modo de aceite" sobre o robô. Sem dependências do gerenciador
 * (é usado por ele): só banco e datas.
 */
import { getPrisma } from '../db/client';
import { partes } from './tempo';

export type ModoAceite = 'ATIVADO_24H' | 'DESATIVADO' | 'PLANTOES';

/** Fuso de Brasília (o portal e os plantões da equipe seguem a hora oficial). */
export const FUSO_PLANTOES = 'America/Sao_Paulo';
/** O robô liga um pouco antes do início: abrir o portal e ficar Online leva cerca de 1 minuto. */
export const ANTECEDENCIA_PLANTAO_MS = 2 * 60_000;

export const hhmm = (d: Date) => {
  const p = partes(d, FUSO_PLANTOES);
  return `${String(p.hora).padStart(2, '0')}:${String(p.minuto).padStart(2, '0')}`;
};
export const quando = (d: Date) => d.toLocaleString('pt-BR', { timeZone: FUSO_PLANTOES, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Plantão vigente (considerando a antecedência de abertura) e o próximo. */
export async function situacaoPlantoes(corretorId: string, agora = new Date()) {
  const ps = await getPrisma().plantao.findMany({ where: { corretorId, fim: { gt: agora } }, orderBy: { inicio: 'asc' }, take: 50 });
  const vigente = ps.find((p) => p.inicio.getTime() - ANTECEDENCIA_PLANTAO_MS <= agora.getTime() && agora < p.fim) ?? null;
  const proximo = ps.find((p) => p.inicio > agora && p !== vigente) ?? null;
  return { vigente, proximo, futuros: ps };
}

export const PAUSA_DESATIVADO = 'Aceite automático desativado pela corretora.';
export const PAUSA_FORA_PLANTAO = 'Fora dos plantões.';
export const PAUSA_SEM_PLANTAO = 'Nenhum plantão programado.';

/** Motivo de pausa vindo da escolha da corretora (null = pode rodar). */
export async function pausaPeloModo(corretorId: string, modo: ModoAceite, agora = new Date()): Promise<string | null> {
  if (modo === 'DESATIVADO') return PAUSA_DESATIVADO;
  if (modo !== 'PLANTOES') return null;
  const { vigente, proximo } = await situacaoPlantoes(corretorId, agora);
  if (vigente) return null;
  return proximo ? `${PAUSA_FORA_PLANTAO} Próximo plantão: ${quando(proximo.inicio)}.` : PAUSA_SEM_PLANTAO;
}

/** A pausa veio da escolha da corretora (e não do suporte)? */
export const pausaDaCorretora = (motivo: string | null) => !!motivo && [PAUSA_DESATIVADO, PAUSA_FORA_PLANTAO, PAUSA_SEM_PLANTAO].some((p) => motivo.startsWith(p));
