/**
 * Empreendimentos e books no painel administrativo: listagem, edição, aprovação, upload de PDFs,
 * processamento (mesma extração local dos scripts books:*) com progresso e prévia da mensagem.
 * Regra central: só o que está APROVADO (e sem "conferir") entra em mensagens.
 */
import fs from 'node:fs';
import path from 'node:path';
import { caminhoExtracao } from '../books/analise';
import { type ArquivoBook, BOOKS_DIR, DATA_DIR, EXTRACAO_DIR, listarBooks } from '../books/catalogo';
import { extrairBruto } from '../books/extrator';
import { importarBooks } from '../books/importador';
import { interpretar } from '../books/interpretador';
import { aprovarEmpreendimento } from '../books/revisao';
import { getPrisma } from '../db/client';
import { normalizarNome } from '../db/normalize';
import { registrarOcorrencia } from '../db/repositorio';
import type { Prisma } from '../generated/prisma/client';
import { PROJECT_ROOT } from '../lib/config';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { conflito, ErroHttp, invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao, registrarAtividade } from './atividades';
import { imagemDoEmpreendimento } from './imagens';
import { configCloudinary } from './cloudinary';
import { listarImagens } from './materiais';
import { CORPO_GENERICO, CORPO_PADRAO, gerarMensagem, imagensParaEnvio, preencher, SEGUNDA_PADRAO, textoCompleto, VARIAVEIS_EMPREENDIMENTO, valoresEmpreendimento } from './mensagens';
import { saudacao } from './tempo';

type Ator = { id: string; nome: string };
export type StatusEmpreendimento = 'AGUARDANDO_PROCESSAMENTO' | 'PROCESSANDO' | 'AGUARDANDO_REVISAO' | 'APROVADO' | 'ERRO';

// ----------------------------------------------------------------------------- processamento (estado em memória)

export interface Processamento {
  emAndamento: boolean;
  etapa: string;
  total: number;
  concluidos: number;
  atual: string | null;
  erros: { arquivo: string; erro: string }[];
  iniciadoEm: string | null;
  concluidoEm: string | null;
}
let proc: Processamento = { emAndamento: false, etapa: 'Aguardando', total: 0, concluidos: 0, atual: null, erros: [], iniciadoEm: null, concluidoEm: null };
let execucao: Promise<void> | null = null;
export const progressoBooks = (): Processamento => ({ ...proc, erros: [...proc.erros] });
export const aguardarProcessamento = () => execucao ?? Promise.resolve();

const atualizarProc = (p: Partial<Processamento>) => {
  proc = { ...proc, ...p };
  publicar({ tipo: 'books', corretorId: null });
};

// ----------------------------------------------------------------------------- leitura

const INCLUIR = {
  books: { where: { vigente: true }, orderBy: { criadoEm: 'desc' as const }, take: 1 },
  _count: { select: { tipologias: true, infosComerciais: true } },
} satisfies Prisma.EmpreendimentoInclude;
type ComBook = Prisma.EmpreendimentoGetPayload<{ include: typeof INCLUIR }>;

function statusDe(e: ComBook): StatusEmpreendimento {
  const b = e.books[0];
  if (b?.nomeArquivo && proc.emAndamento && proc.atual === b.nomeArquivo) return 'PROCESSANDO';
  if (e.statusRevisao === 'APROVADO') return 'APROVADO';
  if (b?.statusProcessamento === 'FALHOU') return 'ERRO';
  if (b?.statusProcessamento === 'PENDENTE') return 'AGUARDANDO_PROCESSAMENTO';
  return 'AGUARDANDO_REVISAO';
}

const resumo = (e: ComBook) => ({
  id: e.id,
  nome: e.nome,
  cidade: e.cidade,
  estado: e.estado,
  bairro: e.bairro,
  status: statusDe(e),
  resumoCurto: e.resumoCurto,
  tipologias: e._count.tipologias,
  itens: e._count.infosComerciais,
  temBook: e.books.length > 0,
  atualizadoEm: e.atualizadoEm.toISOString(),
});

export async function listarEmpreendimentos(busca?: string) {
  const b = busca?.trim();
  const xs = await getPrisma().empreendimento.findMany({
    where: { ativo: true, ...(b ? { OR: [{ nome: { contains: b, mode: 'insensitive' } }, { cidade: { contains: b, mode: 'insensitive' } }, { nomeComercial: { contains: b, mode: 'insensitive' } }] } : {}) },
    include: INCLUIR,
    orderBy: { nome: 'asc' },
  });
  return xs.map(resumo);
}

export const opcoesEmpreendimentos = () => getPrisma().empreendimento.findMany({ where: { ativo: true }, select: { id: true, nome: true }, orderBy: { nome: 'asc' } });

async function carregar(id: string) {
  const e = await getPrisma().empreendimento.findUnique({ where: { id }, include: INCLUIR });
  if (!e) throw naoEncontrado('Empreendimento');
  return e;
}

export async function detalheEmpreendimento(id: string) {
  const db = getPrisma();
  const e = await carregar(id);
  const [tipologias, itens] = await Promise.all([
    db.tipologia.findMany({ where: { empreendimentoId: id }, orderBy: [{ areaPrivativaM2: 'asc' }, { rotulo: 'asc' }] }),
    db.infoComercial.findMany({ where: { empreendimentoId: id }, orderBy: [{ categoria: 'asc' }, { valorTexto: 'asc' }] }),
  ]);
  const b = e.books[0];
  return {
    ...resumo(e),
    nomeComercial: e.nomeComercial,
    endereco: e.endereco,
    descricao: e.descricao,
    resumoComercial: e.resumoComercial,
    previsaoEntrega: e.previsaoEntregaTexto,
    linkOficial: e.linkOficial,
    revisadoPor: e.revisadoPor,
    revisadoEm: e.revisadoEm?.toISOString() ?? null,
    book: b ? { id: b.id, arquivo: b.nomeArquivo ?? b.titulo, paginas: b.paginas, processadoEm: b.processadoEm?.toISOString() ?? null, tamanhoBytes: b.tamanhoBytes === null ? null : Number(b.tamanhoBytes) } : null,
    tipologiasLista: tipologias.map((t) => ({ id: t.id, rotulo: t.rotulo, areaPrivativaM2: t.areaPrivativaM2 === null ? null : Number(t.areaPrivativaM2), quartos: t.quartos, suites: t.suites, vagas: t.vagas, conferir: t.conferir, status: t.statusRevisao })),
    itensLista: itens.map((i) => ({ id: i.id, categoria: i.categoria, valor: i.valorTexto, conferir: i.conferir, status: i.statusRevisao })),
    pendencias: Array.isArray(e.pendencias) ? e.pendencias.length : 0,
    temImagem: !!imagemDoEmpreendimento(id),
    linkSite: e.linkSite,
    descricaoWhatsapp: e.descricaoWhatsapp,
    imagens: await listarImagens(id),
    cloudinaryConfigurado: !!configCloudinary(),
  };
}

/** Caminho do PDF vigente, sempre dentro da pasta dos books (nunca fora dela). */
export async function arquivoBook(id: string): Promise<{ caminho: string; nome: string } | null> {
  const b = (await carregar(id)).books[0];
  if (!b?.nomeArquivo) return null;
  const nome = path.basename(b.nomeArquivo);
  const caminho = path.join(BOOKS_DIR, nome);
  return fs.existsSync(caminho) ? { caminho, nome } : null;
}

// ----------------------------------------------------------------------------- escrita

export interface Edicao {
  nome?: string;
  nomeComercial?: string | null;
  cidade?: string | null;
  estado?: string | null;
  bairro?: string | null;
  endereco?: string | null;
  resumoCurto?: string | null;
  resumoComercial?: string | null;
  previsaoEntrega?: string | null;
  linkOficial?: string | null;
}

function colunas(d: Edicao): Record<string, string | null> {
  const { previsaoEntrega, ...resto } = d;
  const c: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(resto)) if (v !== undefined) c[k] = k === 'estado' && v ? v.toUpperCase() : v;
  if (previsaoEntrega !== undefined) c.previsaoEntregaTexto = previsaoEntrega;
  return c;
}

async function exigirNomeLivre(nome: string, exceto?: string) {
  const ja = await getPrisma().empreendimento.findUnique({ where: { nomeNormalizado: normalizarNome(nome) }, select: { id: true } });
  if (ja && ja.id !== exceto) throw conflito('Já existe um empreendimento com esse nome.', 'DUPLICADO');
}

export async function criarEmpreendimento(d: Edicao & { nome: string }, usuario: Ator) {
  await exigirNomeLivre(d.nome);
  const dados = colunas(d);
  const e = await getPrisma().empreendimento.create({
    data: { ...dados, nome: d.nome, nomeNormalizado: normalizarNome(d.nome), origemDados: 'MANUAL', camposManuais: Object.keys(dados).filter((k) => k !== 'nome' && dados[k] !== null) } as Prisma.EmpreendimentoCreateInput,
    include: INCLUIR,
  });
  await registrarAlteracao({ usuario, corretorId: null, acao: 'empreendimento_criado', entidade: 'empreendimento', entidadeId: e.id, titulo: 'Empreendimento cadastrado', descricao: e.nome, depois: dados, evento: 'empreendimento' });
  return resumo(e);
}

/** Campos editados viram "manuais" (reprocessar o book não os sobrescreve). Editar um APROVADO o devolve à revisão. */
export async function editarEmpreendimento(id: string, d: Edicao, usuario: Ator) {
  const e = await carregar(id);
  const novos = colunas(d);
  const alterados = Object.keys(novos).filter((k) => (novos[k] || null) !== ((e as unknown as Record<string, unknown>)[k] ?? null));
  if (!alterados.length) return detalheEmpreendimento(id);
  const dados: Record<string, unknown> = Object.fromEntries(alterados.map((k) => [k, novos[k]]));
  if (alterados.includes('nome')) {
    await exigirNomeLivre(novos.nome!, id);
    dados.nomeNormalizado = normalizarNome(novos.nome!);
  }
  if (alterados.includes('previsaoEntregaTexto')) dados.previsaoEntrega = null;
  const reabre = e.statusRevisao === 'APROVADO';
  await getPrisma().empreendimento.update({
    where: { id },
    data: {
      ...dados,
      camposManuais: [...new Set([...e.camposManuais, ...alterados.filter((k) => k !== 'nome'), ...(alterados.includes('previsaoEntregaTexto') ? ['previsaoEntrega'] : [])])],
      ...(reabre ? { statusRevisao: 'PENDENTE', observacaoRevisao: `Editado por ${usuario.nome}: ${alterados.join(', ')}` } : {}),
    },
  });
  await registrarAlteracao({
    usuario,
    corretorId: null,
    acao: 'empreendimento_editado',
    entidade: 'empreendimento',
    entidadeId: id,
    titulo: 'Empreendimento editado',
    descricao: `${e.nome}: ${alterados.join(', ')}${reabre ? ' — voltou para revisão' : ''}`,
    antes: Object.fromEntries(alterados.map((k) => [k, (e as unknown as Record<string, unknown>)[k] ?? null])),
    depois: Object.fromEntries(alterados.map((k) => [k, novos[k]])),
    evento: 'empreendimento',
  });
  return detalheEmpreendimento(id);
}

export async function aprovar(id: string, usuario: Ator) {
  const e = await carregar(id);
  await aprovarEmpreendimento(getPrisma(), id, { revisor: usuario.nome });
  await registrarAtividade({ corretorId: null, tipo: 'EMPREENDIMENTO_APROVADO', titulo: 'Empreendimento aprovado', descricao: e.nome, gravidade: 'SUCESSO', usuario, evento: 'empreendimento' });
  return detalheEmpreendimento(id);
}

export async function previaEmpreendimento(id: string, corretorId?: string) {
  const db = getPrisma();
  await carregar(id);
  const nomeCliente = 'Mariana Souza';
  // Com corretor: exatamente a escolha do envio (modelo, imagens e materiais pendentes).
  if (corretorId) {
    const g = await gerarMensagem(db, { corretorId, nomeCliente, empreendimentoId: id });
    if (g) {
      const emp = await valoresEmpreendimento(db, id);
      // "faltando": o que impede o modelo preferido (padrão ou do empreendimento) de ser usado.
      const preferido = (await db.modeloWhatsapp.findMany({ where: { corretorId, ativo: true, excluidoEm: null, OR: [{ escopo: 'PADRAO' }, { escopo: 'EMPREENDIMENTO', empreendimentoId: id }] }, orderBy: { atualizadoEm: 'desc' } })).sort((a, b) => (a.escopo === 'EMPREENDIMENTO' ? -1 : 0) - (b.escopo === 'EMPREENDIMENTO' ? -1 : 0))[0];
      const valores = { ...Object.fromEntries(VARIAVEIS_EMPREENDIMENTO.map((v) => [v, null])), ...(emp ?? {}) };
      const faltando = preferido ? preencher(textoCompleto(preferido.corpo, preferido.segundaMensagem), { ...valores, saudacao: 'x', primeiro_nome: 'x', nome_cliente: 'x', nome_corretor: 'x' }).faltando : [];
      return { texto: g.texto, segunda: g.segunda, variaveis: {}, faltando, imagens: g.midias.map((m) => m.url), link: emp?.link_empreendimento ?? null, pendencias: g.pendencias, modelo: g.modelo.nome };
    }
  }
  const base = { saudacao: saudacao(new Date(), AMBIENTE.fusoPadrao), primeiro_nome: 'Mariana', nome_cliente: nomeCliente, nome_corretor: '(nome do corretor)' };
  const emp = await valoresEmpreendimento(db, id);
  const valores: Record<string, string | null> = { ...base, ...(emp ?? Object.fromEntries(VARIAVEIS_EMPREENDIMENTO.map((v) => [v, null]))) };
  const r = preencher(CORPO_PADRAO, valores);
  const texto = r.faltando.length ? preencher(CORPO_GENERICO, valores).texto : r.texto;
  const segunda = !r.faltando.length && emp?.link_empreendimento ? preencher(SEGUNDA_PADRAO, valores).texto : null;
  const imagens = emp ? await imagensParaEnvio(db, id) : [];
  const pendencias = emp ? [...(emp.link_empreendimento ? [] : ['link do site']), ...(imagens.length ? [] : ['imagens para o WhatsApp'])] : [];
  return { texto, segunda, variaveis: Object.fromEntries(Object.entries(valores).map(([k, v]) => [k, v ?? ''])), faltando: r.faltando, imagens: imagens.map((i) => i.url), link: emp?.link_empreendimento ?? null, pendencias, modelo: null };
}

// ----------------------------------------------------------------------------- upload e processamento

/** Nome de arquivo seguro: sem diretórios nem caracteres inválidos. (multer entrega latin1.) */
export function nomeSeguro(original: string): string {
  const utf8 = Buffer.from(original, 'latin1').toString('utf8');
  const nome = utf8.includes('\uFFFD') ? original : utf8;
  return path
    .basename(nome.replace(/\\/g, '/'))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 180);
}

export async function receberBooks(arquivos: { originalname: string; path: string; size: number }[], usuario: Ator) {
  fs.mkdirSync(BOOKS_DIR, { recursive: true });
  const existentes = await listarBooks();
  const recebidos: string[] = [];
  const rejeitados: { arquivo: string; motivo: string }[] = [];
  for (const a of arquivos) {
    const nome = nomeSeguro(a.originalname);
    const rejeitar = (motivo: string) => {
      rejeitados.push({ arquivo: nome || 'arquivo', motivo });
      fs.rmSync(a.path, { force: true });
    };
    if (!/\.pdf$/i.test(nome)) {
      rejeitar('Apenas arquivos PDF são aceitos');
      continue;
    }
    const fd = fs.openSync(a.path, 'r');
    const cab = Buffer.alloc(5);
    fs.readSync(fd, cab, 0, 5, 0);
    fs.closeSync(fd);
    if (cab.toString('latin1') !== '%PDF-') {
      rejeitar('O conteúdo não é um PDF válido');
      continue;
    }
    if (proc.emAndamento && proc.atual === nome) {
      rejeitar('Este arquivo está sendo processado agora');
      continue;
    }
    const destino = path.join(BOOKS_DIR, nome);
    const anterior = existentes.find((x) => x.arquivo.toLowerCase() === nome.toLowerCase());
    if (anterior) {
      // Nova versão do mesmo book: o PDF anterior é guardado, nunca apagado.
      const dir = path.join(DATA_DIR, 'versoes-anteriores');
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(anterior.caminho, path.join(dir, `${anterior.sha256.slice(0, 12)}-${anterior.arquivo}`));
    }
    fs.copyFileSync(a.path, anterior ? anterior.caminho : destino);
    fs.rmSync(a.path, { force: true });
    recebidos.push(anterior ? anterior.arquivo : nome);
  }
  if (recebidos.length) await registrarAlteracao({ usuario, corretorId: null, acao: 'books_enviados', entidade: 'book', titulo: 'Books enviados', descricao: recebidos.join(', ').slice(0, 1000), depois: { arquivos: recebidos }, evento: 'books' });
  return { recebidos, rejeitados };
}

/** Inicia o processamento em segundo plano. Sem lista: arquivos da pasta cujo conteúdo ainda não está no banco. */
export async function processarBooks(nomes: string[] | undefined, usuario: Ator, forcar = false): Promise<Processamento> {
  if (proc.emAndamento) throw conflito('Já existe um processamento em andamento. Aguarde a conclusão.', 'EM_ANDAMENTO');
  // Marca antes do primeiro await: duas requisições simultâneas não iniciam dois processamentos.
  proc = { emAndamento: true, etapa: 'Verificando arquivos', total: 0, concluidos: 0, atual: null, erros: [], iniciadoEm: new Date().toISOString(), concluidoEm: null };
  try {
    fs.mkdirSync(BOOKS_DIR, { recursive: true });
    const todos = (await listarBooks()).filter((b) => b.ehPdf);
    let lista: ArquivoBook[];
    if (nomes?.length) {
      const desconhecido = nomes.find((n) => !todos.some((b) => b.arquivo === n));
      if (desconhecido) throw invalido(`Arquivo não encontrado: ${desconhecido}`);
      lista = todos.filter((b) => nomes.includes(b.arquivo));
    } else {
      const noBanco = new Set((await getPrisma().bookEmpreendimento.findMany({ select: { hashArquivo: true } })).map((b) => b.hashArquivo));
      lista = todos.filter((b) => !noBanco.has(b.sha256));
    }
    atualizarProc(lista.length ? { total: lista.length, etapa: 'Lendo PDFs' } : { emAndamento: false, etapa: 'Nada pendente', concluidoEm: new Date().toISOString() });
    if (lista.length) execucao = executar(lista, usuario, forcar).finally(() => (execucao = null));
    return progressoBooks();
  } catch (e) {
    atualizarProc({ emAndamento: false, etapa: 'Falhou ao iniciar', concluidoEm: new Date().toISOString() });
    throw e;
  }
}

async function executar(lista: ArquivoBook[], usuario: Ator, forcar: boolean) {
  fs.mkdirSync(EXTRACAO_DIR, { recursive: true });
  const erros: Processamento['erros'] = [];
  for (const [i, book] of lista.entries()) {
    try {
      const repetido = await getPrisma().bookEmpreendimento.findFirst({ where: { hashArquivo: book.sha256, nomeArquivo: { not: book.arquivo } }, select: { nomeArquivo: true } });
      if (repetido) throw new Error(`conteúdo idêntico ao book "${repetido.nomeArquivo}", já cadastrado`);
      atualizarProc({ atual: book.arquivo, etapa: 'Extraindo texto e imagens' });
      const bruto = await extrairBruto(book);
      if (!bruto.paginas.length) throw new Error(bruto.problemas.join(' · ') || 'nenhuma página lida');
      atualizarProc({ etapa: 'Interpretando informações' });
      const r = interpretar(book, bruto);
      fs.writeFileSync(caminhoExtracao(r.empreendimento.slug), JSON.stringify({ ...r, analise: { importavel: true, conteudoIdenticoA: [], nomesParecidos: [] } }, null, 2));
      atualizarProc({ etapa: 'Gravando no banco de dados' });
      const { resultados } = await importarBooks({ filtro: book.arquivo, forcar });
      const ruim = resultados.find((x) => x.resultado === 'ERRO' || x.resultado === 'IGNORADO');
      if (ruim) throw new Error(ruim.erro ?? String(ruim.detalhes.motivo ?? 'não importado'));
      if (!resultados.length) throw new Error('a extração não gerou dados para importar');
    } catch (e) {
      const erro = safeError(e);
      erros.push({ arquivo: book.arquivo, erro });
      await registrarOcorrencia(getPrisma(), { severidade: 'ERRO', categoria: 'INTERNO', codigo: 'PROCESSAMENTO_BOOK', mensagem: `Falha ao processar ${book.arquivo}: ${erro}`.slice(0, 1000) }).catch(() => undefined);
    }
    atualizarProc({ concluidos: i + 1, erros: [...erros] });
    publicar({ tipo: 'empreendimento', corretorId: null });
  }
  atualizarProc({ emAndamento: false, atual: null, etapa: erros.length ? 'Concluído com erros' : 'Concluído', concluidoEm: new Date().toISOString() });
  await registrarAtividade({
    corretorId: null,
    tipo: 'BOOKS_PROCESSADOS',
    titulo: erros.length ? 'Processamento de books concluído com erros' : 'Processamento de books concluído',
    descricao: `${lista.length - erros.length} de ${lista.length} arquivo(s) processado(s). As informações novas aguardam revisão.`,
    gravidade: erros.length ? 'AVISO' : 'SUCESSO',
    usuario,
    evento: 'empreendimento',
  }).catch(() => undefined);
}

export async function reprocessar(id: string, usuario: Ator) {
  const b = (await carregar(id)).books[0];
  if (!b?.nomeArquivo) throw invalido('Este empreendimento não tem book cadastrado.');
  if (!fs.existsSync(path.join(BOOKS_DIR, path.basename(b.nomeArquivo)))) throw new ErroHttp(404, 'O PDF não está no armazenamento deste servidor. Envie o book novamente.', 'ARQUIVO_AUSENTE');
  return processarBooks([b.nomeArquivo], usuario, true);
}

export const pastaBooks = () => path.relative(PROJECT_ROOT, BOOKS_DIR) || BOOKS_DIR;
