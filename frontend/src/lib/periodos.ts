import { dataLocal } from './format';

export type ChavePeriodo = 'hoje' | 'ontem' | '7dias' | 'mes' | 'personalizado';

export const PERIODOS: { chave: ChavePeriodo; rotulo: string }[] = [
  { chave: 'hoje', rotulo: 'Hoje' },
  { chave: 'ontem', rotulo: 'Ontem' },
  { chave: '7dias', rotulo: 'Últimos 7 dias' },
  { chave: 'mes', rotulo: 'Mês atual' },
  { chave: 'personalizado', rotulo: 'Personalizado' },
];

/** Soma dias a uma data AAAA-MM-DD (sem fuso: aritmética de calendário). */
export function somarDias(dia: string, n: number): string {
  const [a, m, d] = dia.split('-').map(Number);
  const dt = new Date(Date.UTC(a!, m! - 1, d! + n));
  return dt.toISOString().slice(0, 10);
}

/** Período em datas locais (AAAA-MM-DD, inclusivo). A API converte para o fuso do corretor. */
export function periodoDe(chave: ChavePeriodo, personalizado?: { inicio: string; fim: string }): { inicio: string; fim: string } {
  const hoje = dataLocal();
  switch (chave) {
    case 'hoje':
      return { inicio: hoje, fim: hoje };
    case 'ontem': {
      const o = somarDias(hoje, -1);
      return { inicio: o, fim: o };
    }
    case '7dias':
      return { inicio: somarDias(hoje, -6), fim: hoje };
    case 'mes':
      return { inicio: hoje.slice(0, 8) + '01', fim: hoje };
    default:
      return personalizado ?? { inicio: somarDias(hoje, -29), fim: hoje };
  }
}

export function diasEntre(inicio: string, fim: string): string[] {
  const out: string[] = [];
  for (let d = inicio; d <= fim && out.length < 400; d = somarDias(d, 1)) out.push(d);
  return out;
}
