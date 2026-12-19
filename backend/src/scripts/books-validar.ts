/**
 * books:validar — confere as extrações (data/books/extracao) antes da importação.
 * Bloqueantes impedem a importação daquele arquivo; avisos vão para a revisão comercial.
 * Uso: npm run books:validar
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, listarBooks } from '../books/catalogo';
import { VERSAO_EXTRATOR } from '../books/interpretador';
import { carregarExtracoes } from '../books/importador';
import { validarParametro } from '../whatsapp/modelos';

async function main() {
  const { importaveis, ignorados } = carregarExtracoes();
  const atuais = new Map((await listarBooks()).map((b) => [b.arquivo, b.sha256]));
  const bloqueantes: string[] = [];
  const avisos: string[] = [];
  const slugs = new Map<string, string>();

  for (const r of importaveis) {
    const a = r.arquivo.nome;
    const e = r.empreendimento;
    if (!e.nome.valor) bloqueantes.push(`${a}: sem nome de empreendimento`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e.slug)) bloqueantes.push(`${a}: slug inválido "${e.slug}"`);
    if (slugs.has(e.slug)) bloqueantes.push(`${a}: slug "${e.slug}" repetido (também em ${slugs.get(e.slug)})`);
    slugs.set(e.slug, a);
    if (!atuais.has(a)) bloqueantes.push(`${a}: arquivo não existe mais em books/`);
    else if (atuais.get(a) !== r.arquivo.sha256) bloqueantes.push(`${a}: arquivo foi modificado depois da análise — rode books:analisar`);
    if (r.versaoExtrator !== VERSAO_EXTRATOR) bloqueantes.push(`${a}: extraído com versão ${r.versaoExtrator} (atual ${VERSAO_EXTRATOR}) — rode books:analisar`);
    if (r.resumoComercial.curto && validarParametro(r.resumoComercial.curto)) bloqueantes.push(`${a}: resumo curto inválido para template (${validarParametro(r.resumoComercial.curto)})`);
    for (const t of r.tipologias) {
      if (t.areaPrivativaM2 !== null && (t.areaPrivativaM2 <= 0 || t.areaPrivativaM2 > 5000)) bloqueantes.push(`${a}: tipologia "${t.rotulo}" com área fora da faixa`);
      if (t.quartos !== null && t.suites !== null && t.suites > t.quartos) bloqueantes.push(`${a}: tipologia "${t.rotulo}" com mais suítes que quartos`);
    }
    if (!r.tipologias.length) avisos.push(`${a}: nenhuma tipologia associada com segurança`);
    if (!e.cidade.valor) avisos.push(`${a}: cidade não identificada`);
    if (!r.resumoComercial.texto) avisos.push(`${a}: sem dados confirmados suficientes para o resumo comercial`);
    const conferir = r.pendencias.length;
    if (conferir) avisos.push(`${a}: ${conferir} pendência(s) de conferência`);
  }
  for (const r of ignorados) avisos.push(`${r.arquivo.nome}: NÃO será importado — ${r.analise.motivoNaoImportavel}`);

  const md = [
    '# Validação das extrações',
    '',
    `Arquivos importáveis: ${importaveis.length} · ignorados: ${ignorados.length} · bloqueantes: ${bloqueantes.length} · avisos: ${avisos.length}`,
    '',
    '## Bloqueantes',
    '',
    ...(bloqueantes.length ? bloqueantes.map((b) => `- ${b}`) : ['Nenhum.']),
    '',
    '## Avisos (vão para a revisão comercial)',
    '',
    ...(avisos.length ? avisos.map((b) => `- ${b}`) : ['Nenhum.']),
  ].join('\n');
  fs.writeFileSync(path.join(DATA_DIR, 'validacao.md'), md);
  console.log(`Importáveis: ${importaveis.length} | ignorados: ${ignorados.length} | bloqueantes: ${bloqueantes.length} | avisos: ${avisos.length}`);
  for (const b of bloqueantes) console.log('BLOQUEANTE', b);
  console.log(`Detalhes: ${path.join(DATA_DIR, 'validacao.md')}`);
  process.exit(bloqueantes.length ? 2 : 0);
}

main().catch((e) => {
  console.error('Erro:', e instanceof Error ? e.message : e);
  process.exit(1);
});
