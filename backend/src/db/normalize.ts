import crypto from 'node:crypto';

/** Normaliza o código MDVOP ("mdvop 123456", "MDVOP-123456 " → "MDVOP-123456"). Retorna null se inválido. */
export function normalizarMdvop(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const m = valor.toUpperCase().replace(/\s+/g, '').match(/^MDVOP-?(\d{6,12})$/);
  return m ? `MDVOP-${m[1]}` : null;
}

/**
 * Telefone brasileiro → E.164 (+55DDDNÚMERO). Aceita máscaras e prefixo 0/55.
 * Retorna null se não for possível normalizar com segurança.
 */
export function normalizarTelefone(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const internacional = valor.trim().startsWith('+');
  let d = valor.replace(/\D/g, '');
  if (internacional) return /^[1-9]\d{7,14}$/.test(d) ? `+${d}` : null;
  d = d.replace(/^0+/, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length === 10 || d.length === 11) return `+55${d}`;
  return null;
}

/** O WhatsApp de números brasileiros antigos chega sem o nono dígito: compara com e sem ele. */
export function variantesTelefone(e164: string): string[] {
  const m = /^\+55(\d{2})(9?)(\d{8})$/.exec(e164);
  return m ? [`+55${m[1]}9${m[3]}`, `+55${m[1]}${m[3]}`] : [e164];
}

/** Nome para comparação/deduplicação: minúsculas, sem acentos e pontuação, espaços únicos. */
export function normalizarNome(valor: string): string {
  return valor
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function normalizarEmail(valor: string | null | undefined): string | null {
  if (!valor) return null;
  const e = valor.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

/** Hash estável (sha256 hex) de partes — usado em chaves de deduplicação e fingerprints. */
export function chaveEstavel(...partes: Array<string | number | null | undefined>): string {
  return crypto
    .createHash('sha256')
    .update(partes.map((p) => (p === null || p === undefined ? '' : String(p))).join('|'))
    .digest('hex');
}
