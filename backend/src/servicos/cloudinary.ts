/**
 * Cloudinary — hospedagem das imagens comerciais dos empreendimentos (as imagens NUNCA ficam no repositório
 * nem no banco: o banco guarda só a URL pública e o public_id).
 *
 * API REST oficial com assinatura (SHA-1 dos parâmetros + API secret), sem SDK:
 *   upload:  POST https://api.cloudinary.com/v1_1/<cloud>/image/upload
 *   remoção: POST https://api.cloudinary.com/v1_1/<cloud>/image/destroy
 *   leitura da pasta: GET https://api.cloudinary.com/v1_1/<cloud>/resources/… (Admin API)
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

export interface RecursoCloudinary {
  publicId: string;
  /** Nome do arquivo, sem pasta nem extensão. */
  nome: string;
  url: string;
  largura: number | null;
  altura: number | null;
  formato: string | null;
  bytes: number | null;
}

interface RecursoApi {
  public_id: string;
  display_name?: string;
  secure_url?: string;
  resource_type?: string;
  format?: string;
  width?: number;
  height?: number;
  bytes?: number;
}

/**
 * Imagens que estão direto na pasta (subpastas não entram). As contas do Cloudinary guardam pastas de dois jeitos: no
 * começo do public_id (antigo) ou separadas dele (atual); as duas formas são consultadas e somadas.
 * `listagemCompleta`: a consulta pelo public_id terminou, então o que não apareceu realmente não existe mais.
 */
export async function listarPastaCloudinary(cfg: ConfigCloudinary, pasta: string): Promise<{ recursos: RecursoCloudinary[]; listagemCompleta: boolean }> {
  const base = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/resources`;
  const paginas = async (caminho: string, params: Record<string, string>) => {
    const achados: RecursoApi[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const q = new URLSearchParams({ ...params, max_results: '500', ...(cursor ? { next_cursor: cursor } : {}) });
      const res = await fetch(`${base}/${caminho}?${q}`, { headers: { Authorization: `Basic ${Buffer.from(`${cfg.apiKey}:${cfg.apiSecret}`).toString('base64')}` }, signal: AbortSignal.timeout(30_000) });
      const dados = (await res.json().catch(() => ({}))) as { resources?: RecursoApi[]; next_cursor?: string; error?: { message?: string } };
      if (res.status === 401 && /cloud_name/i.test(dados.error?.message ?? '')) throw new Error('o CLOUDINARY_CLOUD_NAME não é o desta conta. Use o "Cloud name" do painel do Cloudinary, não o nome da chave.');
      if (res.status === 401 || res.status === 403) throw new Error('o Cloudinary recusou as credenciais. Confira CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET.');
      if (!res.ok || dados.error) throw new Error(`Cloudinary: ${dados.error?.message ?? `respondeu ${res.status}`}`);
      achados.push(...(dados.resources ?? []));
      cursor = dados.next_cursor;
      if (!cursor) return achados;
    }
    throw new Error('a pasta tem imagens demais para uma sincronização.');
  };
  const prefixo = `${pasta}/`;
  const [porPasta, porPrefixo] = await Promise.allSettled([paginas('by_asset_folder', { asset_folder: pasta }), paginas('image/upload', { prefix: prefixo })]);
  if (porPasta.status === 'rejected' && porPrefixo.status === 'rejected') throw porPrefixo.reason;
  const r = new Map<string, RecursoCloudinary>();
  const juntar = (x: RecursoApi) => {
    if (!x.secure_url || (x.resource_type ?? 'image') !== 'image') return;
    const fim = x.public_id.split('/').pop()!;
    r.set(x.public_id, { publicId: x.public_id, nome: x.display_name?.trim() || fim, url: x.secure_url, largura: x.width ?? null, altura: x.height ?? null, formato: x.format ?? null, bytes: x.bytes ?? null });
  };
  if (porPrefixo.status === 'fulfilled') porPrefixo.value.filter((x) => !x.public_id.slice(prefixo.length).includes('/')).forEach(juntar);
  if (porPasta.status === 'fulfilled') porPasta.value.forEach(juntar);
  return { recursos: [...r.values()], listagemCompleta: porPasta.status === 'fulfilled' && porPrefixo.status === 'fulfilled' };
}

/** Quais destes public_id ainda existem na conta, em qualquer pasta. */
export async function existentesNoCloudinary(cfg: ConfigCloudinary, publicIds: string[]): Promise<Set<string>> {
  const achados = new Set<string>();
  for (let i = 0; i < publicIds.length; i += 100) {
    const q = new URLSearchParams({ max_results: '100' });
    for (const id of publicIds.slice(i, i + 100)) q.append('public_ids[]', id);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/resources/image/upload?${q}`, { headers: { Authorization: `Basic ${Buffer.from(`${cfg.apiKey}:${cfg.apiSecret}`).toString('base64')}` }, signal: AbortSignal.timeout(30_000) });
    const dados = (await res.json().catch(() => ({}))) as { resources?: RecursoApi[]; error?: { message?: string } };
    if (!res.ok || !dados.resources) throw new Error(`Cloudinary: ${dados.error?.message ?? `respondeu ${res.status}`}`);
    for (const r of dados.resources) achados.add(r.public_id);
  }
  return achados;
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
