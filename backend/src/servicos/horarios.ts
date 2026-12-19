/**
 * Horário de funcionamento do corretor (fuso padrão America/Bahia):
 * janelas por dia da semana (agendamentos_funcionamento), 24h, pausa temporária com retomada
 * programada e férias (configuracoes_corretor).
 */
import { getPrisma } from '../db/client';
import type { Db } from '../db/repositorio';
import { horaParaTime } from '../lib/time';
import { diaLocal, hhmmDeTime, instanteLocal, partes, somarDias } from './tempo';

export interface JanelaHorario {
  inicio: string;
  fim: string;
}
export interface DiaHorario {
  dia: number;
  ativo: boolean;
  janelas: JanelaHorario[];
}
export interface Horarios {
  fusoHorario: string;
  funcionamento24h: boolean;
  dias: DiaHorario[];
  pausadoAte: string | null;
  feriasInicio: string | null;
  feriasFim: string | null;
  foraDoHorario: boolean;
  proximaMudanca: string | null;
}

const isoDia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const minutos = (h: string) => {
  const [a, b] = h.split(':').map(Number);
  return a * 60 + b;
};

export async function garantirConfiguracao(db: Db, corretorId: string) {
  return db.configuracaoCorretor.upsert({ where: { corretorId }, create: { corretorId }, update: {} });
}

export async function carregarHorarios(corretorId: string, agora = new Date()): Promise<Horarios> {
  const db = getPrisma();
  const [corretor, cfg, ags] = await Promise.all([
    db.corretor.findUniqueOrThrow({ where: { id: corretorId }, select: { fusoHorario: true } }),
    garantirConfiguracao(db, corretorId),
    db.agendamentoFuncionamento.findMany({ where: { corretorId }, orderBy: [{ diaSemana: 'asc' }, { horaInicio: 'asc' }] }),
  ]);
  const dias: DiaHorario[] = Array.from({ length: 7 }, (_, dia) => {
    const doDia = ags.filter((a) => a.diaSemana === dia);
    return { dia, ativo: doDia.some((a) => a.ativo), janelas: doDia.map((a) => ({ inicio: hhmmDeTime(a.horaInicio), fim: hhmmDeTime(a.horaFim) })) };
  });
  const h: Horarios = {
    fusoHorario: corretor.fusoHorario,
    funcionamento24h: cfg.funcionamento24h,
    dias,
    pausadoAte: cfg.pausadoAte && cfg.pausadoAte > agora ? cfg.pausadoAte.toISOString() : null,
    feriasInicio: isoDia(cfg.feriasInicio),
    feriasFim: isoDia(cfg.feriasFim),
    foraDoHorario: false,
    proximaMudanca: null,
  };
  // Sem nenhuma janela cadastrada e sem 24h: considera "sem restrição de horário" até a primeira configuração.
  const semAgenda = !ags.length;
  h.foraDoHorario = semAgenda && !h.feriasInicio ? false : foraDoHorario(h, agora);
  h.proximaMudanca = semAgenda ? null : proximaMudanca(h, agora);
  return h;
}

export function foraDoHorario(h: Pick<Horarios, 'fusoHorario' | 'funcionamento24h' | 'dias' | 'feriasInicio' | 'feriasFim'>, agora = new Date()): boolean {
  const hoje = diaLocal(agora, h.fusoHorario);
  if (h.feriasInicio && h.feriasFim && hoje >= h.feriasInicio && hoje <= h.feriasFim) return true;
  if (h.funcionamento24h) return false;
  const p = partes(agora, h.fusoHorario);
  const cfg = h.dias.find((d) => d.dia === p.diaSemana);
  if (!cfg?.ativo) return true;
  const m = p.hora * 60 + p.minuto;
  return !cfg.janelas.some((j) => m >= minutos(j.inicio) && m < minutos(j.fim));
}

/** Próximo instante em que o estado dentro/fora do horário muda (busca até 8 dias, passo de 1 min nas bordas). */
function proximaMudanca(h: Horarios, agora: Date): string | null {
  if (h.funcionamento24h && !h.feriasInicio) return null;
  const atual = foraDoHorario(h, agora);
  const bordas: Date[] = [];
  const hoje = diaLocal(agora, h.fusoHorario);
  for (let i = 0; i <= 8; i++) {
    const dia = somarDias(hoje, i);
    bordas.push(instanteLocal(dia, '00:00', h.fusoHorario));
    for (const d of h.dias) for (const j of d.janelas) bordas.push(instanteLocal(dia, j.inicio, h.fusoHorario), instanteLocal(dia, j.fim, h.fusoHorario));
  }
  const futuras = bordas.filter((b) => b > agora).sort((a, b) => a.getTime() - b.getTime());
  for (const b of futuras) if (foraDoHorario(h, b) !== atual) return b.toISOString();
  return null;
}

export async function salvarHorarios(corretorId: string, dados: Omit<Horarios, 'foraDoHorario' | 'proximaMudanca'>) {
  const db = getPrisma();
  await db.$transaction(async (tx) => {
    await garantirConfiguracao(tx, corretorId);
    await tx.configuracaoCorretor.update({
      where: { corretorId },
      data: {
        funcionamento24h: dados.funcionamento24h,
        pausadoAte: dados.pausadoAte ? new Date(dados.pausadoAte) : null,
        feriasInicio: dados.feriasInicio ? new Date(`${dados.feriasInicio}T00:00:00Z`) : null,
        feriasFim: dados.feriasFim ? new Date(`${dados.feriasFim}T00:00:00Z`) : null,
      },
    });
    await tx.corretor.update({ where: { id: corretorId }, data: { fusoHorario: dados.fusoHorario } });
    await tx.agendamentoFuncionamento.deleteMany({ where: { corretorId } });
    const linhas = dados.dias.flatMap((d) =>
      d.janelas.map((j) => ({ corretorId, diaSemana: d.dia, horaInicio: horaParaTime(j.inicio), horaFim: horaParaTime(j.fim), fusoHorario: dados.fusoHorario, ativo: d.ativo })),
    );
    if (linhas.length) await tx.agendamentoFuncionamento.createMany({ data: linhas, skipDuplicates: true });
  });
  return carregarHorarios(corretorId);
}

/**
 * Padrão inicial de um corretor novo: 24 horas, todos os dias (leads chegam a qualquer hora).
 * As janelas abaixo só valem se o administrador desligar o "24 horas".
 */
export async function criarHorariosPadrao(db: Db, corretorId: string, fuso: string) {
  const linhas = [1, 2, 3, 4, 5, 6].map((d) => ({ corretorId, diaSemana: d, horaInicio: horaParaTime('08:00'), horaFim: horaParaTime('20:00'), fusoHorario: fuso, ativo: true }));
  await db.agendamentoFuncionamento.createMany({ data: linhas, skipDuplicates: true });
  await db.configuracaoCorretor.update({ where: { corretorId }, data: { funcionamento24h: true } });
}
