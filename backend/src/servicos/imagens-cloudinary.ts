/**
 * Sincroniza as imagens da pasta "empreendimentos" do Cloudinary com os empreendimentos do banco.
 *
 *   rive01.jpg          → empreendimento "Rivê", imagem principal
 *   salvador22002.jpg   → empreendimento "Salvador 220", imagem complementar (vale também salvador-220-02.jpg)
 *   unionbahia.webp     → empreendimento "Union Bahia": sem número, vale como a principal se não houver uma 01
 *
 *  • Só associa quando o nome corresponde a UM empreendimento. Dúvida, repetição ou nome desconhecido fica pendente,
 *    para uma pessoa decidir na tela.
 *  • Imagem já associada nunca muda de empreendimento sozinha: a correção feita por uma pessoa vale sobre o nome do
 *    arquivo. Sincronizar de novo só atualiza endereço e tamanho.
 *  • Usa a tabela que já existe (empreendimento_imagens, public_id único) e nunca apaga nada no Cloudinary.
 */
import { getPrisma } from '../db/client';
import { normalizarNome } from '../db/normalize';
import type { Prisma } from '../generated/prisma/client';
import { safeError } from '../lib/redact';
import { publicar } from '../servidor/eventos';
import { conflito, ErroHttp, invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao } from './atividades';
import { configCloudinary, existentesNoCloudinary, lerUrlCloudinary, listarPastaCloudinary, type RecursoCloudinary } from './cloudinary';
import { chavesNome, MAX_IMAGENS, slugDoLink } from './materiais';
import { atualizarPreparadas } from './preparadas';

type Ator = { id: string; nome: string };

export const PASTA = process.env.CLOUDINARY_PASTA?.trim().replace(/^\/+|\/+$/g, '') || 'empreendimentos';
/** O WhatsApp recebe sempre JPG ou PNG: o WebP é convertido pelo Cloudinary na hora do envio. */
const FORMATOS = new Set(['jpg', 'jpeg', 'png', 'webp']);

export type SituacaoImagem = 'ASSOCIADA' | 'NOVA' | 'PENDENTE' | 'FORA_DO_PADRAO' | 'AUSENTE';

export interface ItemSincronizacao {
  publicId: string;
  arquivo: string;
  url: string;
  /** 1 = principal, 2 = complementar. */
  numero: number | null;
  /** NOVA = seria associada (simulação) ou acabou de ser. */
  situacao: SituacaoImagem;
  empreendimento: { id: string; nome: string } | null;
  enviarWhatsapp: boolean | null;
  motivo: string | null;
  /** Para decidir as pendências. */
  candidatos: { id: string; nome: string }[];
}

/**
 * "salvador22001" ou "salvador-220-01" → base "salvador220"/"salvador-220", número 1. O número é sempre "01" a "09": sem o
 * zero, "trairi517" seria lido como a imagem 7 de "trairi51". Extensão e sufixo aleatório do Cloudinary são ignorados.
 */
export function lerNomeArquivo(nome: string): { base: string; numero: number } | null {
  const m = semExtensao(nome).match(/^(.+?)[-_. ]*0([1-9])(?:_[a-z0-9]{6})?$/i);
  return m ? { base: m[1], numero: Number(m[2]) } : null;
}

const semExtensao = (nome: string) => nome.trim().replace(/\.(jpe?g|png|webp|heic)$/i, '');

const compacta = (s: string) => normalizarNome(s.replace(/[-_]+/g, ' ')).replace(/\s+/g, '');

async function carregarNomes() {
  const emps = await getPrisma().empreendimento.findMany({ select: { id: true, nome: true, nomeComercial: true, slug: true, linkSite: true, aliases: { where: { statusRevisao: 'APROVADO' }, select: { alias: true } } } });
  return emps.map((e) => {
    const nomes = [e.nome, e.nomeComercial, e.slug, e.linkSite ? slugDoLink(e.linkSite) : null, ...e.aliases.map((a) => a.alias)].filter((x): x is string => !!x);
    return { id: e.id, nome: e.nome, completos: new Set(nomes.map(compacta)), chaves: new Set(nomes.flatMap(chavesNome)) };
  });
}
type Nomes = Awaited<ReturnType<typeof carregarNomes>>;

/** Primeiro o nome inteiro; só sem nenhum igual vale o nome sem termos genéricos ("Edifício", "Residencial"…). */
function procurar(nomes: Nomes, base: string): { exatos: Nomes; parecidos: Nomes } {
  const completo = compacta(base);
  const iguais = nomes.filter((n) => n.completos.has(completo));
  if (iguais.length) return { exatos: iguais, parecidos: [] };
  const k = chavesNome(base);
  const exatos = nomes.filter((n) => k.some((x) => n.chaves.has(x)));
  if (exatos.length) return { exatos, parecidos: [] };
  return { exatos: [], parecidos: nomes.filter((n) => [...n.chaves].some((x) => x.length >= 4 && k.some((y) => y.length >= 4 && (y.startsWith(x) || x.startsWith(y))))) };
}

const so = (n: { id: string; nome: string }) => ({ id: n.id, nome: n.nome });

/** Com `aplicar: false` só mostra o que aconteceria. */
export async function sincronizarImagens(o: { aplicar: boolean; usuario?: Ator }): Promise<{ aplicada: boolean; pasta: string; itens: ItemSincronizacao[]; resumo: Record<SituacaoImagem, number> }> {
  const { recursos, listagemCompleta } = await listar();
  const db = getPrisma();
  const [nomes, existentes] = await Promise.all([
    carregarNomes(),
    db.empreendimentoImagem.findMany({ where: { OR: [{ cloudinaryPublicId: { in: recursos.map((r) => r.publicId) } }, { cloudinaryPublicId: { startsWith: `${PASTA}/` } }, { NOT: { cloudinaryPublicId: { contains: '/' } } }] }, include: { empreendimento: { select: { id: true, nome: true } } } }),
  ]);
  const porId = new Map(existentes.map((x) => [x.cloudinaryPublicId!, x]));
  const itens: ItemSincronizacao[] = [];
  const novas: { r: RecursoCloudinary; numero: number; semNumero: boolean; alvo: { id: string; nome: string }; item: ItemSincronizacao }[] = [];
  let mudou = false;

  for (const r of [...recursos].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))) {
    const lido = lerNomeArquivo(r.nome);
    const item: ItemSincronizacao = { publicId: r.publicId, arquivo: r.nome, url: r.url, numero: lido?.numero ?? null, situacao: 'PENDENTE', empreendimento: null, enviarWhatsapp: null, motivo: null, candidatos: [] };
    itens.push(item);
    const atual = porId.get(r.publicId);
    if (atual) {
      Object.assign(item, { situacao: 'ASSOCIADA', empreendimento: atual.empreendimento, enviarWhatsapp: atual.enviarWhatsapp, motivo: atual.enviarWhatsapp ? null : 'Desmarcada: não é enviada pelo WhatsApp.' });
      const dados = { url: r.url, largura: r.largura, altura: r.altura, formato: r.formato, bytes: r.bytes };
      if (o.aplicar && (Object.keys(dados) as (keyof typeof dados)[]).some((k) => atual[k] !== dados[k])) {
        await db.empreendimentoImagem.update({ where: { id: atual.id }, data: dados });
        mudou = true;
      }
      continue;
    }
    if (!FORMATOS.has((r.formato ?? '').toLowerCase())) {
      Object.assign(item, { situacao: 'FORA_DO_PADRAO', motivo: 'Use imagens JPG, PNG ou WebP.' });
      continue;
    }
    if (lido && lido.numero > 2) {
      Object.assign(item, { situacao: 'FORA_DO_PADRAO', motivo: 'Só as imagens 01 e 02 são usadas.' });
      continue;
    }
    const { exatos, parecidos } = procurar(nomes, lido?.base ?? semExtensao(r.nome));
    if (!lido && exatos.length !== 1) {
      Object.assign(item, { situacao: 'FORA_DO_PADRAO', motivo: 'Nome fora do padrão "empreendimento01".' });
      continue;
    }
    if (exatos.length === 1) novas.push({ r, numero: lido?.numero ?? 1, semNumero: !lido, alvo: so(exatos[0]), item });
    else if (exatos.length) Object.assign(item, { motivo: 'O nome corresponde a mais de um empreendimento.', candidatos: exatos.map(so) });
    else Object.assign(item, { motivo: parecidos.length ? 'Nome parecido, mas não igual ao de nenhum empreendimento.' : 'Nenhum empreendimento cadastrado com este nome.', candidatos: parecidos.map(so) });
  }

  // Sem número no nome, só vale como principal quando o empreendimento não tem uma 01.
  const com01 = new Set([...novas.filter((n) => !n.semNumero && n.numero === 1).map((n) => n.alvo.id), ...existentes.filter((x) => x.principal).map((x) => x.empreendimentoId)]);
  const aceitas = novas.filter((n) => {
    if (!n.semNumero) return true;
    if (com01.has(n.alvo.id)) Object.assign(n.item, { situacao: 'FORA_DO_PADRAO', motivo: 'Sem número no nome, e o empreendimento já tem a imagem principal.' });
    else n.item.numero = 1;
    return !com01.has(n.alvo.id);
  });

  const vezes = new Map<string, number>();
  for (const n of aceitas) vezes.set(`${n.alvo.id}:${n.numero}`, (vezes.get(`${n.alvo.id}:${n.numero}`) ?? 0) + 1);
  for (const n of aceitas) {
    if (vezes.get(`${n.alvo.id}:${n.numero}`)! > 1) {
      Object.assign(n.item, { motivo: `Há mais de um arquivo para a imagem 0${n.numero} deste empreendimento.`, candidatos: [n.alvo] });
      continue;
    }
    if (o.aplicar) {
      // A sem número entra depois das que já existem: só vira a principal se for a única.
      const erro = await associar(n.r, n.semNumero ? null : n.numero, n.alvo.id);
      if (erro) {
        Object.assign(n.item, { motivo: erro, candidatos: [n.alvo] });
        continue;
      }
      mudou = true;
    }
    Object.assign(n.item, { situacao: 'NOVA', empreendimento: n.alvo, enviarWhatsapp: true });
  }

  // Sumiu do Cloudinary: o endereço não abre mais, então não pode seguir marcada para envio.
  const vistos = new Set(recursos.map((r) => r.publicId));
  if (listagemCompleta)
    for (const x of await sumidas(existentes.filter((e) => !vistos.has(e.cloudinaryPublicId!)))) {
      if (o.aplicar && x.enviarWhatsapp) {
        await db.empreendimentoImagem.update({ where: { id: x.id }, data: { enviarWhatsapp: false } });
        mudou = true;
      }
      itens.push({ publicId: x.cloudinaryPublicId!, arquivo: x.cloudinaryPublicId!.split('/').pop()!, url: x.url, numero: null, situacao: 'AUSENTE', empreendimento: x.empreendimento, enviarWhatsapp: o.aplicar ? false : x.enviarWhatsapp, motivo: 'Não está mais na pasta do Cloudinary: não é enviada pelo WhatsApp.', candidatos: [] });
    }

  const resumo = { ASSOCIADA: 0, NOVA: 0, PENDENTE: 0, FORA_DO_PADRAO: 0, AUSENTE: 0 } as Record<SituacaoImagem, number>;
  for (const i of itens) resumo[i.situacao]++;
  if (o.aplicar && o.usuario) await registrarAlteracao({ usuario: o.usuario, corretorId: null, acao: 'imagens_sincronizadas', entidade: 'empreendimento', titulo: 'Imagens do Cloudinary sincronizadas', descricao: `${resumo.NOVA} nova(s), ${resumo.ASSOCIADA} já associada(s), ${resumo.PENDENTE} pendente(s)`, depois: resumo, evento: 'empreendimento' });
  else if (mudou) publicar({ tipo: 'empreendimento', corretorId: null });
  // As mensagens prontas na ficha passam a levar as imagens de agora (as que não mudaram ficam como estão).
  if (o.aplicar) await atualizarPreparadas(itens.flatMap((i) => i.empreendimento?.id ?? []));
  return { aplicada: o.aplicar, pasta: PASTA, itens, resumo };
}

/** Uma pessoa escolhe (ou corrige) o empreendimento de uma imagem da pasta. */
export async function associarImagem(publicId: string, empreendimentoId: string, usuario: Ator) {
  const db = getPrisma();
  const e = await db.empreendimento.findUnique({ where: { id: empreendimentoId }, select: { nome: true } });
  if (!e) throw naoEncontrado('Empreendimento');
  // Endereço e tamanho vêm sempre do Cloudinary, nunca do que o navegador mandou.
  const r = (await listar()).recursos.find((x) => x.publicId === publicId);
  if (!r) throw naoEncontrado('Imagem na pasta do Cloudinary');
  if (!FORMATOS.has((r.formato ?? '').toLowerCase())) throw invalido('Use imagens JPG, PNG ou WebP.');
  const antes = await db.empreendimentoImagem.findUnique({ where: { cloudinaryPublicId: publicId }, include: { empreendimento: { select: { nome: true } } } });
  if (antes?.empreendimentoId !== empreendimentoId) {
    const erro = await associar(r, lerNomeArquivo(r.nome)?.numero ?? null, empreendimentoId, antes?.id);
    if (erro) throw conflito(erro);
    await registrarAlteracao({ usuario, corretorId: null, acao: 'imagem_associada', entidade: 'empreendimento', entidadeId: empreendimentoId, titulo: 'Imagem associada ao empreendimento', descricao: `${r.nome} → ${e.nome}`, antes: antes ? { empreendimento: antes.empreendimento.nome } : undefined, depois: { empreendimento: e.nome, publicId }, evento: 'empreendimento' });
    await atualizarPreparadas([empreendimentoId, ...(antes ? [antes.empreendimentoId] : [])]);
  }
  return sincronizarImagens({ aplicar: false });
}

/**
 * Das imagens associadas que a pasta não mostrou, as que não existem mais. Nas contas em que a pasta faz parte do
 * public_id, basta não estar na lista. Nas atuais, o public_id não diz a pasta, então a conta é consultada: uma imagem
 * cadastrada pelo endereço, de outra pasta, continua valendo.
 */
async function sumidas<T extends { cloudinaryPublicId: string | null; url: string }>(fora: T[]): Promise<T[]> {
  const cfg = configCloudinary()!;
  const semPasta = fora.filter((x) => !x.cloudinaryPublicId!.includes('/') && lerUrlCloudinary(x.url)?.cloudName === cfg.cloudName);
  let existem: Set<string> | null = null;
  try {
    if (semPasta.length) existem = await existentesNoCloudinary(cfg, semPasta.map((x) => x.cloudinaryPublicId!));
  } catch {
    // Sem confirmação, nada é dado como ausente.
  }
  return fora.filter((x) => (x.cloudinaryPublicId!.includes('/') ? true : semPasta.includes(x) && !!existem && !existem.has(x.cloudinaryPublicId!)));
}

async function listar() {
  const cfg = configCloudinary();
  if (!cfg) throw new ErroHttp(409, 'O Cloudinary ainda não foi configurado no servidor (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET).', 'CLOUDINARY_NAO_CONFIGURADO');
  try {
    return await listarPastaCloudinary(cfg, PASTA);
  } catch (e) {
    throw new ErroHttp(424, `Não foi possível ler a pasta "${PASTA}": ${safeError(e, [cfg.apiSecret, cfg.apiKey])}`, 'CLOUDINARY_FALHOU');
  }
}

/** Grava a associação. A 01 vira a principal e a 02 vem logo depois; as demais imagens do empreendimento vão para o fim. */
async function associar(r: RecursoCloudinary, numero: number | null, empreendimentoId: string, moverId?: string): Promise<string | null> {
  return getPrisma().$transaction(async (tx: Prisma.TransactionClient) => {
    // Uma associação por vez em cada empreendimento: a ordem é recalculada a partir das que já existem.
    await tx.$executeRaw`SELECT 1 FROM "empreendimentos" WHERE "id" = ${empreendimentoId}::uuid FOR UPDATE`;
    const outras = await tx.empreendimentoImagem.findMany({ where: { empreendimentoId, NOT: { cloudinaryPublicId: r.publicId } }, orderBy: [{ principal: 'desc' }, { ordem: 'asc' }, { criadoEm: 'asc' }] });
    if (outras.length >= MAX_IMAGENS) return `Cada empreendimento pode ter até ${MAX_IMAGENS} imagens.`;
    const dados = { empreendimentoId, url: r.url, largura: r.largura, altura: r.altura, formato: r.formato, bytes: r.bytes, enviarWhatsapp: true, principal: false };
    let id: string;
    if (moverId) {
      const antiga = await tx.empreendimentoImagem.findUniqueOrThrow({ where: { id: moverId } });
      await tx.empreendimentoImagem.update({ where: { id: moverId }, data: dados });
      if (antiga.principal) {
        const proxima = await tx.empreendimentoImagem.findFirst({ where: { empreendimentoId: antiga.empreendimentoId }, orderBy: { ordem: 'asc' } });
        if (proxima) await tx.empreendimentoImagem.update({ where: { id: proxima.id }, data: { principal: true } });
      }
      id = moverId;
    } else {
      const { count } = await tx.empreendimentoImagem.createMany({ data: [{ ...dados, cloudinaryPublicId: r.publicId }], skipDuplicates: true });
      if (!count) return null; // outra sincronização acabou de gravar a mesma imagem
      id = (await tx.empreendimentoImagem.findUniqueOrThrow({ where: { cloudinaryPublicId: r.publicId }, select: { id: true } })).id;
    }
    const numeroDe = (publicId: string | null) => (publicId && (publicId.startsWith(`${PASTA}/`) || !publicId.includes('/')) ? (lerNomeArquivo(publicId.split('/').pop()!)?.numero ?? null) : null);
    const antesDela = numero === 1 ? 0 : numero === 2 ? Math.min(outras.length, outras.length && (outras[0].principal || numeroDe(outras[0].cloudinaryPublicId) === 1) ? 1 : 0) : outras.length;
    const ordem = [...outras.slice(0, antesDela).map((x) => x.id), id, ...outras.slice(antesDela).map((x) => x.id)];
    for (const [i, x] of ordem.entries()) await tx.empreendimentoImagem.update({ where: { id: x }, data: { ordem: i, principal: i === 0 } });
    return null;
  });
}
