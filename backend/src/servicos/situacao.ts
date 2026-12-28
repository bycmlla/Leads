/** A automação deste corretor deve estar trabalhando agora? Junta operação, pausa, férias, horários e plantões. */
import { getPrisma } from '../db/client';
import { carregarHorarios } from './horarios';
import { pausaPeloModo, type ModoAceite } from './plantoes';

export interface Situacao {
  operacaoAtiva: boolean;
  pausadaAte: string | null;
  foraDoHorario: boolean;
  motivoPausa: string | null;
  /** Escolha da corretora no card "Aceite automático de leads". */
  modoAceite: ModoAceite;
}

export async function situacaoCorretor(corretorId: string): Promise<Situacao> {
  const db = getPrisma();
  const cfg = await db.configuracaoCorretor.findUnique({ where: { corretorId } });
  const h = await carregarHorarios(corretorId);
  const agora = new Date();
  const pausadaAte = cfg?.pausadoAte && cfg.pausadoAte > agora ? cfg.pausadoAte : null;
  const operacaoAtiva = !!cfg?.operacaoAtiva;
  const modoAceite = (cfg?.modoAceite ?? 'ATIVADO_24H') as ModoAceite;
  // Nos plantões, os plantões substituem as janelas semanais; férias continuam valendo.
  const hoje = h.feriasInicio && h.feriasFim ? new Date().toLocaleDateString('en-CA', { timeZone: h.fusoHorario }) : null;
  const emFerias = !!hoje && hoje >= h.feriasInicio! && hoje <= h.feriasFim!;
  const foraDoHorario = modoAceite === 'PLANTOES' ? emFerias : h.foraDoHorario;
  let motivo: string | null = null;
  if (!operacaoAtiva) motivo = 'Operação pausada pelo administrador.';
  else if (pausadaAte) motivo = `Pausa temporária até ${pausadaAte.toLocaleString('pt-BR', { timeZone: h.fusoHorario, dateStyle: 'short', timeStyle: 'short' })}.`;
  else if (foraDoHorario) motivo = emFerias ? 'Período de férias programado.' : 'Fora do horário de funcionamento programado.';
  else motivo = await pausaPeloModo(corretorId, modoAceite, agora);
  return { operacaoAtiva, pausadaAte: pausadaAte?.toISOString() ?? null, foraDoHorario, motivoPausa: motivo, modoAceite };
}
