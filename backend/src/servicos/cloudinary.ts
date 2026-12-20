/**
 * Cloudinary — hospedagem das imagens comerciais dos empreendimentos (as imagens NUNCA ficam no repositório
 * nem no banco: o banco guarda só a URL pública e o public_id).
 *
 * API REST oficial com assinatura (SHA-1 dos parâmetros + API secret), sem SDK:
 *   upload:  POST https://api.cloudinary.com/v1_1/<cloud>/image/upload
 *   remoção: POST https://api.cloudinary.com/v1_1/<cloud>/image/destroy
 * Configuração: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.
 */
import crypto from 'node:crypto';
import { safeError } from '../lib/redact';

export interface ConfigCloudinary {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function configCloudinary(env: NodeJS.ProcessEnv = process.env): ConfigCloudinary | null {
  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim();
  const apiKey = env.CLOUDINARY_API_KEY?.trim();
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim();
  return cloudName && apiKey && apiSecret ? { cloudName, apiKey, apiSecret } : null;
}

/** Assinatura da Cloudinary: parâmetros em ordem alfabética "a=1&b=2" + API secret, SHA-1 em hexadecimal. */
export function assinar(params: Record<string, string | number>, apiSecret: string): string {
  const base = Object.keys(params)
    .filter((k) => params[k] !== '' && params[k] !== undefined)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(base + apiSecret).digest('hex');
}

/** É uma URL de entrega da Cloudinary (https://res.cloudinary.com/<cloud>/image/upload/…)? Devolve o public_id. */
export function lerUrlCloudinary(url: string): { cloudName: string; publicId: string; formato: string | null } | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'res.cloudinary.com') return null;
  // Transformações (ex.: c_fill,w_300/) e versão (v123/) antes do public_id.
  const m = u.pathname.match(/^\/([^/]+)\/image\/upload\/(?:[a-z]{1,3}_[^/,]+(?:,[a-z]{1,3}_[^/,]+)*\/)*(?:v\d+\/)?(.+?)(?:\.([a-z0-9]{2,5}))?$/i);
  if (!m) return null;
  return { cloudName: m[1], publicId: decodeURIComponent(m[2]), formato: m[3]?.toLowerCase() ?? null };
}

export interface ImagemEnviada {
  url: string;
  publicId: string;
  largura: number | null;
  altura: number | null;
  formato: string | null;
  bytes: number | null;
}

async function chamar<T>(cfg: ConfigCloudinary, acao: 'upload' | 'destroy', form: FormData): Promise<T> {
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/${acao}`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
  const dados = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || dados.error) throw new Error(`Cloudinary: ${dados.error?.message ?? `respondeu ${res.status}`}`);
  return dados;
}

/** Envia a imagem para a pasta do empreendimento e devolve a URL https pública (a que a Meta vai baixar). */
export async function enviarImagemCloudinary(cfg: ConfigCloudinary, arquivo: Buffer, tipo: string, pasta: string): Promise<ImagemEnviada> {
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { folder: pasta, timestamp };
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(arquivo)], { type: tipo }));
  form.append('folder', pasta);
  form.append('timestamp', String(timestamp));
  form.append('api_key', cfg.apiKey);
  form.append('signature', assinar(params, cfg.apiSecret));
  try {
    const r = await chamar<{ secure_url?: string; public_id?: string; width?: number; height?: number; format?: string; bytes?: number }>(cfg, 'upload', form);
    if (!r.secure_url || !r.public_id) throw new Error('Cloudinary não devolveu a URL da imagem.');
    return { url: r.secure_url, publicId: r.public_id, largura: r.width ?? null, altura: r.height ?? null, formato: r.format ?? null, bytes: r.bytes ?? null };
  } catch (e) {
    throw new Error(safeError(e, [cfg.apiSecret]));
  }
}

export async function removerImagemCloudinary(cfg: ConfigCloudinary, publicId: string): Promise<void> {
  const timestamp = Math.floor(Date.now() / 1000);
  const form = new FormData();
  form.append('public_id', publicId);
  form.append('timestamp', String(timestamp));
  form.append('api_key', cfg.apiKey);
  form.append('signature', assinar({ public_id: publicId, timestamp }, cfg.apiSecret));
  const r = await chamar<{ result?: string }>(cfg, 'destroy', form);
  if (r.result !== 'ok' && r.result !== 'not found') throw new Error(`Cloudinary não removeu a imagem (${r.result ?? 'sem resposta'}).`);
}
