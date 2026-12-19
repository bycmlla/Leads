/**
 * Extração bruta (100% local), com cache por SHA-256 do arquivo:
 *   texto.jsonl  — texto vetorial por página (pdftotext/Poppler)
 *   ocr.jsonl    — OCR por página (Windows.Media.Ocr, pt-BR) com posição das linhas
 *   paginas/pNNN.jpg — miniaturas para conferência visual
 * Arquivo modificado ⇒ novo SHA-256 ⇒ nova extração. Nada é enviado para fora da máquina.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { PROJECT_ROOT } from '../lib/config';
import { type ArquivoBook, dirCache } from './catalogo';

const exec = promisify(execFile);
const OCR_SCRIPT = path.join(PROJECT_ROOT, 'src', 'books', 'ocr-windows.ps1');

export interface LinhaOcr {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PaginaBruta {
  pagina: number;
  texto: string;
  ocr: LinhaOcr[];
  largura?: number;
  altura?: number;
  erroOcr?: string;
}
export interface ExtracaoBruta {
  sha256: string;
  paginas: PaginaBruta[];
  dirImagens: string | null;
  problemas: string[];
}

function lerJsonl<T>(arquivo: string): T[] {
  if (!fs.existsSync(arquivo)) return [];
  return fs
    .readFileSync(arquivo, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as T);
}

async function extrairTexto(book: ArquivoBook, destino: string): Promise<void> {
  const tmp = destino + '.txt';
  // pdftotext acompanha o Git for Windows (mingw64). -layout preserva colunas de tabelas.
  await exec('pdftotext', ['-layout', '-enc', 'UTF-8', book.caminho, tmp], { timeout: 10 * 60_000, maxBuffer: 1 << 26 });
  const paginas = fs.readFileSync(tmp, 'utf8').split('\f');
  if (paginas.length && paginas[paginas.length - 1].trim() === '') paginas.pop();
  fs.writeFileSync(destino, paginas.map((texto, i) => JSON.stringify({ pagina: i + 1, texto })).join('\n') + '\n');
  fs.rmSync(tmp, { force: true });
}

async function extrairOcr(book: ArquivoBook, destino: string, dirImagens: string | null): Promise<void> {
  const tmp = destino + '.parcial';
  if (process.platform !== 'win32') return extrairOcrTesseract(book, destino, dirImagens);
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', OCR_SCRIPT, '-Pdf', book.caminho, '-Saida', tmp];
  if (dirImagens) args.push('-ImagensDir', dirImagens);
  // Tempo generoso: books com 80 páginas e imagens pesadas.
  await exec('powershell.exe', args, { timeout: 60 * 60_000, maxBuffer: 1 << 24, windowsHide: true });
  fs.renameSync(tmp, destino);
}

/**
 * OCR fora do Windows (servidor Linux): pdftoppm + tesseract (por), ambos instalados no Dockerfile.
 * Mesmo formato de saída do OCR do Windows; a qualidade pode diferir — os dados entram sempre para revisão.
 */
async function extrairOcrTesseract(book: ArquivoBook, destino: string, dirImagens: string | null): Promise<void> {
  const dir = fs.mkdtempSync(path.join(path.dirname(destino), 'ocr-'));
  try {
    await exec('pdftoppm', ['-r', '150', '-jpeg', book.caminho, path.join(dir, 'p')], { timeout: 30 * 60_000, maxBuffer: 1 << 24 });
    const imagens = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort();
    const saida: string[] = [];
    for (const [i, img] of imagens.entries()) {
      const pagina = i + 1;
      try {
        const { stdout } = await exec('tesseract', [path.join(dir, img), '-', '-l', 'por', 'tsv'], { timeout: 5 * 60_000, maxBuffer: 1 << 26 });
        saida.push(JSON.stringify({ pagina, ...linhasDoTsv(stdout) }));
      } catch (e) {
        saida.push(JSON.stringify({ pagina, linhas: [], erro: (e as Error).message.split('\n')[0].slice(0, 200) }));
      }
      if (dirImagens) {
        fs.mkdirSync(dirImagens, { recursive: true });
        fs.copyFileSync(path.join(dir, img), path.join(dirImagens, `p${String(pagina).padStart(3, '0')}.jpg`));
      }
    }
    fs.writeFileSync(destino, saida.join('\n') + '\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Agrupa as palavras do TSV do tesseract em linhas com posição. */
export function linhasDoTsv(tsv: string): { linhas: LinhaOcr[]; largura?: number; altura?: number } {
  const linhas = new Map<string, LinhaOcr>();
  let largura: number | undefined;
  let altura: number | undefined;
  for (const l of tsv.split(/\r?\n/).slice(1)) {
    const c = l.split('\t');
    if (c.length < 12) continue;
    const [x, y, w, h] = c.slice(6, 10).map(Number);
    if (c[0] === '1') [largura, altura] = [w, h];
    const texto = c.slice(11).join(' ').trim();
    if (c[0] !== '5' || !texto || Number(c[10]) < 30) continue;
    const chave = c.slice(1, 5).join('-');
    const a = linhas.get(chave);
    if (!a) linhas.set(chave, { t: texto, x, y, w, h });
    else {
      const dir = Math.max(a.x + a.w, x + w);
      const base = Math.max(a.y + a.h, y + h);
      a.t += ' ' + texto;
      a.x = Math.min(a.x, x);
      a.y = Math.min(a.y, y);
      a.w = dir - a.x;
      a.h = base - a.y;
    }
  }
  return { linhas: [...linhas.values()], largura, altura };
}

export interface OpcoesExtracao {
  forcar?: boolean;
  imagens?: boolean;
}

export async function extrairBruto(book: ArquivoBook, opcoes: OpcoesExtracao = {}): Promise<ExtracaoBruta> {
  const dir = dirCache(book.sha256);
  fs.mkdirSync(dir, { recursive: true });
  const arqTexto = path.join(dir, 'texto.jsonl');
  const arqOcr = path.join(dir, 'ocr.jsonl');
  const dirImagens = opcoes.imagens === false ? null : path.join(dir, 'paginas');
  const problemas: string[] = [];

  if (opcoes.forcar || !fs.existsSync(arqTexto)) {
    try {
      await extrairTexto(book, arqTexto);
    } catch (e) {
      problemas.push(`Falha no pdftotext: ${(e as Error).message.split('\n')[0].slice(0, 200)}`);
    }
  }
  if (opcoes.forcar || !fs.existsSync(arqOcr)) {
    try {
      await extrairOcr(book, arqOcr, dirImagens);
    } catch (e) {
      problemas.push(`Falha no OCR: ${(e as Error).message.split('\n')[0].slice(0, 200)}`);
    }
  }

  const textos = lerJsonl<{ pagina: number; texto: string }>(arqTexto);
  const ocrs = lerJsonl<{ pagina: number; linhas: LinhaOcr[]; largura?: number; altura?: number; erro?: string }>(arqOcr);
  const total = Math.max(textos.length, ocrs.length);
  const paginas: PaginaBruta[] = [];
  for (let i = 1; i <= total; i++) {
    const t = textos.find((p) => p.pagina === i);
    const o = ocrs.find((p) => p.pagina === i);
    paginas.push({ pagina: i, texto: t?.texto ?? '', ocr: o?.linhas ?? [], largura: o?.largura, altura: o?.altura, erroOcr: o?.erro });
  }
  const errosOcr = paginas.filter((p) => p.erroOcr).map((p) => p.pagina);
  if (errosOcr.length) problemas.push(`OCR falhou nas páginas ${errosOcr.join(', ')}`);
  if (textos.length && ocrs.length && textos.length !== ocrs.length) problemas.push(`Contagem de páginas divergente (texto=${textos.length}, OCR=${ocrs.length})`);
  return { sha256: book.sha256, paginas, dirImagens: dirImagens && fs.existsSync(dirImagens) ? dirImagens : null, problemas };
}

/** Executa tarefas com concorrência limitada. */
export async function emParalelo<T, R>(itens: T[], limite: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const resultados: R[] = new Array(itens.length);
  let proximo = 0;
  const trabalhadores = Array.from({ length: Math.min(limite, itens.length) }, async () => {
    while (proximo < itens.length) {
      const i = proximo++;
      resultados[i] = await fn(itens[i], i);
    }
  });
  await Promise.all(trabalhadores);
  return resultados;
}
