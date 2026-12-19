/**
 * Datas: SEMPRE armazenadas em UTC (timestamptz; sessão do banco em UTC).
 * Exibição: America/Sao_Paulo (ou o fuso do corretor).
 */
export const FUSO_EXIBICAO = 'America/Sao_Paulo';

/** Formata um instante para exibição, ex.: "25/11/2026 11:29:10". */
export function formatarDataHora(data: Date, fuso: string = FUSO_EXIBICAO): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: fuso,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .formatToParts(data)
      .map((x) => [x.type, x.value]),
  );
  // Montado a partir das partes: formato estável independente da versão do ICU.
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

/** Partes da data/hora local (para agendamentos "hora de parede"). */
export function partesLocais(data: Date, fuso: string = FUSO_EXIBICAO) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: fuso,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .formatToParts(data)
      .map((x) => [x.type, x.value]),
  );
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    data: `${p.year}-${p.month}-${p.day}`,
    diaSemana: dias[p.weekday as string],
    minutosDoDia: (Number(p.hour) % 24) * 60 + Number(p.minute),
  };
}

/**
 * Interpreta data/hora de exibição do portal ("28/11/2026 09:13", horário de Brasília) como instante UTC.
 * Brasil não tem horário de verão desde 2019: deslocamento fixo de -03:00 para America/Sao_Paulo.
 */
export function parseDataHoraPortal(texto: string): Date | null {
  const m = texto.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, d, mo, y, h, mi, s] = m;
  const dt = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s ?? '00'}-03:00`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/** Converte "HH:MM" em Date para colunas TIME do Prisma (data 1970-01-01, UTC). */
export function horaParaTime(hhmm: string): Date {
  const m = hhmm.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) throw new Error(`Hora inválida: "${hhmm}" (use HH:MM)`);
  return new Date(Date.UTC(1970, 0, 1, Number(m[1]), Number(m[2])));
}

/** Data UTC (YYYY-MM-DD) para colunas DATE de agregação (ex.: consumo diário). */
export function diaUtc(data: Date = new Date()): Date {
  return new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), data.getUTCDate()));
}

/** Hora local (HH:MM:SS) para as linhas do terminal. */
export const horaLocal = () => new Date().toLocaleTimeString('pt-BR', { hour12: false, timeZone: 'America/Bahia' });
