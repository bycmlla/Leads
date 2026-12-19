/**
 * Etapa 1 da análise: extração bruta (texto + OCR + miniaturas) de todos os books, com cache.
 * Uso: npm run books:extrair -- [--forcar] [--sem-imagens] [--paralelo 3] [--arquivo "NOME.pdf"]
 */
import { listarBooks } from '../books/catalogo';
import { emParalelo, extrairBruto } from '../books/extrator';

async function main() {
  const args = process.argv.slice(2);
  const forcar = args.includes('--forcar');
  const imagens = !args.includes('--sem-imagens');
  const paralelo = Number(args[args.indexOf('--paralelo') + 1]) || 3;
  const filtro = args.includes('--arquivo') ? args[args.indexOf('--arquivo') + 1] : null;

  const books = (await listarBooks()).filter((b) => b.ehPdf && (!filtro || b.arquivo === filtro));
  console.log(`[${new Date().toLocaleTimeString('pt-BR')}] ${books.length} PDFs para extrair (paralelo=${paralelo})`);
  const inicio = Date.now();
  let feitos = 0;
  await emParalelo(books, paralelo, async (b) => {
    const t0 = Date.now();
    const r = await extrairBruto(b, { forcar, imagens });
    feitos++;
    const ocrLinhas = r.paginas.reduce((s, p) => s + p.ocr.length, 0);
    console.log(
      `[${new Date().toLocaleTimeString('pt-BR')}] ${String(feitos).padStart(2)}/${books.length} ${b.arquivo} — ${r.paginas.length} págs, ${ocrLinhas} linhas OCR, ${Math.round((Date.now() - t0) / 1000)}s${r.problemas.length ? ' ⚠ ' + r.problemas.join('; ') : ''}`,
    );
  });
  console.log(`Concluído em ${Math.round((Date.now() - inicio) / 60_000)} min.`);
}

main().catch((e) => {
  console.error('Erro:', e instanceof Error ? e.message : e);
  process.exit(1);
});
