/**
 * Importação dos empreendimentos extraídos dos books para o PostgreSQL.
 *
 * • Uma transação por arquivo; erro em um arquivo é registrado e a importação continua.
 * • Identificação: slug → nome normalizado → variação APROVADA.
 * • Sem duplicidades: upserts por chaves únicas (slug, (emp, hash), (emp, chave), alias normalizado).
 * • Preserva alterações manuais: campos em `campos_manuais` e linhas com origem MANUAL ou status APROVADO
 *   não são sobrescritos — divergências ficam registradas no item da importação.
 * • Tudo novo/alterado entra como PENDENTE (não utilizável em mensagens até a aprovação).
 * • Arquivo modificado (novo SHA-256) ⇒ nova versão vigente do book; a anterior deixa de ser vigente.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getPrisma } from '../db/client';
import { normalizarNome } from '../db/normalize';
import { registrarAuditoria, registrarOcorrencia } from '../db/repositorio';
import { chaveComparacao } from '../empreendimentos/correspondencia';
import { Prisma, type PrismaClient } from '../generated/prisma/client';
import type { ResultadoItemImportacao } from '../generated/prisma/enums';
import { safeError } from '../lib/redact';
import type { ResultadoAnalise } from './analise';
import { EXTRACAO_DIR, listarBooks } from './catalogo';
import { VERSAO_EXTRATOR } from './interpretador';

type Tx = Prisma.TransactionClient;
const ROLLBACK = Symbol('simulacao');

export interface OpcoesImportacao {
  simular?: boolean;
  forcar?: boolean;
  somenteAlterados?: boolean;
  filtro?: string | null;
  log?: (m: string) => void;
}

export interface ResultadoArquivo {
  arquivo: string;
  resultado: ResultadoItemImportacao;
  empreendimentoId: string | null;
  detalhes: Record<string, unknown>;
  erro?: string;
}

export function carregarExtracoes(filtro?: string | null): { importaveis: ResultadoAnalise[]; ignorados: ResultadoAnalise[] } {
  if (!fs.existsSync(EXTRACAO_DIR)) throw new Error('Nenhuma extração encontrada. Rode antes: npm run books:analisar');
  const todos = fs
    .readdirSync(EXTRACAO_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(EXTRACAO_DIR, f), 'utf8')) as ResultadoAnalise)
    .filter((r) => !filtro || r.arquivo.nome === filtro);
  return { importaveis: todos.filter((r) => r.analise.importavel), ignorados: todos.filter((r) => !r.analise.importavel) };
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const iguais = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Campos escalares do empreendimento vindos da extração (null = não encontrado → não sobrescreve). */
function camposEmpreendimento(r: ResultadoAnalise): Record<string, unknown> {
  const e = r.empreendimento;
  const entrega = e.previsaoEntrega.valor;
  return {
    nomeComercial: e.nomeComercial.valor,
    descricao: e.descricao.valor,
    endereco: e.endereco.valor,
    bairro: e.bairro.valor,
    cidade: e.cidade.valor,
    estado: e.estado.valor,
    linkOficial: e.linkOficial.valor,
    previsaoEntregaTexto: entrega?.texto?.slice(0, 80) ?? null,
    previsaoEntrega: entrega?.data ? new Date(`${entrega.data}T00:00:00Z`) : null,
    quantidadeTorres: e.quantidadeTorres.valor,
    quantidadeUnidades: e.quantidadeUnidades.valor,
    pavimentosTexto: e.pavimentos.valor?.texto?.slice(0, 200) ?? null,
    quantidadePavimentos: e.pavimentos.valor?.quantidade ?? null,
    resumoComercial: r.resumoComercial.texto,
    resumoCurto: r.resumoComercial.curto?.slice(0, 200) ?? null,
  };
}

function fontes(r: ResultadoAnalise) {
  const e = r.empreendimento;
  const f: Record<string, unknown> = { arquivo: r.arquivo.nome, sha256: r.arquivo.sha256, versaoExtrator: r.versaoExtrator };
  for (const k of ['nome', 'nomeComercial', 'descricao', 'endereco', 'bairro', 'cidade', 'estado', 'linkOficial', 'previsaoEntrega', 'quantidadeTorres', 'quantidadeUnidades', 'pavimentos'] as const) {
    const c = e[k];
    f[k] = { paginas: c.paginas, origem: c.origem, confianca: c.confianca, conferir: c.conferir, motivo: c.motivo ?? null };
  }
  f.resumoComercial = { baseadoEm: r.resumoComercial.baseadoEm };
  return f as Prisma.InputJsonValue;
}

async function importarArquivo(tx: Tx, r: ResultadoAnalise, opcoes: OpcoesImportacao): Promise<ResultadoArquivo> {
  const agora = new Date();
  const e = r.empreendimento;
  const nome = (e.nome.valor ?? '').trim();
  if (!nome) throw new Error('extração sem nome de empreendimento');
  const nomeNormalizado = normalizarNome(nome);
  const detalhes: Record<string, unknown> = {};
  const divergencias: string[] = [];

  // ------------------------------------------------------------ identificar empreendimento
  let emp =
    (await tx.empreendimento.findUnique({ where: { slug: e.slug } })) ??
    (await tx.empreendimento.findUnique({ where: { nomeNormalizado } })) ??
    (await tx.aliasEmpreendimento
      .findFirst({ where: { aliasNormalizado: { in: e.variacoesNome.map(normalizarNome) }, statusRevisao: 'APROVADO' }, include: { empreendimento: true } })
      .then((a) => a?.empreendimento ?? null));

  const bookExistente = emp ? await tx.bookEmpreendimento.findUnique({ where: { empreendimentoId_hashArquivo: { empreendimentoId: emp.id, hashArquivo: r.arquivo.sha256 } } }) : null;
  if (emp && bookExistente && bookExistente.versaoExtrator === r.versaoExtrator && !opcoes.forcar) {
    return { arquivo: r.arquivo.nome, resultado: 'INALTERADO', empreendimentoId: emp.id, detalhes: { motivo: 'mesmo arquivo (SHA-256) e mesma versão do extrator' } };
  }

  const campos = camposEmpreendimento(r);
  let criado = false;
  const camposAlterados: string[] = [];

  if (!emp) {
    const dados = Object.fromEntries(Object.entries(campos).filter(([, v]) => v !== null));
    emp = await tx.empreendimento.create({
      data: {
        nome,
        nomeNormalizado,
        slug: e.slug,
        ...dados,
        fontes: fontes(r),
        pendencias: r.pendencias as unknown as Prisma.InputJsonValue,
        statusRevisao: 'PENDENTE',
        origemDados: 'IMPORTACAO',
        importadoEm: agora,
      },
    });
    criado = true;
    camposAlterados.push(...Object.keys(dados));
  } else {
    const atualizar: Record<string, unknown> = {};
    for (const [campo, valor] of Object.entries(campos)) {
      if (valor === null) continue;
      const atual = (emp as unknown as Record<string, unknown>)[campo];
      const atualCmp = atual instanceof Date ? atual.toISOString() : atual;
      const novoCmp = valor instanceof Date ? valor.toISOString() : valor;
      if (iguais(atualCmp, novoCmp)) continue;
      if (emp.camposManuais.includes(campo)) {
        divergencias.push(`${campo}: valor manual preservado (book traz "${String(novoCmp).slice(0, 80)}")`);
        continue;
      }
      atualizar[campo] = valor;
      camposAlterados.push(campo);
    }
    const reabrir = camposAlterados.length > 0 && emp.statusRevisao === 'APROVADO';
    emp = await tx.empreendimento.update({
      where: { id: emp.id },
      data: {
        ...atualizar,
        slug: emp.slug ?? e.slug,
        fontes: fontes(r),
        pendencias: r.pendencias as unknown as Prisma.InputJsonValue,
        importadoEm: agora,
        ...(reabrir
          ? { statusRevisao: 'PENDENTE', observacaoRevisao: `Reaberto para revisão em ${agora.toISOString()}: ${camposAlterados.join(', ')} alterado(s) pelo book ${r.arquivo.nome}` }
          : {}),
      },
    });
    if (reabrir) detalhes.revisaoReaberta = true;
  }
  const empreendimentoId = emp.id;

  // ------------------------------------------------------------ book (metadados; o PDF fica fora do banco)
  const metodo = { paginasComTexto: r.arquivo.paginasComTexto, paginasSomenteOcr: r.arquivo.paginasSomenteOcr, paginasSemConteudo: r.arquivo.paginasSemConteudo.length, ocr: process.platform === 'win32' ? 'Windows.Media.Ocr pt-BR' : 'tesseract por', texto: 'pdftotext (Poppler)', avisos: r.arquivo.avisos, problemas: r.arquivo.problemas };
  let bookId: string;
  if (bookExistente) {
    await tx.bookEmpreendimento.update({ where: { id: bookExistente.id }, data: { versaoExtrator: r.versaoExtrator, metodoExtracao: metodo, paginas: r.arquivo.paginas, statusProcessamento: 'CONCLUIDO', processadoEm: agora, vigente: true, substituidoEm: null } });
    bookId = bookExistente.id;
  } else {
    const anteriores = await tx.bookEmpreendimento.updateMany({ where: { empreendimentoId, vigente: true }, data: { vigente: false, substituidoEm: agora } });
    if (anteriores.count) detalhes.novaVersaoDoBook = true;
    const b = await tx.bookEmpreendimento.create({
      data: {
        empreendimentoId,
        titulo: nome,
        nomeArquivo: r.arquivo.nome,
        hashArquivo: r.arquivo.sha256,
        caminhoArquivo: `books/${r.arquivo.nome}`,
        tamanhoBytes: BigInt(r.arquivo.tamanhoBytes),
        paginas: r.arquivo.paginas,
        metodoExtracao: metodo,
        versaoExtrator: r.versaoExtrator,
        statusProcessamento: 'CONCLUIDO',
        processadoEm: agora,
      },
    });
    bookId = b.id;
  }

  // ------------------------------------------------------------ variações de nome
  const aliasesCriados: string[] = [];
  for (const v of [...new Set([...e.variacoesNome, nome])]) {
    const an = normalizarNome(v);
    if (!an) continue;
    const ex = await tx.aliasEmpreendimento.findUnique({ where: { aliasNormalizado: an } });
    if (ex) {
      if (ex.empreendimentoId !== empreendimentoId) divergencias.push(`variação "${v}" já pertence a outro empreendimento — não movida`);
      continue;
    }
    await tx.aliasEmpreendimento.create({ data: { empreendimentoId, alias: v.slice(0, 200), aliasNormalizado: an, chaveComparacao: chaveComparacao(v), origem: 'BOOK', statusRevisao: 'PENDENTE' } });
    aliasesCriados.push(v);
  }

  // ------------------------------------------------------------ tipologias
  const tExist = await tx.tipologia.findMany({ where: { empreendimentoId } });
  const tPorChave = new Map(tExist.map((t) => [t.chave, t]));
  const tNovas = new Set(r.tipologias.map((t) => t.chave));
  const tRes = { criadas: 0, atualizadas: 0, removidas: 0, preservadas: 0 };
  for (const t of r.tipologias) {
    const dados = {
      bookId,
      rotulo: t.rotulo.slice(0, 200),
      tipo: t.tipo,
      areaPrivativaM2: t.areaPrivativaM2,
      quartos: t.quartos,
      suites: t.suites,
      vagas: t.vagas,
      unidades: t.unidades,
      descricao: t.descricao,
      trecho: t.trecho.slice(0, 400),
      paginas: t.paginas,
      confianca: t.confianca,
      conferir: t.conferir,
      motivoConferencia: t.motivo?.slice(0, 300) ?? null,
      importadoEm: agora,
    };
    const ex = tPorChave.get(t.chave);
    if (!ex) {
      await tx.tipologia.create({ data: { empreendimentoId, chave: t.chave, ...dados, statusRevisao: 'PENDENTE', origem: 'IMPORTACAO' } });
      tRes.criadas++;
    } else if (ex.origem === 'MANUAL' || ex.statusRevisao === 'APROVADO') {
      const mudou = !iguais([num(ex.areaPrivativaM2), ex.quartos, ex.suites, ex.vagas, ex.unidades], [t.areaPrivativaM2, t.quartos, t.suites, t.vagas, t.unidades]);
      if (mudou) divergencias.push(`tipologia "${ex.rotulo}" (${ex.origem === 'MANUAL' ? 'manual' : 'aprovada'}) preservada; book traz valores diferentes`);
      tRes.preservadas++;
    } else {
      await tx.tipologia.update({ where: { id: ex.id }, data: { ...dados, statusRevisao: 'PENDENTE' } });
      tRes.atualizadas++;
    }
  }
  for (const ex of tExist) {
    if (tNovas.has(ex.chave)) continue;
    if (ex.origem === 'IMPORTACAO' && ex.statusRevisao !== 'APROVADO') {
      await tx.tipologia.delete({ where: { id: ex.id } });
      tRes.removidas++;
    } else {
      divergencias.push(`tipologia "${ex.rotulo}" não aparece mais no book — mantida (${ex.origem === 'MANUAL' ? 'manual' : 'aprovada'})`);
    }
  }

  // ------------------------------------------------------------ itens comerciais
  const iExist = await tx.infoComercial.findMany({ where: { empreendimentoId } });
  const chaveItem = (c: string, k: string) => `${c}|${k}`;
  const iPorChave = new Map(iExist.map((i) => [chaveItem(i.categoria, i.chave), i]));
  const iNovas = new Set(r.itens.map((i) => chaveItem(i.categoria, i.chave)));
  const iRes = { criados: 0, atualizados: 0, removidos: 0, preservados: 0 };
  for (const i of r.itens) {
    const dados = {
      bookId,
      valorTexto: i.valor,
      valorNumerico: i.valorNumerico ?? null,
      unidade: i.unidade ?? null,
      pagina: i.paginas[0] ?? null,
      paginas: i.paginas,
      confianca: i.confianca,
      conferir: i.conferir,
      motivoConferencia: i.motivo?.slice(0, 300) ?? null,
      importadoEm: agora,
    };
    const ex = iPorChave.get(chaveItem(i.categoria, i.chave));
    if (!ex) {
      await tx.infoComercial.create({ data: { empreendimentoId, categoria: i.categoria, chave: i.chave.slice(0, 80), ...dados, statusRevisao: 'PENDENTE', origem: 'IMPORTACAO' } });
      iRes.criados++;
    } else if (ex.origem === 'MANUAL' || ex.statusRevisao === 'APROVADO') {
      if (ex.valorTexto !== i.valor) divergencias.push(`item "${ex.valorTexto}" (${ex.origem === 'MANUAL' ? 'manual' : 'aprovado'}) preservado; book traz "${i.valor}"`);
      iRes.preservados++;
    } else {
      await tx.infoComercial.update({ where: { id: ex.id }, data: { ...dados, statusRevisao: 'PENDENTE' } });
      iRes.atualizados++;
    }
  }
  for (const ex of iExist) {
    if (iNovas.has(chaveItem(ex.categoria, ex.chave))) continue;
    if (ex.origem === 'IMPORTACAO' && ex.statusRevisao !== 'APROVADO') {
      await tx.infoComercial.delete({ where: { id: ex.id } });
      iRes.removidos++;
    } else {
      divergencias.push(`item "${ex.valorTexto}" não aparece mais no book — mantido`);
    }
  }

  await registrarAuditoria(tx, {
    ator: 'SISTEMA',
    acao: criado ? 'empreendimento_importado' : 'empreendimento_atualizado_por_book',
    entidade: 'empreendimento',
    entidadeId: empreendimentoId,
    depois: { arquivo: r.arquivo.nome, sha256: r.arquivo.sha256, camposAlterados, tipologias: tRes, itens: iRes, aliasesCriados },
    origem: 'books:importar',
  });

  Object.assign(detalhes, { camposAlterados, divergencias, tipologias: tRes, itens: iRes, aliasesCriados, pendencias: r.pendencias.length });
  const houveMudanca = criado || camposAlterados.length || tRes.criadas + tRes.atualizadas + tRes.removidas + iRes.criados + iRes.atualizados + iRes.removidos + aliasesCriados.length > 0 || !bookExistente;
  return { arquivo: r.arquivo.nome, resultado: criado ? 'CRIADO' : houveMudanca ? 'ATUALIZADO' : 'INALTERADO', empreendimentoId, detalhes };
}

export async function importarBooks(opcoes: OpcoesImportacao = {}) {
  const prisma = getPrisma();
  const log = opcoes.log ?? (() => {});
  const { importaveis, ignorados } = carregarExtracoes(opcoes.filtro);
  const importacao = opcoes.simular
    ? null
    : await prisma.importacaoBooks.create({
        data: { tipo: 'IMPORTACAO', totalArquivos: importaveis.length + ignorados.length, versaoExtrator: VERSAO_EXTRATOR, parametros: { forcar: !!opcoes.forcar, somenteAlterados: !!opcoes.somenteAlterados, filtro: opcoes.filtro ?? null } },
      });

  const resultados: ResultadoArquivo[] = [];
  // Extrações desatualizadas (arquivo mudou depois da análise ou extrator mais novo) não são importadas.
  const hashesAtuais = new Map((await listarBooks()).map((b) => [b.arquivo, b.sha256]));
  for (const r of [...importaveis]) {
    const motivo = !hashesAtuais.has(r.arquivo.nome)
      ? 'arquivo não existe mais em books/'
      : hashesAtuais.get(r.arquivo.nome) !== r.arquivo.sha256
        ? 'arquivo modificado depois da análise — rode books:analisar'
        : r.versaoExtrator !== VERSAO_EXTRATOR
          ? `extraído com versão ${r.versaoExtrator} do extrator (atual ${VERSAO_EXTRATOR}) — rode books:analisar`
          : null;
    if (motivo) {
      importaveis.splice(importaveis.indexOf(r), 1);
      ignorados.push({ ...r, analise: { ...r.analise, importavel: false, motivoNaoImportavel: motivo } });
    }
  }
  for (const r of ignorados) {
    resultados.push({ arquivo: r.arquivo.nome, resultado: 'IGNORADO', empreendimentoId: null, detalhes: { motivo: r.analise.motivoNaoImportavel } });
    log(`– ${r.arquivo.nome}: ignorado (${r.analise.motivoNaoImportavel})`);
  }
  for (const r of importaveis) {
    try {
      let saida: ResultadoArquivo | null = null;
      await (prisma as PrismaClient)
        .$transaction(
          async (tx) => {
            saida = await importarArquivo(tx, r, opcoes);
            if (opcoes.simular) throw ROLLBACK;
          },
          { timeout: 180_000, maxWait: 30_000 },
        )
        .catch((e) => {
          if (e !== ROLLBACK) throw e;
        });
      resultados.push(saida!);
      const d = saida!.detalhes as { divergencias?: string[] };
      log(`${opcoes.simular ? '[simulação] ' : ''}${saida!.resultado.padEnd(10)} ${r.arquivo.nome}${d.divergencias?.length ? ` (${d.divergencias.length} divergência(s) preservada(s))` : ''}`);
    } catch (e) {
      const erro = safeError(e);
      resultados.push({ arquivo: r.arquivo.nome, resultado: 'ERRO', empreendimentoId: null, detalhes: {}, erro });
      log(`ERRO       ${r.arquivo.nome}: ${erro}`);
      if (!opcoes.simular) await registrarOcorrencia(prisma, { severidade: 'ERRO', categoria: 'INTERNO', codigo: 'IMPORTACAO_BOOK', mensagem: `Falha ao importar ${r.arquivo.nome}: ${erro}`.slice(0, 1000) }).catch(() => {});
    }
  }

  const contar = (t: ResultadoItemImportacao) => resultados.filter((x) => x.resultado === t).length;
  if (importacao) {
    await prisma.itemImportacaoBook.createMany({
      data: resultados.map((x) => ({
        importacaoId: importacao.id,
        arquivo: x.arquivo,
        hashArquivo: [...importaveis, ...ignorados].find((r) => r.arquivo.nome === x.arquivo)?.arquivo.sha256 ?? null,
        empreendimentoId: x.empreendimentoId,
        resultado: x.resultado,
        detalhes: x.detalhes as Prisma.InputJsonValue,
        erro: x.erro ?? null,
      })),
      skipDuplicates: true,
    });
    await prisma.importacaoBooks.update({
      where: { id: importacao.id },
      data: {
        status: contar('ERRO') ? 'CONCLUIDA_COM_ERROS' : 'CONCLUIDA',
        concluidaEm: new Date(),
        criados: contar('CRIADO'),
        atualizados: contar('ATUALIZADO'),
        inalterados: contar('INALTERADO'),
        ignorados: contar('IGNORADO'),
        erros: contar('ERRO'),
        resumo: { divergencias: resultados.reduce((s, x) => s + ((x.detalhes as { divergencias?: string[] }).divergencias?.length ?? 0), 0) },
      },
    });
  }
  return { importacaoId: importacao?.id ?? null, resultados, contagem: { criados: contar('CRIADO'), atualizados: contar('ATUALIZADO'), inalterados: contar('INALTERADO'), ignorados: contar('IGNORADO'), erros: contar('ERRO') } };
}
