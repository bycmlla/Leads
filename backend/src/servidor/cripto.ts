/**
 * Segredos de integrações (senha do portal, token da Meta, token do bot do Telegram):
 * AES-256-GCM com chave fora do banco (APP_ENCRYPTION_KEY). Nunca são devolvidos pela API.
 * Senhas de usuários do painel: scrypt com sal aleatório.
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { AMBIENTE } from './ambiente';

const scrypt = promisify(crypto.scrypt) as (senha: string, sal: Buffer, tamanho: number, opcoes: crypto.ScryptOptions) => Promise<Buffer>;

export interface Cifrado {
  dados: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  tag: Uint8Array<ArrayBuffer>;
}

const copia = (b: Buffer) => new Uint8Array(b) as Uint8Array<ArrayBuffer>;

export function cifrar(valor: Record<string, string>, contexto: string): Cifrado {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', AMBIENTE.chaveCifra, iv);
  c.setAAD(Buffer.from(contexto));
  const dados = Buffer.concat([c.update(JSON.stringify(valor), 'utf8'), c.final()]);
  return { dados: copia(dados), iv: copia(iv), tag: copia(c.getAuthTag()) };
}

/** `contexto` (ex.: "<corretorId>:PORTAL") é autenticado: um segredo não pode ser movido para outra linha. */
export function decifrar(c: { dados: Uint8Array; iv: Uint8Array; tag: Uint8Array }, contexto: string): Record<string, string> {
  const d = crypto.createDecipheriv('aes-256-gcm', AMBIENTE.chaveCifra, Buffer.from(c.iv));
  d.setAAD(Buffer.from(contexto));
  d.setAuthTag(Buffer.from(c.tag));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(c.dados)), d.final()]).toString('utf8'));
}

const PARAM = { N: 16384, r: 8, p: 1 };

export async function hashSenha(senha: string): Promise<string> {
  const sal = crypto.randomBytes(16);
  const h = await scrypt(senha, sal, 64, PARAM);
  return `scrypt$${PARAM.N}$${PARAM.r}$${PARAM.p}$${sal.toString('base64')}$${h.toString('base64')}`;
}

export async function conferirSenha(senha: string, armazenado: string | null): Promise<boolean> {
  if (!armazenado?.startsWith('scrypt$')) {
    // Custo equivalente mesmo sem usuário/senha, para não revelar quais e-mails existem.
    await scrypt(senha, crypto.randomBytes(16), 64, PARAM);
    return false;
  }
  const [, N, r, p, sal, hash] = armazenado.split('$');
  const esperado = Buffer.from(hash, 'base64');
  const calc = await scrypt(senha, Buffer.from(sal, 'base64'), esperado.length, { N: Number(N), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(calc, esperado);
}

/** Senha temporária legível (sem caracteres ambíguos). */
export function gerarSenhaTemporaria(): string {
  const alfabeto = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(12);
  let s = '';
  for (const b of bytes) s += alfabeto[b % alfabeto.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/** Mascara e-mail/usuário para exibição (di***@exemplo.com.br). */
export function mascarar(valor: string): string {
  const [u, d] = valor.split('@');
  const vis = u.slice(0, 2);
  return d ? `${vis}***@${d}` : `${vis}***`;
}
