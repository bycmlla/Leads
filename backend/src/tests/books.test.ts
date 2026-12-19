/**
 * Testes da etapa de books — SOMENTE dados fictícios.
 * Unitários: correspondência de nomes, interpretador (book sintético), regras de template.
 * Banco: correspondência e composição de mensagem dentro de transação desfeita (ROLLBACK).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, it } from 'node:test';
import type { ArquivoBook } from '../books/catalogo';
import type { ExtracaoBruta } from '../books/extrator';
import { interpretar } from '../books/interpretador';
import { disconnectPrisma, getPrisma } from '../db/client';
import { normalizarNome } from '../db/normalize';
import { chaveComparacao, resolverEmpreendimento, similaridade } from '../empreendimentos/correspondencia';
import { comporMensagemInicial, primeiroNome } from '../whatsapp/mensagem-inicial';
import { MODELO_EMPREENDIMENTO, MODELO_GENERICO, renderizar, validarParametro } from '../whatsapp/modelos';

describe('correspondência de nomes (portal × cadastro)', () => {
  it('ignora capitalização, acentos, espaços e UF', () => {
    assert.equal(chaveComparacao('Mood BA Sol Bahia'), chaveComparacao('Mood Sol Bahia'));
    assert.equal(chaveComparacao('  MOOD   sol  BAHIA '), 'mood sol bahia');
    assert.equal(normalizarNome('Poème Horto'), normalizarNome('POEME HORTO'));
    assert.equal(chaveComparacao('BOOK MOOD MURILÓPOLIS'), 'mood murilopolis');
  });
  it('diferencia empreendimentos da mesma linha', () => {
    assert.ok(similaridade('Mood BA Sol Bahia', 'Mood Sol Bahia') >= 0.95);
    assert.ok(similaridade('Beach Class Natal', 'Beach Class Bahia') < 0.75);
    assert.ok(similaridade('Concept João Pessoa', 'Concept João Farinha') < 0.75);
  });
});

function bookFicticio(paginas: { texto: string; ocr?: string[] }[]): { book: ArquivoBook; bruto: ExtracaoBruta } {
  const book: ArquivoBook = {
    arquivo: 'RESIDENCIAL TESTE EXEMPLO.pdf',
    caminho: 'books/RESIDENCIAL TESTE EXEMPLO.pdf',
    tamanhoBytes: 1000,
    modificadoEm: new Date().toISOString(),
    sha256: 'f'.repeat(64),
    ehPdf: true,
    avisos: [],
    nomeBase: 'Residencial Teste Exemplo',
    slug: 'residencial-teste-exemplo',
    variacoesNome: ['Residencial Teste Exemplo'],
  };
  const bruto: ExtracaoBruta = {
    sha256: book.sha256,
    dirImagens: null,
    problemas: [],
    paginas: paginas.map((p, i) => ({ pagina: i + 1, texto: p.texto, ocr: (p.ocr ?? []).map((t, j) => ({ t, x: 100, y: 100 + j * 60, w: 800, h: 40 })), largura: 2400, altura: 1350 })),
  };
  return { book, bruto };
}

describe('interpretador (book sintético)', () => {
  const { book, bruto } = bookFicticio([
    { texto: 'Residencial Teste Exemplo\nViva com tranquilidade em Recife.' },
    { texto: 'FICHA TÉCNICA\nApto. 2 quartos (1 suíte): 53,30 m² (120 unidades)\nApto. 3 quartos (1 suíte): 65,59 m² (80 unidades)\n3 torres residenciais\nTérreo + 21 pavimentos tipo\n200 vagas no total' },
    { texto: 'PLANTA\nSUÍTE 12,30m²\nVARANDA 4,65m²\nLIVING 18,40m²' },
    { texto: 'LAZER\nPiscina com raia de 25m\nEspaço gourmet\nAs imagens têm caráter meramente ilustrativo. Academia ilustrativa.' },
    { texto: 'LOCALIZAÇÃO\nHospital Exemplo   Colégio Exemplo   Supermercado Exemplo   Academia Exemplo\nRecife - PE' },
  ]);
  const r = interpretar(book, bruto);

  it('associa metragem, quartos, suítes e unidades da mesma linha', () => {
    const t = r.tipologias.find((x) => x.areaPrivativaM2 === 53.3);
    assert.ok(t, 'tipologia 53,30 m² ausente');
    assert.deepEqual([t!.quartos, t!.suites, t!.unidades], [2, 1, 120]);
    assert.equal(t!.conferir, false);
    assert.ok(r.tipologias.find((x) => x.areaPrivativaM2 === 65.59 && x.quartos === 3));
  });
  it('não transforma áreas de cômodos em tipologias', () => {
    assert.ok(!r.tipologias.some((x) => [12.3, 4.65, 18.4].includes(x.areaPrivativaM2 ?? -1)));
  });
  it('lê torres, pavimentos, vagas e cidade', () => {
    assert.equal(r.empreendimento.quantidadeTorres.valor, 3);
    assert.equal(r.empreendimento.pavimentos.valor?.quantidade, 21);
    assert.ok(r.itens.some((i) => i.chave === 'vagas_total' && i.valorNumerico === 200));
    assert.equal(r.empreendimento.cidade.valor, 'Recife');
    assert.equal(r.empreendimento.estado.valor, 'PE');
  });
  it('registra lazer do documento e ignora mapas e avisos legais', () => {
    assert.ok(r.itens.some((i) => i.chave === 'piscina_raia'));
    assert.ok(r.itens.some((i) => i.chave === 'espaco_gourmet'));
    assert.ok(!r.itens.some((i) => i.chave === 'academia'), 'academia vem só de mapa/aviso legal e não deve ser registrada');
  });
  it('não inventa: campos ausentes ficam vazios', () => {
    assert.equal(r.empreendimento.previsaoEntrega.valor, null);
    assert.equal(r.empreendimento.linkOficial.valor, null);
  });
  it('resumo usa só dados confirmados e é válido como parâmetro de template', () => {
    assert.match(r.resumoComercial.texto ?? '', /apartamentos de 2 e 3 quartos/);
    assert.match(r.resumoComercial.texto ?? '', /53,30 m² a 65,59 m²/);
    assert.equal(validarParametro(r.resumoComercial.curto ?? ''), null);
  });
});

describe('modelos de mensagem (WhatsApp)', () => {
  it('valida parâmetros conforme a Cloud API', () => {
    assert.equal(validarParametro('ok'), null);
    assert.ok(validarParametro(''));
    assert.ok(validarParametro('linha\nquebrada'));
    assert.ok(validarParametro('muitos    espaços'));
  });
  it('primeiro nome e renderização', () => {
    assert.equal(primeiroNome('maria da silva'), 'Maria');
    assert.equal(primeiroNome(null), 'tudo bem');
    assert.equal(renderizar(MODELO_GENERICO, ['Maria', 'Ana']).startsWith('Olá, Maria! Aqui é Ana'), true);
  });
});

describe('correspondência e mensagem no banco (ROLLBACK)', () => {
  const prisma = getPrisma();
  const ROLLBACK = Symbol('rollback');
  const sx = crypto.randomBytes(3).toString('hex');
  after(async () => disconnectPrisma());

  it('sugere, exige aprovação, detecta ambiguidade e escolhe o modelo', async () => {
    const r = await prisma
      .$transaction(
        async (tx) => {
          const nome = `Residencial Aurora Teste ${sx}`;
          const emp = await tx.empreendimento.create({ data: { nome, nomeNormalizado: normalizarNome(nome), slug: `residencial-aurora-teste-${sx}`, resumoCurto: 'apartamentos de 2 quartos com piscina', nomeComercial: nome } });

          // 1) nome idêntico, mas cadastro PENDENTE → só sugestão
          let c = await resolverEmpreendimento(tx, nome.toUpperCase());
          assert.equal(c.status, 'SUGERIDA');
          assert.equal(c.utilizavel, false);
          let m = await comporMensagemInicial(tx, { nomeCliente: 'Cliente Fictício', nomeCorretor: 'Corretora Teste', empreendimentoPortal: nome });
          assert.equal(m.modelo.nome, MODELO_GENERICO.nome);

          // 2) aprovado → EXATA e mensagem com dados do empreendimento
          await tx.empreendimento.update({ where: { id: emp.id }, data: { statusRevisao: 'APROVADO' } });
          c = await resolverEmpreendimento(tx, `  residencial  AURORA teste ${sx} `);
          assert.equal(c.status, 'EXATA');
          assert.equal(c.utilizavel, true);
          m = await comporMensagemInicial(tx, { nomeCliente: 'cliente fictício', nomeCorretor: 'Corretora Teste', empreendimentoPortal: nome });
          assert.equal(m.modelo.nome, MODELO_EMPREENDIMENTO.nome);
          assert.match(m.texto, /apartamentos de 2 quartos com piscina/);

          // 3) mesma coisa com a sigla do estado → usada; sigla de OUTRO estado → só sugerida
          await tx.empreendimento.update({ where: { id: emp.id }, data: { estado: 'PE' } });
          c = await resolverEmpreendimento(tx, `Residencial PE Aurora Teste ${sx}`);
          assert.deepEqual([c.status, c.utilizavel, c.empreendimentoId], ['EXATA', true, emp.id]);
          c = await resolverEmpreendimento(tx, `Residencial BA Aurora Teste ${sx}`);
          assert.deepEqual([c.status, c.utilizavel], ['SUGERIDA', false]);

          // 4) dois cadastros parecidos → ambígua, sem associação
          for (const lado of ['Norte', 'Sul']) {
            const n = `Parque Teste ${lado} ${sx}`;
            await tx.empreendimento.create({ data: { nome: n, nomeNormalizado: normalizarNome(n), statusRevisao: 'APROVADO' } });
          }
          c = await resolverEmpreendimento(tx, `Parque Teste ${sx}`);
          assert.equal(c.status, 'AMBIGUA');
          assert.equal(c.empreendimentoId, null);

          // 5) não encontrado → genérica
          m = await comporMensagemInicial(tx, { nomeCliente: null, nomeCorretor: 'Corretora Teste', empreendimentoPortal: `Inexistente ${sx} Zeta` });
          assert.equal(m.modelo.nome, MODELO_GENERICO.nome);
          throw ROLLBACK;
        },
        { timeout: 60_000 },
      )
      .catch((e) => (e === ROLLBACK ? 'ok' : Promise.reject(e)));
    assert.equal(r, 'ok');
  });
});
