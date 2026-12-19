/**
 * Catálogo dos books: lista os arquivos da pasta books/, identifica PDFs pelo conteúdo (assinatura %PDF),
 * calcula SHA-256 e deriva nome/slug/variações a partir do nome do arquivo.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizarNome } from '../db/normalize';
import { PROJECT_ROOT } from '../lib/config';

const STORAGE = process.env.STORAGE_DIR?.trim() ? path.resolve(process.env.STORAGE_DIR.trim()) : null;
/** Sem STORAGE_DIR: backend/books e backend/data/books. Com STORAGE_DIR (disco persistente): subpastas dele. */
export const BOOKS_DIR = STORAGE ? path.join(STORAGE, 'books') : path.join(PROJECT_ROOT, 'books');
export const DATA_DIR = STORAGE ? path.join(STORAGE, 'books-dados') : path.join(PROJECT_ROOT, 'data', 'books');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const EXTRACAO_DIR = path.join(DATA_DIR, 'extracao');

export interface ArquivoBook {
  arquivo: string;
  caminho: string;
  tamanhoBytes: number;
  modificadoEm: string;
  sha256: string;
  ehPdf: boolean;
  /** Avisos sobre o arquivo em si (extensão errada, download incompleto…). */
  avisos: string[];
  nomeBase: string;
  slug: string;
  variacoesNome: string[];
}

function sha256Arquivo(caminho: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(caminho)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

function titulo(s: string): string {
  const minusculas = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((p, i) => (i > 0 && minusculas.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

/** Deriva nome e variações do nome do arquivo ("BOOK MOOD X.pdf", "CYANO (PESTANA RESIDENCIAL).pdf"). */
export function nomesDoArquivo(arquivo: string) {
  const semExt = arquivo.replace(/\.(pdf|opdownload)$/i, '').trim();
  const entreParenteses = [...semExt.matchAll(/\(([^)]+)\)/g)].map((m) => m[1].trim());
  const principal = semExt.replace(/\([^)]*\)/g, '').replace(/^book\s+/i, '').replace(/\s+/g, ' ').trim();
  const nomeBase = titulo(principal);
  const variacoes = new Set<string>([nomeBase, principal.toUpperCase(), ...entreParenteses.map(titulo)]);
  if (/^book\s+/i.test(semExt)) variacoes.add(titulo(semExt));
  const slug = normalizarNome(principal).replace(/\s+/g, '-');
  return { nomeBase, slug, variacoesNome: [...variacoes].filter(Boolean) };
}

export async function listarBooks(): Promise<ArquivoBook[]> {
  if (!fs.existsSync(BOOKS_DIR)) throw new Error('Pasta books/ não encontrada na raiz do projeto.');
  const nomes = fs.readdirSync(BOOKS_DIR).filter((f) => fs.statSync(path.join(BOOKS_DIR, f)).isFile()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const lista: ArquivoBook[] = [];
  for (const arquivo of nomes) {
    const caminho = path.join(BOOKS_DIR, arquivo);
    const st = fs.statSync(caminho);
    const fd = fs.openSync(caminho, 'r');
    const cab = Buffer.alloc(5);
    fs.readSync(fd, cab, 0, 5, 0);
    const fim = Buffer.alloc(Math.min(2048, st.size));
    fs.readSync(fd, fim, 0, fim.length, Math.max(0, st.size - fim.length));
    fs.closeSync(fd);
    const ehPdf = cab.toString('latin1') === '%PDF-';
    const avisos: string[] = [];
    if (ehPdf && !/\.pdf$/i.test(arquivo)) avisos.push(`Extensão incorreta (${path.extname(arquivo) || 'sem extensão'}): o conteúdo é PDF. Renomeie para .pdf.`);
    if (/\.opdownload$/i.test(arquivo)) avisos.push('Arquivo temporário de download do navegador (.opdownload): confirme se o download terminou.');
    if (ehPdf && !fim.toString('latin1').includes('%%EOF')) avisos.push('PDF sem marcador %%EOF: possivelmente incompleto/corrompido.');
    if (!ehPdf) avisos.push('Não é um PDF (assinatura %PDF ausente).');
    lista.push({
      arquivo,
      caminho,
      tamanhoBytes: st.size,
      modificadoEm: st.mtime.toISOString(),
      sha256: await sha256Arquivo(caminho),
      ehPdf,
      avisos,
      ...nomesDoArquivo(arquivo),
    });
  }
  return lista;
}

export function dirCache(sha256: string): string {
  return path.join(CACHE_DIR, sha256.slice(0, 20));
}
