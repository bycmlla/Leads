import { FUSO_PADRAO } from '@/config';

let fusoAtual = FUSO_PADRAO;
export function definirFuso(fuso: string | undefined | null) {
  fusoAtual = fuso || FUSO_PADRAO;
}
export const fuso = () => fusoAtual;

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(opts: Intl.DateTimeFormatOptions) {
  const chave = fusoAtual + JSON.stringify(opts);
  let f = cache.get(chave);
  if (!f) {
    f = new Intl.DateTimeFormat('pt-BR', { timeZone: fusoAtual, ...opts });
    cache.set(chave, f);
  }
  return f;
}

const d = (v: string | Date) => (typeof v === 'string' ? new Date(v) : v);

export const formatarData = (v: string | Date | null | undefined) => (v ? fmt({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(d(v)) : '—');
export const formatarHora = (v: string | Date | null | undefined) => (v ? fmt({ hour: '2-digit', minute: '2-digit' }).format(d(v)) : '—');
export const formatarDataHora = (v: string | Date | null | undefined) => (v ? `${formatarData(v)} às ${formatarHora(v)}` : '—');
export const formatarDataCurta = (v: string | Date) => fmt({ day: '2-digit', month: 'short' }).format(d(v)).replace('.', '');
export const formatarDiaSemanaLongo = (v: Date) => fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(v);

/** Data local (AAAA-MM-DD) no fuso do corretor. */
export function dataLocal(v: string | Date = new Date()): string {
  const p = fmt({ year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d(v));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

/** Hora local (0–23) no fuso do corretor. */
export function horaLocal(v: Date = new Date()): number {
  return Number(fmt({ hour: 'numeric', hourCycle: 'h23' }).format(v));
}

export function saudacao(agora = new Date()): string {
  const h = horaLocal(agora);
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

export function tempoRelativo(v: string | Date | null | undefined, agora = Date.now()): string {
  if (!v) return 'nunca';
  const s = Math.round((agora - d(v).getTime()) / 1000);
  if (s < 0) {
    const f = -s;
    if (f < 60) return 'em instantes';
    if (f < 3600) return `em ${Math.round(f / 60)} min`;
    if (f < 86400) return `em ${Math.round(f / 3600)} h`;
    return `em ${Math.round(f / 86400)} dias`;
  }
  if (s < 10) return 'agora mesmo';
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  const dias = Math.floor(s / 86400);
  return dias === 1 ? 'ontem' : `há ${dias} dias`;
}

export function formatarDuracao(seg: number | null | undefined): string {
  if (seg === null || seg === undefined) return '—';
  if (seg < 60) return `${Math.round(seg)} s`;
  const m = Math.floor(seg / 60);
  const s = Math.round(seg % 60);
  if (m < 60) return s ? `${m} min ${s} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

/** +5571999998888 → (71) 99999-8888 */
export function formatarTelefone(tel: string | null | undefined): string {
  if (!tel) return '—';
  const n = tel.replace(/\D/g, '');
  const local = n.startsWith('55') && n.length >= 12 ? n.slice(2) : n;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return tel;
}

/** Normaliza um telefone digitado para E.164 brasileiro. */
export function telefoneE164(tel: string): string | null {
  let n = tel.replace(/\D/g, '');
  if (!n) return null;
  if (n.length === 10 || n.length === 11) n = '55' + n;
  if (n.length < 12 || n.length > 15) return null;
  return '+' + n;
}

export const linkWhatsapp = (tel: string | null | undefined, texto?: string | null) => {
  if (!tel) return null;
  const n = tel.replace(/\D/g, '');
  return `https://wa.me/${n}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`;
};

export const numero = (v: number) => new Intl.NumberFormat('pt-BR').format(v);
export const iniciais = (nome: string | null | undefined) =>
  (nome ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('') || '?';
export const primeiroNome = (nome: string | null | undefined) => (nome ?? '').trim().split(/\s+/)[0] || '';
