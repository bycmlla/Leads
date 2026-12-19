/**
 * Datas no fuso do corretor (padrão America/Bahia). O banco guarda UTC; "dias" do painel
 * (hoje, mês, séries) são calculados na hora local do corretor.
 */

const formatos = new Map<string, Intl.DateTimeFormat>();
function fmt(fuso: string) {
  let f = formatos.get(fuso);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    formatos.set(fuso, f);
  }
  return f;
}

const DIAS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function partes(data: Date, fuso: string) {
  const p = Object.fromEntries(fmt(fuso).formatToParts(data).map((x) => [x.type, x.value]));
  return {
    ano: Number(p.year),
    mes: Number(p.month),
    dia: Number(p.day),
    hora: Number(p.hour),
    minuto: Number(p.minute),
    segundo: Number(p.second),
    diaSemana: DIAS.indexOf(p.weekday),
  };
}

/** Diferença (minutos) entre a hora local do fuso e UTC naquele instante. */
export function offsetMinutos(data: Date, fuso: string): number {
  const p = partes(data, fuso);
  const comoUtc = Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return Math.round((comoUtc - Math.floor(data.getTime() / 1000) * 1000) / 60_000);
}

const dois = (n: number) => String(n).padStart(2, '0');

/** AAAA-MM-DD local. */
export function diaLocal(data: Date, fuso: string): string {
  const p = partes(data, fuso);
  return `${p.ano}-${dois(p.mes)}-${dois(p.dia)}`;
}

/** Instante UTC da meia-noite local do dia informado. */
export function inicioDoDia(dia: string, fuso: string): Date {
  const [a, m, d] = dia.split('-').map(Number);
  const aprox = new Date(Date.UTC(a, m - 1, d, 12));
  const off = offsetMinutos(aprox, fuso);
  return new Date(Date.UTC(a, m - 1, d) - off * 60_000);
}

/** Instante UTC de uma "hora de parede" (HH:MM) num dia local. */
export function instanteLocal(dia: string, hhmm: string, fuso: string): Date {
  const [h, mi] = hhmm.split(':').map(Number);
  return new Date(inicioDoDia(dia, fuso).getTime() + (h * 60 + mi) * 60_000);
}

export function somarDias(dia: string, n: number): string {
  const [a, m, d] = dia.split('-').map(Number);
  const x = new Date(Date.UTC(a, m - 1, d + n));
  return `${x.getUTCFullYear()}-${dois(x.getUTCMonth() + 1)}-${dois(x.getUTCDate())}`;
}

export function diasEntre(inicio: string, fim: string): string[] {
  const r: string[] = [];
  for (let d = inicio; d <= fim && r.length < 400; d = somarDias(d, 1)) r.push(d);
  return r;
}

export function validarDia(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

export function saudacao(data: Date, fuso: string): string {
  const h = partes(data, fuso).hora;
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

/** "HH:MM" de um valor TIME do Postgres (Prisma devolve Date em 1970-01-01 UTC). */
export const hhmmDeTime = (t: Date) => `${dois(t.getUTCHours())}:${dois(t.getUTCMinutes())}`;
