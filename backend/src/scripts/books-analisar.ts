/**
 * books:analisar — extrai (com cache) e interpreta todos os PDFs de books/, gera o JSON padronizado
 * por empreendimento e o relatório pré-importação. Não grava no banco.
 * Uso: npm run books:analisar -- [--somente-cache] [--paralelo 2] [--arquivo "NOME.pdf"]
 */
import path from 'node:path';
import { analisarTodos } from '../books/analise';
import { DATA_DIR } from '../books/catalogo';

async function main() {
  const a = process.argv.slice(2);
  const { resumo } = await analisarTodos({
    somenteCache: a.includes('--somente-cache'),
    paralelo: Number(a[a.indexOf('--paralelo') + 1]) || 2,
    filtro: a.includes('--arquivo') ? a[a.indexOf('--arquivo') + 1] : null,
    log: (m) => console.log(m),
  });
  console.log('\n— Resumo —');
  console.log(`PDFs encontrados: ${resumo.pdfsEncontrados} | analisados: ${resumo.analisados} | falhas: ${resumo.falhas.length}`);
  console.log(`Empreendimentos identificados (importáveis): ${resumo.empreendimentosIdentificados}`);
  console.log(`Tipologias: ${resumo.totais.tipologias} | itens: ${resumo.totais.itens} | pendências: ${resumo.totais.pendencias}`);
  console.log(`Duplicidades: ${resumo.duplicidades.length} | documentos com problemas de leitura: ${resumo.documentosComProblemas.length}`);
  console.log(`Relatório: ${path.join(DATA_DIR, 'relatorio-analise.md')}`);
}

main().catch((e) => {
  console.error('Erro:', e instanceof Error ? e.message : e);
  process.exit(1);
});
