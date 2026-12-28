/**
 * Prepara as imagens do empreendimento para o WhatsApp da corretora: baixa do Cloudinary já no tamanho certo (o próprio
 * Cloudinary redimensiona), sem bibliotecas de imagem e com pouca memória.
 */
import fs from 'node:fs/promises';
import type { ImagemPronta, ParteMensagem } from './baileys/socket';

/** Uma principal e uma complementar. */
export const MAX_IMAGENS_ENVIO = 2;
/** Acima disso o WhatsApp corta a legenda: o texto vai em uma mensagem própria. */
export const MAX_LEGENDA = 1024;
const MAX_BYTES = 5 * 1024 * 1024;

export const comTransformacao = (url: string, t: string) => (/^https:\/\/res\.cloudinary\.com\//.test(url) ? url.replace('/image/upload/', `/image/upload/${t}/`) : null);

async function baixar(url: string, limite: number, ms: number): Promise<Buffer> {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), redirect: 'error' });
  if (!r.ok || !r.body) throw new Error(`a imagem respondeu ${r.status}`);
  const partes: Uint8Array[] = [];
  let total = 0;
  for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) {
    total += p.length;
    if (total > limite) throw new Error('a imagem passa de 5 MB');
    partes.push(p);
  }
  return Buffer.concat(partes);
}

/** Tipo e dimensões lidos do próprio arquivo. null = não é JPG nem PNG. */
export function lerImagem(b: Buffer): { tipo: 'image/jpeg' | 'image/png'; largura: number | null; altura: number | null } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { tipo: 'image/png', largura: b.readUInt32BE(16), altura: b.readUInt32BE(20) };
  if (!(b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) return null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; ) {
    const marca = b[i + 1];
    // SOF0–SOF15, menos os que não são início de quadro (DHT, JPG, DAC).
    if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) return { tipo: 'image/jpeg', altura: b.readUInt16BE(i + 5), largura: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return { tipo: 'image/jpeg', largura: null, altura: null };
}

const pronta = (dados: Buffer, miniatura: Buffer | null): ImagemPronta => {
  const t = lerImagem(dados);
  if (!t) throw new Error('o arquivo não é uma imagem JPG ou PNG');
  return { dados, miniatura, tipo: t.tipo, largura: t.largura, altura: t.altura };
};

export async function baixarImagem(url: string): Promise<ImagemPronta> {
  if (!/^https:\/\//i.test(url)) throw new Error('a imagem precisa de um endereço https');
  const menor = comTransformacao(url, 'c_limit,w_1600,h_1600,q_auto:good,f_jpg');
  const mini = comTransformacao(url, 'c_limit,w_72,h_72,q_60,f_jpg');
  // Conta que não permite redimensionar: vai o arquivo original, no endereço que o Cloudinary informou.
  const dados = await baixar(menor ?? url, MAX_BYTES, 25_000).catch((e) => {
    if (!menor || (e as Error).name === 'TimeoutError') throw e;
    return baixar(url, MAX_BYTES, 25_000);
  });
  // Sem a miniatura a imagem só demora um instante a mais para aparecer no celular.
  return pronta(dados, mini ? await baixar(mini, 64 * 1024, 10_000).catch(() => null) : null);
}

export async function abrirImagemLocal(caminho: string): Promise<ImagemPronta> {
  return pronta(await fs.readFile(caminho), null);
}

/**
 * Ordem das bolhas. A primeira é sempre a que leva o texto (é ela que o histórico acompanha):
 *   texto curto  imagem principal com o texto na legenda → imagem complementar
 *   texto longo  texto → imagens
 *   sem imagem   texto
 */
export function montarPartes(texto: string, imagens: ImagemPronta[]): ParteMensagem[] {
  const imgs = imagens.slice(0, MAX_IMAGENS_ENVIO);
  if (!imgs.length) return [{ texto, imagem: null }];
  if (texto.length > MAX_LEGENDA) return [{ texto, imagem: null }, ...imgs.map((imagem) => ({ texto: null, imagem }))];
  return imgs.map((imagem, i) => ({ texto: i ? null : texto, imagem }));
}
