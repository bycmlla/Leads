/**
 * Materiais comerciais dos empreendimentos: link da página no site e imagens (Cloudinary).
 *
 *  • Imagens: só URL/metadados no banco (empreendimento_imagens). Envio pelo painel vai para o Cloudinary;
 *    imagens já hospedadas lá podem ser registradas pela URL. Formatos aceitos pela Meta no cabeçalho do
 *    template: JPEG e PNG, até 5 MB.
 *  • Links: importação idempotente a partir do slug do site ("#empreendimento/<slug>"). Só associa quando o
 *    slug corresponde a UM cadastro sem dúvida; parecido, conflitante ou ausente vira pendência no relatório.
 *    Nunca sobrescreve um link diferente já cadastrado e preserva a URL exatamente como recebida.
 */
import { chaveComparacao } from '../empreendimentos/correspondencia';
import { getPrisma } from '../db/client';
import { normalizarNome } from '../db/normalize';
import type { Db } from '../db/repositorio';
import { safeError } from '../lib/redact';
import { publicar } from '../servidor/eventos';
import { conflito, ErroHttp, invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao } from './atividades';
import { configCloudinary, enviarImagemCloudinary, lerUrlCloudinary, removerImagemCloudinary } from './cloudinary';
import { atualizarPreparadas } from './preparadas';

type Ator = { id: string; nome: string };

export const MAX_IMAGEM_WHATSAPP_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGENS = 20;

export interface ImagemApi {
  id: string;
  url: string;
  ordem: number;
  principal: boolean;
  enviarWhatsapp: boolean;
  largura: number | null;
  altura: number | null;
  formato: string | null;
  bytes: number | null;
  noCloudinary: boolean;
}

const imagemApi = (i: { id: string; url: string; ordem: number; principal: boolean; enviarWhatsapp: boolean; largura: number | null; altura: number | null; formato: string | null; bytes: number | null; cloudinaryPublicId: string | null }): ImagemApi => ({
  id: i.id,
  url: i.url,
  ordem: i.ordem,
  principal: i.principal,
  enviarWhatsapp: i.enviarWhatsapp,
  largura: i.largura,
  altura: i.altura,
  formato: i.formato,
  bytes: i.bytes,
  noCloudinary: !!i.cloudinaryPublicId,
});

export async function listarImagens(empreendimentoId: string): Promise<ImagemApi[]> {
  const xs = await getPrisma().empreendimentoImagem.findMany({ where: { empreendimentoId }, orderBy: [{ ordem: 'asc' }, { criadoEm: 'asc' }] });
  return xs.map(imagemApi);
}

/** Tipo real pelo conteúdo (não pela extensão). */
export function tipoImagem(b: Buffer): 'image/jpeg' | 'image/png' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

async function empreendimentoOuErro(id: string) {
  const e = await getPrisma().empreendimento.findUnique({ where: { id }, select: { id: true, nome: true, slug: true } });
  if (!e) throw naoEncontrado('Empreendimento');
  return e;
}

async function proximaOrdem(db: Db, empreendimentoId: string) {
  const n = await db.empreendimentoImagem.count({ where: { empreendimentoId } });
  if (n >= MAX_IMAGENS) throw invalido(`Cada empreendimento pode ter até ${MAX_IMAGENS} imagens.`);
  const ult = await db.empreendimentoImagem.findFirst({ where: { empreendimentoId }, orderBy: { ordem: 'desc' }, select: { ordem: true } });
  return { ordem: (ult?.ordem ?? -1) + 1, primeira: n === 0 };
}

/** Envia o arquivo ao Cloudinary (pasta do empreendimento) e registra a referência. */
export async function enviarImagem(empreendimentoId: string, arquivo: Buffer, usuario: Ator): Promise<ImagemApi[]> {
  const e = await empreendimentoOuErro(empreendimentoId);
  const cfg = configCloudinary();
  if (!cfg) throw new ErroHttp(409, 'O Cloudinary ainda não foi configurado no servidor (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET).', 'CLOUDINARY_NAO_CONFIGURADO');
  const tipo = tipoImagem(arquivo);
  if (!tipo) throw invalido('Envie uma imagem JPG ou PNG (formatos aceitos pelo WhatsApp).');
  if (arquivo.length > MAX_IMAGEM_WHATSAPP_BYTES) throw invalido('A imagem deve ter até 5 MB (limite do WhatsApp).');
  const db = getPrisma();
  await proximaOrdem(db, empreendimentoId); // valida o limite antes de enviar
  let r;
  try {
    r = await enviarImagemCloudinary(cfg, arquivo, tipo, `${PASTA_DO_PAINEL}empreendimentos/${e.slug ?? e.id}`);
  } catch (err) {
    throw new ErroHttp(424, `Não foi possível enviar a imagem ao Cloudinary: ${safeError(err)}`, 'CLOUDINARY_FALHOU');
  }
  await db.$transaction(async (tx) => {
    const { ordem, primeira } = await proximaOrdem(tx, empreendimentoId);
    await tx.empreendimentoImagem.create({ data: { empreendimentoId, url: r.url, cloudinaryPublicId: r.publicId, ordem, principal: primeira, largura: r.largura, altura: r.altura, formato: r.formato, bytes: r.bytes } });
  });
  await registrarAlteracao({ usuario, corretorId: null, acao: 'imagem_enviada', entidade: 'empreendimento', entidadeId: empreendimentoId, titulo: 'Imagem do empreendimento enviada', descricao: e.nome, depois: { url: r.url }, evento: 'empreendimento' });
  await atualizarPreparadas([empreendimentoId]);
  return listarImagens(empreendimentoId);
}

/** Registra uma imagem que já está no Cloudinary (enviada pelo painel da Cloudinary), pela URL de entrega. */
export async function registrarImagemPorUrl(empreendimentoId: string, url: string, usuario: Ator): Promise<ImagemApi[]> {
  const e = await empreendimentoOuErro(empreendimentoId);
  const c = lerUrlCloudinary(url);
  if (!c) throw invalido('Informe a URL https da imagem no Cloudinary (https://res.cloudinary.com/…/image/upload/…).');
  if (c.formato && !['jpg', 'jpeg', 'png'].includes(c.formato)) throw invalido('Use imagens JPG ou PNG (formatos aceitos pelo WhatsApp).');
  const cfg = configCloudinary();
  if (cfg && cfg.cloudName !== c.cloudName) throw invalido('Esta imagem é de outra conta do Cloudinary.');
  const db = getPrisma();
  const ja = await db.empreendimentoImagem.findUnique({ where: { cloudinaryPublicId: c.publicId }, select: { empreendimentoId: true } });
  if (ja) throw conflito(ja.empreendimentoId === empreendimentoId ? 'Esta imagem já está cadastrada neste empreendimento.' : 'Esta imagem já está cadastrada em OUTRO empreendimento.', 'DUPLICADO');
  await db.$transaction(async (tx) => {
    const { ordem, primeira } = await proximaOrdem(tx, empreendimentoId);
    await tx.empreendimentoImagem.create({ data: { empreendimentoId, url: url.trim(), cloudinaryPublicId: c.publicId, ordem, principal: primeira, formato: c.formato } });
  });
  await registrarAlteracao({ usuario, corretorId: null, acao: 'imagem_registrada', entidade: 'empreendimento', entidadeId: empreendimentoId, titulo: 'Imagem do empreendimento registrada', descricao: e.nome, depois: { url }, evento: 'empreendimento' });
  await atualizarPreparadas([empreendimentoId]);
  return listarImagens(empreendimentoId);
}

async function imagemDoEmpreendimento(empreendimentoId: string, imagemId: string) {
  const i = await getPrisma().empreendimentoImagem.findFirst({ where: { id: imagemId, empreendimentoId } });
  if (!i) throw naoEncontrado('Imagem');
  return i;
}

/** Marca/desmarca para o WhatsApp e define a principal (só uma por empreendimento). */
export async function atualizarImagem(empreendimentoId: string, imagemId: string, d: { enviarWhatsapp?: boolean; principal?: boolean }, usuario: Ator) {
  await imagemDoEmpreendimento(empreendimentoId, imagemId);
  const db = getPrisma();
  await db.$transaction(async (tx) => {
    if (d.principal) await tx.empreendimentoImagem.updateMany({ where: { empreendimentoId, id: { not: imagemId } }, data: { principal: false } });
    await tx.empreendimentoImagem.update({ where: { id: imagemId }, data: { ...(d.enviarWhatsapp === undefined ? {} : { enviarWhatsapp: d.enviarWhatsapp }), ...(d.principal === undefined ? {} : { principal: d.principal }) } });
  });
  await registrarAlteracao({ usuario, corretorId: null, acao: 'imagem_atualizada', entidade: 'empreendimento', entidadeId: empreendimentoId, titulo: 'Imagem do empreendimento atualizada', depois: d, evento: 'empreendimento' });
  await atualizarPreparadas([empreendimentoId]);
  return listarImagens(empreendimentoId);
}

/** Nova ordem de envio: a lista precisa conter exatamente as imagens do empreendimento. */
export async function reordenarImagens(empreendimentoId: string, ids: string[], usuario: Ator) {
  const db = getPrisma();
  const atuais = await db.empreendimentoImagem.findMany({ where: { empreendimentoId }, select: { id: true } });
  const conj = new Set(atuais.map((a) => a.id));
  if (ids.length !== conj.size || new Set(ids).size !== ids.length || ids.some((id) => !conj.has(id))) throw invalido('A nova ordem precisa conter todas as imagens deste empreendimento, uma vez cada.');
  await db.$transaction(ids.map((id, ordem) => db.empreendimentoImagem.update({ where: { id }, data: { ordem } })));
  await registrarAlteracao({ usuario, corretorId: null, acao: 'imagens_reordenadas', entidade: 'empreendimento', entidadeId: empreendimentoId, titulo: 'Ordem das imagens alterada', evento: 'empreendimento' });
  await atualizarPreparadas([empreendimentoId]);
  return listarImagens(empreendimentoId);
}

/** Pasta das imagens enviadas pelo próprio painel. Só estas são apagadas do Cloudinary ao remover. */
const PASTA_DO_PAINEL = 'dione-crm/';

/** Remove a referência. O arquivo só é apagado do Cloudinary se foi enviado pelo painel: os que a equipe organiza lá ficam. */
export async function removerImagemEmpreendimento(empreendimentoId: string, imagemId: string, usuario: Ator) {
  const i = await imagemDoEmpreendimento(empreendimentoId, imagemId);
  const cfg = configCloudinary();
  let aviso: string | null = null;
  if (cfg && i.cloudinaryPublicId?.startsWith(PASTA_DO_PAINEL) && lerUrlCloudinary(i.url)?.cloudName === cfg.cloudName) {
    try {
      await removerImagemCloudinary(cfg, i.cloudinaryPublicId);
    } catch (e) {
      aviso = safeError(e);
    }
  }
  const db = getPrisma();
  await db.$transaction(async (tx) => {
    await tx.empreendimentoImagem.delete({ where: { id: imagemId } });
    if (i.principal) {
      const prox = await tx.empreendimentoImagem.findFirst({ where: { empreendimentoId }, orderBy: { ordem: 'asc' } });
      if (prox) await tx.empreendimentoImagem.update({ where: { id: prox.id }, data: { principal: true } });
    }
  });
  await registrarAlteracao({ usuario, corretorId: null, acao: 'imagem_removida', entidade: 'empreendimento', entidadeId: empreendimentoId, titulo: 'Imagem do empreendimento removida', descricao: aviso ? `Removida do CRM; o Cloudinary não confirmou a exclusão: ${aviso}` : undefined, antes: { url: i.url }, evento: 'empreendimento' });
  publicar({ tipo: 'empreendimento', corretorId: null });
  await atualizarPreparadas([empreendimentoId]);
  return listarImagens(empreendimentoId);
}

// ----------------------------------------------------------------------------- links do site

export const SITE_EMPREENDIMENTOS = 'https://mdioneimoveis.com.br/#empreendimento/';

const compacta = (s: string) => s.replace(/\s+/g, '');
/** Chaves de comparação de um nome/slug: com e sem termos genéricos, sem espaços (o site junta palavras). */
export function chavesNome(nome: string): string[] {
  const n = nome.replace(/[-_]+/g, ' ');
  return [...new Set([compacta(normalizarNome(n)), compacta(chaveComparacao(n))].filter(Boolean))];
}

export type ResultadoLink =
  | { slugSite: string; url: string; situacao: 'ASSOCIADO' | 'JA_ASSOCIADO'; empreendimento: string }
  | { slugSite: string; url: string; situacao: 'PENDENTE'; motivo: string; sugestao?: string }
  | { slugSite: string; url: string; situacao: 'NAO_ENCONTRADO' };

/** Extrai o slug do link do site ("…/#empreendimento/<slug>"). */
export function slugDoLink(url: string): string | null {
  const m = url.trim().match(/^https:\/\/mdioneimoveis\.com\.br\/#empreendimento\/([a-z0-9-]+)\/?$/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Associa cada link ao empreendimento correspondente. `confirmacoes` (slug do site → slug do cadastro) resolve
 * pendências por decisão humana. Com `aplicar: false` só calcula o relatório (simulação).
 */
export async function importarLinks(db: Db, urls: string[], o: { aplicar: boolean; confirmacoes?: Record<string, string> } = { aplicar: false }): Promise<ResultadoLink[]> {
  const emps = await db.empreendimento.findMany({ select: { id: true, nome: true, nomeComercial: true, slug: true, linkSite: true, aliases: { select: { alias: true, statusRevisao: true } } } });
  const chaves = emps.map((e) => ({
    e,
    chaves: new Set([e.nome, e.nomeComercial, e.slug, ...e.aliases.filter((a) => a.statusRevisao !== 'REJEITADO').map((a) => a.alias)].filter((x): x is string => !!x).flatMap(chavesNome)),
  }));
  const porSlug = new Map(emps.filter((e) => e.slug).map((e) => [e.slug!, e]));
  const resultados: ResultadoLink[] = [];
  const usados = new Map(emps.filter((e) => e.linkSite).map((e) => [e.linkSite!, e.id]));

  for (const bruto of urls) {
    const url = bruto.trim();
    const slugSite = slugDoLink(url);
    if (!slugSite) {
      resultados.push({ slugSite: url, url, situacao: 'PENDENTE', motivo: 'link fora do formato https://mdioneimoveis.com.br/#empreendimento/<slug>' });
      continue;
    }
    const confirmado = o.confirmacoes?.[slugSite];
    const alvo = confirmado ? porSlug.get(confirmado) : undefined;
    if (confirmado && !alvo) {
      resultados.push({ slugSite, url, situacao: 'PENDENTE', motivo: `confirmação aponta para "${confirmado}", que não existe no cadastro` });
      continue;
    }
    const k = chavesNome(slugSite);
    const exatos = alvo ? [alvo] : chaves.filter((c) => k.some((x) => c.chaves.has(x))).map((c) => c.e);
    if (exatos.length > 1) {
      resultados.push({ slugSite, url, situacao: 'PENDENTE', motivo: `corresponde a mais de um cadastro (${exatos.map((e) => e.nome).join(', ')})` });
      continue;
    }
    if (!exatos.length) {
      const parecidos = chaves.filter((c) => [...c.chaves].some((x) => x.length >= 4 && k.some((y) => y.length >= 4 && (y.startsWith(x) || x.startsWith(y))))).map((c) => c.e);
      resultados.push(parecidos.length ? { slugSite, url, situacao: 'PENDENTE', motivo: 'nome parecido, mas não idêntico: confirme antes de associar', sugestao: parecidos.map((e) => `${e.nome} (${e.slug})`).join(' ou ') } : { slugSite, url, situacao: 'NAO_ENCONTRADO' });
      continue;
    }
    const e = exatos[0];
    if (e.linkSite === url) {
      resultados.push({ slugSite, url, situacao: 'JA_ASSOCIADO', empreendimento: e.nome });
      continue;
    }
    if (e.linkSite) {
      resultados.push({ slugSite, url, situacao: 'PENDENTE', motivo: `"${e.nome}" já tem outro link (${e.linkSite}); não foi sobrescrito` });
      continue;
    }
    const dono = usados.get(url);
    if (dono && dono !== e.id) {
      resultados.push({ slugSite, url, situacao: 'PENDENTE', motivo: 'este link já está associado a outro empreendimento' });
      continue;
    }
    if (o.aplicar) {
      // Condição no próprio UPDATE: execuções simultâneas nunca sobrescrevem um link já gravado.
      const { count } = await db.empreendimento.updateMany({ where: { id: e.id, linkSite: null }, data: { linkSite: url } });
      if (!count) {
        resultados.push({ slugSite, url, situacao: 'PENDENTE', motivo: `"${e.nome}" recebeu outro link durante a importação; não foi sobrescrito` });
        continue;
      }
    }
    usados.set(url, e.id);
    e.linkSite = url;
    resultados.push({ slugSite, url, situacao: 'ASSOCIADO', empreendimento: e.nome });
  }
  return resultados;
}

/** Edição manual do link do site e da descrição para WhatsApp (não devolve o cadastro à revisão). */
export async function salvarMateriais(empreendimentoId: string, d: { linkSite?: string | null; descricaoWhatsapp?: string | null }, usuario: Ator) {
  const db = getPrisma();
  const e = await db.empreendimento.findUnique({ where: { id: empreendimentoId }, select: { nome: true, linkSite: true, descricaoWhatsapp: true } });
  if (!e) throw naoEncontrado('Empreendimento');
  const dados: { linkSite?: string | null; descricaoWhatsapp?: string | null } = {};
  if (d.linkSite !== undefined && (d.linkSite || null) !== e.linkSite) {
    const link = d.linkSite?.trim() || null;
    if (link) {
      const outro = await db.empreendimento.findFirst({ where: { linkSite: link, id: { not: empreendimentoId } }, select: { nome: true } });
      if (outro) throw conflito(`Este link já está associado a "${outro.nome}".`, 'DUPLICADO');
    }
    dados.linkSite = link;
  }
  if (d.descricaoWhatsapp !== undefined && (d.descricaoWhatsapp?.trim() || null) !== e.descricaoWhatsapp) dados.descricaoWhatsapp = d.descricaoWhatsapp?.trim() || null;
  if (!Object.keys(dados).length) return;
  await db.empreendimento.update({ where: { id: empreendimentoId }, data: dados });
  await registrarAlteracao({
    usuario,
    corretorId: null,
    acao: 'materiais_editados',
    entidade: 'empreendimento',
    entidadeId: empreendimentoId,
    titulo: 'Materiais do empreendimento atualizados',
    descricao: `${e.nome}: ${Object.keys(dados).join(', ')}`,
    antes: Object.fromEntries(Object.keys(dados).map((k) => [k, e[k as keyof typeof e] ?? null])),
    depois: dados,
    evento: 'empreendimento',
  });
}
