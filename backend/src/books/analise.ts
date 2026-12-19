/**
 * Análise em lote: extração (com cache) + interpretação de todos os books, detecção de duplicidades
 * e geração do relatório pré-importação. Saídas (ignoradas pelo git):
 *   data/books/extracao/<slug>.json   — JSON padronizado por empreendimento
 *   data/books/relatorio-analise.md   — relatório para leitura
 *   data/books/relatorio-analise.json — mesmo conteúdo, para máquinas
 */
import fs from 'node:fs';
import path from 'node:path';
import { chaveComparacao, similaridade } from '../empreendimentos/correspondencia';
import { type ArquivoBook, DATA_DIR, EXTRACAO_DIR, dirCache, listarBooks } from './catalogo';
import { emParalelo, extrairBruto } from './extrator';
import { type ExtracaoEmpreendimento, interpretar, VERSAO_EXTRATOR } from './interpretador';

export interface ResultadoAnalise extends ExtracaoEmpreendimento {
  analise: {
    importavel: boolean;
    motivoNaoImportavel?: string;
    conteudoIdenticoA: string[];
    nomesParecidos: { arquivo: string; pontuacao: number }[];
  };
}

export interface ResumoAnalise {
  geradoEm: string;
  versaoExtrator: string;
  pdfsEncontrados: number;
  arquivosNaPasta: number;
  arquivosNaoPdf: string[];
  analisados: number;
  importaveis: number;
  empreendimentosIdentificados: number;
  falhas: { arquivo: string; erro: string }[];
  documentosComProblemas: { arquivo: string; problemas: string[] }[];
  duplicidades: { tipo: string; arquivos: string[]; decisao: string }[];
  totais: { tipologias: number; itens: number; pendencias: number; semTipologia: number; semCidade: number };
}

export function caminhoExtracao(slug: string) {
  return path.join(EXTRACAO_DIR, `${slug}.json`);
}

export async function analisarTodos(opcoes: { somenteCache?: boolean; paralelo?: number; filtro?: string | null; log?: (m: string) => void } = {}) {
  const log = opcoes.log ?? (() => {});
  fs.mkdirSync(EXTRACAO_DIR, { recursive: true });
  const todos = await listarBooks();
  const pdfs = todos.filter((b) => b.ehPdf && (!opcoes.filtro || b.arquivo === opcoes.filtro));
  const resultados: ResultadoAnalise[] = [];
  const falhas: { arquivo: string; erro: string }[] = [];

  await emParalelo(pdfs, opcoes.paralelo ?? 2, async (book: ArquivoBook) => {
    try {
      if (opcoes.somenteCache && !fs.existsSync(path.join(dirCache(book.sha256), 'ocr.jsonl'))) {
        falhas.push({ arquivo: book.arquivo, erro: 'ainda não extraído (rode books:extrair)' });
        return;
      }
      const bruto = await extrairBruto(book);
      const r = interpretar(book, bruto);
      resultados.push({ ...r, analise: { importavel: true, conteudoIdenticoA: [], nomesParecidos: [] } });
      log(`✔ ${book.arquivo}: ${r.tipologias.length} tipologias, ${r.itens.length} itens, ${r.pendencias.length} pendências`);
    } catch (e) {
      falhas.push({ arquivo: book.arquivo, erro: (e as Error).message.slice(0, 300) });
      log(`✖ ${book.arquivo}: ${(e as Error).message.slice(0, 200)}`);
    }
  });
  resultados.sort((a, b) => a.arquivo.nome.localeCompare(b.arquivo.nome, 'pt-BR'));

  // ------------------------------------------------------------------ duplicidades
  const duplicidades: ResumoAnalise['duplicidades'] = [];
  const porHash = new Map<string, ResultadoAnalise[]>();
  for (const r of resultados) porHash.set(r.arquivo.sha256, [...(porHash.get(r.arquivo.sha256) ?? []), r]);
  for (const grupo of porHash.values()) {
    if (grupo.length < 2) continue;
    // Conteúdo idêntico: só é importável o arquivo cujo nome aparece no próprio documento.
    const comNome = grupo.filter((r) => r.empreendimento.nome.paginas.length > 0);
    for (const r of grupo) {
      r.analise.conteudoIdenticoA = grupo.filter((o) => o !== r).map((o) => o.arquivo.nome);
      if (comNome.length === 1 && comNome[0] !== r) {
        r.analise.importavel = false;
        r.analise.motivoNaoImportavel = `conteúdo idêntico a "${comNome[0].arquivo.nome}", cujo nome aparece no documento; o nome deste arquivo não aparece`;
      } else if (comNome.length !== 1) {
        r.analise.importavel = false;
        r.analise.motivoNaoImportavel = 'conteúdo idêntico a outro arquivo e não foi possível determinar pelo documento qual nome é o correto';
      }
    }
    duplicidades.push({
      tipo: 'conteúdo idêntico (mesmo SHA-256)',
      arquivos: grupo.map((r) => r.arquivo.nome),
      decisao: comNome.length === 1 ? `importar só "${comNome[0].arquivo.nome}" (nome confirmado no documento)` : 'nenhum importado até conferência manual',
    });
  }
  for (let i = 0; i < resultados.length; i++) {
    for (let j = i + 1; j < resultados.length; j++) {
      const a = resultados[i];
      const b = resultados[j];
      if (a.arquivo.sha256 === b.arquivo.sha256) continue;
      const nA = a.empreendimento.nome.valor ?? '';
      const nB = b.empreendimento.nome.valor ?? '';
      const p = similaridade(nA, nB);
      if (p >= 0.75 || chaveComparacao(nA) === chaveComparacao(nB)) {
        a.analise.nomesParecidos.push({ arquivo: b.arquivo.nome, pontuacao: p });
        b.analise.nomesParecidos.push({ arquivo: a.arquivo.nome, pontuacao: p });
        duplicidades.push({ tipo: `nomes parecidos (similaridade ${p})`, arquivos: [a.arquivo.nome, b.arquivo.nome], decisao: 'importados separadamente; conferir se são o mesmo empreendimento' });
      }
    }
  }
  const porSlug = new Map<string, ResultadoAnalise[]>();
  for (const r of resultados.filter((x) => x.analise.importavel)) porSlug.set(r.empreendimento.slug, [...(porSlug.get(r.empreendimento.slug) ?? []), r]);
  for (const [slug, grupo] of porSlug) {
    if (grupo.length < 2) continue;
    for (const r of grupo.slice(1)) {
      r.analise.importavel = false;
      r.analise.motivoNaoImportavel = `mesmo identificador (${slug}) de "${grupo[0].arquivo.nome}"`;
    }
    duplicidades.push({ tipo: 'mesmo identificador (slug)', arquivos: grupo.map((r) => r.arquivo.nome), decisao: `importar só "${grupo[0].arquivo.nome}"` });
  }

  for (const r of resultados) fs.writeFileSync(caminhoExtracao(r.empreendimento.slug + (r.analise.importavel ? '' : '.nao-importavel')), JSON.stringify(r, null, 2));

  const importaveis = resultados.filter((r) => r.analise.importavel);
  const resumo: ResumoAnalise = {
    geradoEm: new Date().toISOString(),
    versaoExtrator: VERSAO_EXTRATOR,
    pdfsEncontrados: todos.filter((b) => b.ehPdf).length,
    arquivosNaPasta: todos.length,
    arquivosNaoPdf: todos.filter((b) => !b.ehPdf).map((b) => b.arquivo),
    analisados: resultados.length,
    importaveis: importaveis.length,
    empreendimentosIdentificados: new Set(importaveis.map((r) => r.empreendimento.slug)).size,
    falhas,
    documentosComProblemas: resultados
      .map((r) => {
        const p = [...r.arquivo.avisos, ...r.arquivo.problemas];
        const semTexto = r.arquivo.paginasSomenteOcr + r.arquivo.paginasSemConteudo.length;
        if (r.arquivo.paginas && semTexto / r.arquivo.paginas >= 0.8) p.push(`${semTexto} de ${r.arquivo.paginas} páginas sem texto vetorial (lidas só por OCR ou sem texto)`);
        if (r.arquivo.paginasSemConteudo.length) p.push(`${r.arquivo.paginasSemConteudo.length} páginas sem nenhum texto legível (imagens/plantas)`);
        return { arquivo: r.arquivo.nome, problemas: p };
      })
      .filter((x) => x.problemas.length),
    duplicidades,
    totais: {
      tipologias: importaveis.reduce((s, r) => s + r.tipologias.length, 0),
      itens: importaveis.reduce((s, r) => s + r.itens.length, 0),
      pendencias: importaveis.reduce((s, r) => s + r.pendencias.length, 0),
      semTipologia: importaveis.filter((r) => !r.tipologias.length).length,
      semCidade: importaveis.filter((r) => !r.empreendimento.cidade.valor).length,
    },
  };
  fs.writeFileSync(path.join(DATA_DIR, 'relatorio-analise.json'), JSON.stringify({ resumo, empreendimentos: resultados.map(resumoEmpreendimento) }, null, 2));
  fs.writeFileSync(path.join(DATA_DIR, 'relatorio-analise.md'), relatorioMarkdown(resumo, resultados));
  return { resumo, resultados };
}

function resumoEmpreendimento(r: ResultadoAnalise) {
  const e = r.empreendimento;
  return {
    arquivo: r.arquivo.nome,
    slug: e.slug,
    importavel: r.analise.importavel,
    motivoNaoImportavel: r.analise.motivoNaoImportavel,
    nome: e.nome.valor,
    cidade: e.cidade.valor,
    estado: e.estado.valor,
    bairro: e.bairro.valor,
    tipologias: r.tipologias.map((t) => t.rotulo),
    itens: r.itens.length,
    pendencias: r.pendencias,
    resumo: r.resumoComercial.texto,
  };
}

// ----------------------------------------------------------------------------- relatório markdown

const fmt = (c: { valor: unknown; paginas: number[]; conferir: boolean; motivo?: string }) => {
  if (c.valor === null || c.valor === undefined) return '—';
  const v = typeof c.valor === 'object' ? ((c.valor as { texto?: string }).texto ?? JSON.stringify(c.valor)) : String(c.valor);
  return `${v.replace(/\|/g, '/').slice(0, 160)}${c.paginas.length ? ` (p. ${c.paginas.slice(0, 5).join(', ')})` : ''}${c.conferir ? ' ⚠️' : ''}`;
};

function relatorioMarkdown(resumo: ResumoAnalise, rs: ResultadoAnalise[]): string {
  const L: string[] = [];
  const dt = new Date(resumo.geradoEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  L.push(`# Relatório de análise dos books`, '', `Gerado em ${dt} (America/Sao_Paulo) · extrator v${resumo.versaoExtrator}`, '');
  L.push('> ⚠️ = conferir. Tudo será importado como **PENDENTE de aprovação comercial** e não será usado em mensagens automáticas até a aprovação.', '');
  L.push('## Resumo', '');
  L.push('| Indicador | Quantidade |', '|---|---|');
  L.push(`| Arquivos na pasta books/ | ${resumo.arquivosNaPasta} |`);
  L.push(`| PDFs encontrados | ${resumo.pdfsEncontrados} |`);
  L.push(`| PDFs analisados | ${resumo.analisados} |`);
  L.push(`| Falhas de análise | ${resumo.falhas.length} |`);
  L.push(`| Importáveis | ${resumo.importaveis} |`);
  L.push(`| **Empreendimentos identificados** | **${resumo.empreendimentosIdentificados}** |`);
  L.push(`| Tipologias extraídas | ${resumo.totais.tipologias} |`);
  L.push(`| Itens (lazer, serviços, infraestrutura, diferenciais, estacionamento…) | ${resumo.totais.itens} |`);
  L.push(`| Empreendimentos sem tipologia associada | ${resumo.totais.semTipologia} |`);
  L.push(`| Empreendimentos sem cidade identificada | ${resumo.totais.semCidade} |`);
  L.push(`| Pendências de conferência | ${resumo.totais.pendencias} |`, '');

  if (resumo.falhas.length) {
    L.push('## Falhas de análise', '');
    for (const f of resumo.falhas) L.push(`- **${f.arquivo}**: ${f.erro}`);
    L.push('');
  }
  L.push('## Possíveis duplicidades', '');
  if (!resumo.duplicidades.length) L.push('Nenhuma.');
  for (const d of resumo.duplicidades) L.push(`- **${d.tipo}**: ${d.arquivos.join(' · ')} → ${d.decisao}`);
  L.push('', '## Documentos com problemas de leitura', '');
  if (!resumo.documentosComProblemas.length) L.push('Nenhum.');
  for (const d of resumo.documentosComProblemas) L.push(`- **${d.arquivo}**: ${d.problemas.join('; ')}`);
  L.push('', '## Visão geral por empreendimento', '');
  L.push('| Arquivo | Págs (texto/OCR) | Cidade | Tipologias | Itens | Pendências | Importar |', '|---|---|---|---|---|---|---|');
  for (const r of rs) {
    L.push(`| ${r.arquivo.nome} | ${r.arquivo.paginas} (${r.arquivo.paginasComTexto}/${r.arquivo.paginasSomenteOcr}) | ${r.empreendimento.cidade.valor ?? '—'}${r.empreendimento.cidade.conferir ? ' ⚠️' : ''} | ${r.tipologias.length} | ${r.itens.length} | ${r.pendencias.length} | ${r.analise.importavel ? 'sim' : 'NÃO'} |`);
  }
  L.push('', '## Detalhes por empreendimento', '');
  for (const r of rs) {
    const e = r.empreendimento;
    L.push(`### ${e.nome.valor} — \`${r.arquivo.nome}\``, '');
    if (!r.analise.importavel) L.push(`> ⛔ Não será importado: ${r.analise.motivoNaoImportavel}`, '');
    L.push(`- Slug: \`${e.slug}\` · Variações: ${e.variacoesNome.join(' · ')}`);
    L.push(`- Cidade/UF: ${fmt(e.cidade)} / ${e.estado.valor ?? '—'} · Bairro: ${fmt(e.bairro)}`);
    L.push(`- Endereço: ${fmt(e.endereco)}`);
    L.push(`- Torres: ${fmt(e.quantidadeTorres)} · Unidades: ${fmt(e.quantidadeUnidades)} · Pavimentos: ${fmt(e.pavimentos)}`);
    L.push(`- Previsão de entrega: ${fmt(e.previsaoEntrega)} · Link: ${fmt(e.linkOficial)}`);
    L.push(`- Descrição: ${e.descricao.valor ? e.descricao.valor.slice(0, 300).replace(/\|/g, '/') + (e.descricao.valor.length > 300 ? '…' : '') + ` (p. ${e.descricao.paginas.join(', ')}) ⚠️` : '—'}`);
    L.push('', '**Tipologias**', '');
    if (!r.tipologias.length) L.push('Nenhuma associada com segurança.');
    else {
      L.push('| Tipologia | m² | Quartos | Suítes | Vagas | Unid. | Páginas | Conferir |', '|---|---|---|---|---|---|---|---|');
      for (const t of r.tipologias) L.push(`| ${t.rotulo} | ${t.areaPrivativaM2 ?? '—'} | ${t.quartos ?? '—'} | ${t.suites ?? '—'} | ${t.vagas ?? '—'} | ${t.unidades ?? '—'} | ${t.paginas.join(', ')} | ${t.conferir ? '⚠️ ' + (t.motivo ?? '') : ''} |`);
    }
    if (r.metragensSemAssociacao.length) L.push('', `Metragens sem associação segura: ${r.metragensSemAssociacao.map((m) => `${m.areaM2} m² (p. ${m.paginas.join(', ')})`).join('; ')} ⚠️`);
    const porCat = new Map<string, string[]>();
    for (const i of r.itens) porCat.set(i.categoria, [...(porCat.get(i.categoria) ?? []), `${i.valor}${i.conferir ? ' ⚠️' : ''}`]);
    L.push('', '**Itens**', '');
    for (const [cat, vals] of porCat) L.push(`- ${cat}: ${vals.join(', ')}`);
    L.push('', `**Resumo comercial (pendente de aprovação):** ${r.resumoComercial.texto ?? '— (dados insuficientes)'}`, '');
    if (r.pendencias.length) {
      L.push('<details><summary>Pendências de conferência (' + r.pendencias.length + ')</summary>', '');
      for (const p of r.pendencias) L.push(`- **${p.campo}**: ${p.motivo}${p.paginas?.length ? ` (p. ${p.paginas.slice(0, 8).join(', ')})` : ''}`);
      L.push('', '</details>', '');
    }
  }
  return L.join('\n');
}
