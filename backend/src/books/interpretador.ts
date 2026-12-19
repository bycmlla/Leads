/**
 * Interpretação determinística (sem IA) do conteúdo extraído de um book.
 *
 * Princípios:
 *  • Nada é inventado: todo valor vem de um trecho do documento (ou do nome do arquivo), com páginas.
 *  • Metragem, quartos, suítes e vagas só são associados quando aparecem JUNTOS (mesmo trecho
 *    ou linha imediatamente seguinte na mesma coluna). Caso contrário, ficam sem associação + "conferir".
 *  • Áreas de cômodos (varanda, suíte, circulação…), terreno e lazer não viram metragem de unidade.
 *  • Avisos legais e páginas de mapa (POIs do entorno) são ignorados para lazer/diferenciais.
 */
import type { CategoriaInfoComercial } from '../generated/prisma/enums';
import type { ArquivoBook } from './catalogo';
import { AVISO_LEGAL, BAIRROS, CIDADES, MESES, PALAVRAS_MAPA, TERMOS } from './dicionario';
import type { ExtracaoBruta, LinhaOcr, PaginaBruta } from './extrator';

export const VERSAO_EXTRATOR = '1.0.0';

export type Origem = 'texto' | 'ocr' | 'arquivo';

export interface Campo<T> {
  valor: T | null;
  paginas: number[];
  origem: Origem | null;
  confianca: number;
  conferir: boolean;
  motivo?: string;
  trecho?: string;
}

export interface TipologiaExtraida {
  chave: string;
  rotulo: string;
  tipo: string | null;
  areaPrivativaM2: number | null;
  quartos: number | null;
  suites: number | null;
  vagas: number | null;
  unidades: number | null;
  paginas: number[];
  origem: Origem;
  confianca: number;
  conferir: boolean;
  motivo?: string;
  trecho: string;
  /** Qualificador da planta, como no documento (ex.: "Térreo", "1º, 2º e 3º andares"). */
  descricao: string | null;
}

export interface ItemExtraido {
  categoria: CategoriaInfoComercial;
  chave: string;
  valor: string;
  valorNumerico?: number | null;
  unidade?: string | null;
  paginas: number[];
  origem: Origem;
  confianca: number;
  conferir: boolean;
  motivo?: string;
  trecho?: string;
}

export interface Pendencia {
  campo: string;
  motivo: string;
  paginas?: number[];
}

export interface ExtracaoEmpreendimento {
  versaoExtrator: string;
  geradoEm: string;
  arquivo: {
    nome: string;
    sha256: string;
    tamanhoBytes: number;
    paginas: number;
    paginasComTexto: number;
    paginasSomenteOcr: number;
    paginasSemConteudo: number[];
    avisos: string[];
    problemas: string[];
    dirImagens: string | null;
  };
  empreendimento: {
    slug: string;
    nome: Campo<string>;
    nomeComercial: Campo<string>;
    variacoesNome: string[];
    descricao: Campo<string>;
    endereco: Campo<string>;
    bairro: Campo<string>;
    cidade: Campo<string>;
    estado: Campo<string>;
    linkOficial: Campo<string>;
    previsaoEntrega: Campo<{ texto: string; data: string | null }>;
    quantidadeTorres: Campo<number>;
    quantidadeUnidades: Campo<number>;
    pavimentos: Campo<{ texto: string; quantidade: number | null }>;
  };
  tipologias: TipologiaExtraida[];
  metragensSemAssociacao: { areaM2: number; paginas: number[]; trecho: string }[];
  itens: ItemExtraido[];
  resumoComercial: { texto: string | null; curto: string | null; baseadoEm: string[] };
  pendencias: Pendencia[];
}

// ----------------------------------------------------------------------------- normalização

const MAPA_ACENTOS: Record<string, string> = {
  á: 'a', à: 'a', â: 'a', ã: 'a', ä: 'a', é: 'e', è: 'e', ê: 'e', ë: 'e', í: 'i', ì: 'i', î: 'i', ï: 'i',
  ó: 'o', ò: 'o', ô: 'o', õ: 'o', ö: 'o', ú: 'u', ù: 'u', û: 'u', ü: 'u', ç: 'c', ñ: 'n', '²': '2', 'º': 'o', 'ª': 'a', '–': '-', '—': '-',
};
/** Minúsculas sem acentos, preservando o comprimento (índices alinhados com o original). */
export function norm(s: string): string {
  let out = '';
  for (const ch of s.toLowerCase()) out += MAPA_ACENTOS[ch] ?? (ch.length === 1 ? ch : ' ');
  return out;
}

function numeroBr(s: string): number | null {
  const limpo = s.replace(/\s/g, '');
  let n: number;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(limpo)) n = Number(limpo.replace(/\./g, '').replace(',', '.'));
  else n = Number(limpo.replace(',', '.').replace('/', '.'));
  return Number.isFinite(n) ? n : null;
}

const NUM_EXTENSO: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const inteiro = (s: string) => NUM_EXTENSO[s] ?? Number(s);

function formatarArea(n: number): string {
  return n.toLocaleString('pt-BR', { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 }) + ' m²';
}

function titulo(s: string): string {
  const min = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((p, i) => (i > 0 && min.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

// ----------------------------------------------------------------------------- segmentos

interface Segmento {
  pagina: number;
  texto: string;
  n: string;
  origem: 'texto' | 'ocr';
  prox: Segmento | null;
  legal: boolean;
}

function segmentosTexto(p: PaginaBruta): Segmento[] {
  const linhas = p.texto.split('\n');
  const porLinha: { col: number; seg: Segmento }[][] = [];
  linhas.forEach((linha, li) => {
    const lista: { col: number; seg: Segmento }[] = [];
    const re = /\S+(?:\s{1,2}\S+)*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(linha))) {
      const texto = m[0].trim();
      if (texto.length < 2) continue;
      const n = norm(texto);
      lista.push({ col: m.index, seg: { pagina: p.pagina, texto, n, origem: 'texto', prox: null, legal: AVISO_LEGAL.test(n) } });
    }
    porLinha[li] = lista;
  });
  // encadeia com o segmento da próxima linha não vazia na mesma coluna
  for (let li = 0; li < porLinha.length; li++) {
    let lj = li + 1;
    while (lj < porLinha.length && porLinha[lj].length === 0 && lj - li < 3) lj++;
    if (lj >= porLinha.length) break;
    for (const a of porLinha[li]) {
      const b = porLinha[lj].find((x) => Math.abs(x.col - a.col) <= 8);
      if (b) a.seg.prox = b.seg;
    }
  }
  return porLinha.flat().map((x) => x.seg);
}

function segmentosOcr(p: PaginaBruta): Segmento[] {
  const largura = p.largura ?? 2400;
  const linhas = [...p.ocr].sort((a, b) => a.y - b.y || a.x - b.x);
  const segs = linhas.map((l) => {
    const n = norm(l.t);
    return { l, seg: { pagina: p.pagina, texto: l.t.trim(), n, origem: 'ocr' as const, prox: null as Segmento | null, legal: AVISO_LEGAL.test(n) } };
  });
  for (const a of segs) {
    const b = segs.find(
      (x) => x !== a && x.l.y > a.l.y + a.l.h * 0.5 && x.l.y - (a.l.y + a.l.h) < a.l.h * 1.6 && Math.abs(x.l.x - a.l.x) < largura * 0.04,
    );
    if (b) a.seg.prox = b.seg;
  }
  return segs.map((x) => x.seg).filter((s) => s.texto.length >= 2);
}

/** Blocos de prosa (OCR): linhas consecutivas alinhadas à esquerda. */
function blocosProsa(p: PaginaBruta): string[] {
  const largura = p.largura ?? 2400;
  const linhas: LinhaOcr[] = [...p.ocr].sort((a, b) => a.y - b.y || a.x - b.x);
  const usados = new Set<LinhaOcr>();
  const blocos: string[] = [];
  for (const ini of linhas) {
    if (usados.has(ini)) continue;
    const bloco = [ini];
    usados.add(ini);
    let atual = ini;
    for (;;) {
      const prox = linhas.find(
        (l) => !usados.has(l) && Math.abs(l.x - ini.x) < largura * 0.025 && l.y > atual.y && l.y - (atual.y + atual.h) < atual.h * 1.3,
      );
      if (!prox) break;
      bloco.push(prox);
      usados.add(prox);
      atual = prox;
    }
    const texto = bloco
      .map((l) => l.t.trim())
      .join(' ')
      .replace(/(\p{L})- (\p{L})/gu, '$1$2')
      .replace(/\s+/g, ' ')
      .trim();
    blocos.push(texto);
  }
  return blocos;
}

// ----------------------------------------------------------------------------- acumulador genérico

class Acumulador<T> {
  private mapa = new Map<string, { valor: T; paginas: Set<number>; origens: Set<'texto' | 'ocr'>; trecho: string; n: number }>();
  add(chave: string, valor: T, s: Segmento, trecho?: string) {
    const e = this.mapa.get(chave);
    if (e) {
      e.paginas.add(s.pagina);
      e.origens.add(s.origem);
      e.n++;
      if (s.origem === 'texto' && !e.origens.has('texto')) e.trecho = trecho ?? s.texto;
    } else {
      this.mapa.set(chave, { valor, paginas: new Set([s.pagina]), origens: new Set([s.origem]), trecho: (trecho ?? s.texto).slice(0, 300), n: 1 });
    }
  }
  lista() {
    return [...this.mapa.entries()].map(([chave, e]) => ({
      chave,
      valor: e.valor,
      paginas: [...e.paginas].sort((a, b) => a - b),
      origem: (e.origens.has('texto') ? 'texto' : 'ocr') as 'texto' | 'ocr',
      trecho: e.trecho,
      n: e.n,
    }));
  }
  get tamanho() {
    return this.mapa.size;
  }
}

const vazio = <T>(motivo?: string): Campo<T> => ({ valor: null, paginas: [], origem: null, confianca: 0, conferir: !!motivo, motivo });

// ----------------------------------------------------------------------------- regras

// O número não pode estar colado a uma letra/dígito ("41t50m2" é OCR ilegível, não 50 m²).
const RE_AREA = /(?<![a-z0-9])(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{1,4}(?:[,./]\d{1,2})?)\s?m\s?[2²](?![0-9a-z])/g;
/** OCR costuma inserir espaço após a vírgula decimal ("69, 19M2" → "69,19M2"). */
const juntarDecimalOcr = (n: string) => n.replace(/(\d),\s+(\d{1,2})\s?(m\s?[2²])/g, '$1,$2$3');
/** Versão sem flag global, para .test() sem estado entre chamadas. */
const TEM_AREA = new RegExp(RE_AREA.source);
const RE_COMODO = /\b(living|sala|estar|jantar|cozinha|coz\.|varanda|terraco|banho|banheiro|bwc|wc|sanit|lavabo|circ|closet|area serv|a\. ?serv|servico|vestibulo|despensa|deposito|hall|copa|escritorio|lavand|garagem|quintal|deck|solarium|lazer|terreno|construida|loja|praca|implantacao|comum|comuns|jardim|quarto|suite|dorm|piscina|gourmet)\b/;
const RE_UNIDADE = /\b(apto|aptos|apartamentos?|privativ\w*|garden|studios?|loft|flat|casas?|cobertura|duplex|unidades?|quarto ?\/ ?sala|quarto e sala)\b|\d\s*(quartos?|suites?|qtos?\.?|dorm)/;

function tipoDaUnidade(n: string): string | null {
  if (/\bstudios?\b/.test(n)) return 'Studio';
  if (/\bloft/.test(n)) return 'Loft';
  if (/quarto ?\/ ?sala|quarto e sala/.test(n)) return 'Quarto e sala';
  if (/\bgarden\b/.test(n)) return 'Garden';
  if (/\bcobertura/.test(n)) return 'Cobertura';
  if (/\bduplex/.test(n)) return 'Duplex';
  if (/\bflat\b/.test(n)) return 'Flat';
  if (/\bcasas?\b/.test(n)) return 'Casa';
  if (/\b(apto|aptos|apartamentos?)\b/.test(n)) return 'Apartamento';
  return null;
}

function extrairQuartos(n: string): { quartos: number | null; suites: number | null } {
  const q = n.match(/\b(\d{1,2}|um|uma|dois|duas|tres|quatro|cinco)\s*(quartos?|qtos?\.?|dorm\w*)\b/);
  const s = n.match(/\b(\d{1,2}|uma|duas|tres|quatro|cinco)\s*su[i]tes?\b/);
  let quartos = q ? inteiro(q[1]) : null;
  if (quartos === null && /quarto ?\/ ?sala|quarto e sala/.test(n)) quartos = 1;
  return { quartos, suites: s ? inteiro(s[1]) : null };
}

/** Parênteses do rótulo da planta que qualificam a unidade: "(TÉRREO)", "(1º, 2º E 3º ANDARES)". */
function qualificador(texto: string): string | null {
  for (const m of texto.matchAll(/\(([^)]{3,40})\)/g)) {
    const q = m[1].trim();
    const n = norm(q);
    if (/^(apto\.?|apartamento|garden)$/.test(n) || /^\d+\s*unidades?$/.test(n) || /su[i]te/.test(n)) continue;
    if (/terreo|andar|pavimento|tipo|cobertura|duplex|final|coluna|torre|bloco|opcao/.test(n)) return titulo(q).replace(/\bE\b/g, 'e');
  }
  return null;
}

function rotuloTipologia(t: { tipo: string | null; quartos: number | null; suites: number | null; areaPrivativaM2: number | null; descricao?: string | null }): string {
  const partes: string[] = [t.tipo ?? 'Unidade'];
  if (t.quartos !== null && t.tipo !== 'Quarto e sala') partes.push(`${t.quartos} ${t.quartos === 1 ? 'quarto' : 'quartos'}`);
  if (t.suites !== null) partes.push(`${t.suites} ${t.suites === 1 ? 'suíte' : 'suítes'}`);
  if (t.areaPrivativaM2 !== null) partes.push(formatarArea(t.areaPrivativaM2));
  if (t.descricao) partes.push(t.descricao);
  return partes.join(' · ');
}

// ----------------------------------------------------------------------------- principal

export function interpretar(book: ArquivoBook, bruto: ExtracaoBruta): ExtracaoEmpreendimento {
  const paginas = bruto.paginas;
  const pendencias: Pendencia[] = [];
  const segsTexto = paginas.flatMap(segmentosTexto);
  const segsOcr = paginas.flatMap(segmentosOcr);
  // Páginas com texto vetorial: o texto é a fonte principal; o OCR complementa (texto dentro de imagens).
  const todos = [...segsTexto, ...segsOcr];
  const uteis = todos.filter((s) => !s.legal);

  // Páginas de mapa (muitos pontos de interesse do entorno)
  const paginasMapa = new Set<number>();
  for (const p of paginas) {
    const n = norm(p.texto + ' ' + p.ocr.map((l) => l.t).join(' '));
    const pois = new Set((n.match(PALAVRAS_MAPA) ?? []).map((x) => x));
    if (pois.size >= 3) paginasMapa.add(p.pagina);
  }

  // ------------------------------------------------------------- tipologias
  const tipos = new Map<string, TipologiaExtraida>();
  const semAssoc = new Map<string, { areaM2: number; paginas: Set<number>; trecho: string }>();
  const resumoQuartos = new Acumulador<string>();
  const jardins = new Acumulador<number>();
  /** Quantas vezes cada metragem aparece no documento (repetição dá segurança a leituras de OCR). */
  const ocorrenciasArea = new Map<string, number>();
  /** "Apartamentos com 2 quartos terão 01 vaga" → vagas por quantidade de quartos, dito pelo próprio texto. */
  const vagasPorQuartos = new Map<number, { vagas: number; pagina: number; trecho: string }>();

  for (const s of uteis) {
    const areas = [...juntarDecimalOcr(s.n).matchAll(RE_AREA)].map((m) => ({ bruto: m[1], valor: numeroBr(m[1]) })).filter((a) => a.valor !== null) as { bruto: string; valor: number }[];
    for (const a of areas) ocorrenciasArea.set(a.valor.toFixed(2), (ocorrenciasArea.get(a.valor.toFixed(2)) ?? 0) + 1);
    const contextoUnidade = RE_UNIDADE.test(s.n);

    // resumo de quartos ("2 e 3 quartos", "studio, 1 e 2 quartos")
    const rq = s.n.match(/\b(studios?,?\s*)?(\d)\s*(?:,\s*\d\s*)*e\s*(\d)\s*quartos\b/);
    if (rq) resumoQuartos.add(norm(rq[0]).replace(/\s+/g, ' '), s.texto.slice(rq.index ?? 0, (rq.index ?? 0) + rq[0].length), s);

    const vq = (s.n + ' ' + (s.prox?.n ?? '')).match(
      /(?:apartamentos?|aptos?\.?|unidades?)(?: tipo)? (?:com|de) 0?(\d{1,2}) quartos? (?:terao|tera|possuem|possui|tem|com)(?: o)?(?: direito)?(?: de uso)?(?: de| a)? 0?(\d{1,2}) vagas?/,
    );
    if (vq && !vagasPorQuartos.has(Number(vq[1]))) vagasPorQuartos.set(Number(vq[1]), { vagas: Number(vq[2]), pagina: s.pagina, trecho: s.texto.slice(0, 200) });

    if (!areas.length) continue;
    const areasUnidade = areas.filter((a) => a.valor >= 15 && a.valor <= 1500);
    if (!areasUnidade.length) continue;
    const ehComodo = RE_COMODO.test(s.n) && !contextoUnidade;
    if (ehComodo) continue;

    // "21M2 (GARDEN)" / "25,69 m² - garden" / "+ aprox. 53 m2 de garden" / "18,46m2 DE JARDIM PRIVATIVO":
    // área do jardim privativo, não da unidade
    const areaDeJardim = /m\s?[2²]\s*(de\s+)?(garden|jardim)\b|\b(garden|jardim)( privativo)?\s*(de\s*)?(\+\s*)?[\d.,]+\s?m\s?[2²]/.test(s.n);
    if (areas.length === 1 && (areaDeJardim || (/\bgarden\b/.test(s.n) && !/\b(apto|aptos|apartamentos?)\b|\d\s*(quartos?|suites?)/.test(s.n)))) {
      jardins.add(areas[0].valor.toFixed(2), areas[0].valor, s);
      continue;
    }
    // Linha-resumo com vários tipos ("studio, 1 e 2 quartos e 61 m2"): não é uma tipologia única
    if (/\b\d\s*(?:,\s*\d\s*)*e\s*\d\s*quartos\b/.test(s.n) || (/\bstudios?\b/.test(s.n) && /\d\s*quartos/.test(s.n))) {
      for (const a of areasUnidade) {
        const k = a.valor.toFixed(2);
        const e = semAssoc.get(k);
        if (e) e.paginas.add(s.pagina);
        else semAssoc.set(k, { areaM2: a.valor, paginas: new Set([s.pagina]), trecho: s.texto.slice(0, 200) });
      }
      continue;
    }
    // Par de metragens do mesmo tipo ("58m² e 59m²" + "2 quartos" na linha seguinte)
    const parDeAreas = areas.length === 2 && /^[\s\d.,]+m\s?[2²]\s*(e|a|\/|-)\s*[\d.,]+\s?m\s?[2²]\s*$/.test(s.n);

    if ((areasUnidade.length === 1 && areas.length === 1) || parDeAreas) {
     for (const area of parDeAreas ? areasUnidade : [areasUnidade[0]]) {
      let { quartos, suites } = extrairQuartos(s.n);
      let tipo = tipoDaUnidade(s.n);
      let vm = s.n.match(/\b(\d{1,2})\s*vagas?\b/);
      let viaProx = false;
      // Só rótulos curtos da linha de baixo (ex.: "2 QUARTOS", "1 VAGA") — nunca frases.
      const prox = s.prox && s.prox.texto.length <= 40 && !TEM_AREA.test(s.prox.n) ? s.prox : null;
      if (prox) {
        if (quartos === null && suites === null) {
          const q2 = extrairQuartos(prox.n);
          if (q2.quartos !== null || q2.suites !== null) {
            ({ quartos, suites } = q2);
            viaProx = true;
          }
        }
        if (!vm) {
          const v2 = prox.n.match(/^\s*(\d{1,2})\s*vagas?\b/);
          if (v2) {
            vm = v2;
            viaProx = true;
          }
        }
        tipo = tipo ?? tipoDaUnidade(prox.n);
      }
      const um = s.n.match(/\(?\b(\d{1,4})\s*unidades?\b\)?/);
      const temQuartos = quartos !== null || suites !== null || (tipo !== null && tipo !== 'Apartamento');
      if (!temQuartos && !contextoUnidade) {
        // metragem solta, sem contexto de unidade → não vira tipologia
        continue;
      }
      const decimalDuvidoso = area.bruto.includes('/');
      const base = s.origem === 'texto' ? 0.9 : 0.75;
      let confianca = base - (viaProx ? 0.15 : 0) - (temQuartos ? 0 : 0.3) - (decimalDuvidoso ? 0.2 : 0);
      confianca = Math.max(0.2, Math.round(confianca * 100) / 100);
      const motivos: string[] = [];
      if (!temQuartos) motivos.push('metragem sem quartos/suítes no mesmo trecho');
      if (viaProx) motivos.push('dados associados pela linha seguinte da mesma coluna');
      if (decimalDuvidoso) motivos.push('separador decimal ilegível no OCR');
      if (s.origem === 'ocr') motivos.push('lido por OCR');
      const t: TipologiaExtraida = {
        chave: '',
        rotulo: '',
        tipo,
        areaPrivativaM2: area.valor,
        quartos,
        suites: suites !== null && quartos !== null && suites > quartos ? null : suites,
        vagas: vm ? Number(vm[1]) : null,
        unidades: um && Number(um[1]) >= 2 ? Number(um[1]) : null,
        descricao: qualificador(s.texto),
        paginas: [s.pagina],
        origem: s.origem,
        confianca,
        conferir: confianca < 0.7 || decimalDuvidoso || !temQuartos,
        motivo: motivos.join('; ') || undefined,
        trecho: (viaProx && prox ? `${s.texto} / ${prox.texto}` : s.texto).slice(0, 380),
      };
      t.rotulo = rotuloTipologia(t);
      t.chave = norm(`${t.tipo ?? ''}|${t.quartos ?? ''}|${t.suites ?? ''}|${area.valor.toFixed(2)}|${t.descricao ?? ''}`);
      const ex = tipos.get(t.chave);
      if (ex) {
        ex.paginas = [...new Set([...ex.paginas, ...t.paginas])].sort((a, b) => a - b);
        if (t.confianca > ex.confianca) {
          ex.confianca = t.confianca;
          ex.trecho = t.trecho;
          ex.origem = t.origem;
          ex.conferir = t.conferir;
          ex.motivo = t.motivo;
        }
        if (ex.vagas === null) ex.vagas = t.vagas;
        else if (t.vagas !== null && t.vagas !== ex.vagas) {
          ex.conferir = true;
          ex.motivo = [ex.motivo, `vagas divergentes (${ex.vagas} × ${t.vagas})`].filter(Boolean).join('; ');
        }
        if (ex.unidades === null) ex.unidades = t.unidades;
      } else {
        tipos.set(t.chave, t);
      }
     }
    } else if (contextoUnidade || areasUnidade.length >= 2) {
      for (const a of areasUnidade) {
        if (a.valor < 18) continue;
        const k = a.valor.toFixed(2);
        const e = semAssoc.get(k);
        if (e) e.paginas.add(s.pagina);
        else semAssoc.set(k, { areaM2: a.valor, paginas: new Set([s.pagina]), trecho: s.texto.slice(0, 200) });
      }
    }
  }

  // Mesma planta (quartos, suítes, área, qualificador) lida com rótulos diferentes (ex.: texto "2 quartos 62 m²"
  // e OCR "Garden · 2 quartos 62 m²"): funde na leitura mais confiável. Tipos específicos conflitantes ficam.
  const generico = (tipo: string | null) => tipo === null || tipo === 'Apartamento';
  const brutos = [...tipos.values()].sort((a, b) => b.confianca - a.confianca);
  const listaTipos: TipologiaExtraida[] = [];
  for (const t of brutos) {
    const mesmo = listaTipos.find(
      (o) => o.areaPrivativaM2 === t.areaPrivativaM2 && o.quartos === t.quartos && o.suites === t.suites && o.descricao === t.descricao && (generico(o.tipo) || generico(t.tipo) || o.tipo === t.tipo),
    );
    if (!mesmo) {
      listaTipos.push(t);
      continue;
    }
    mesmo.paginas = [...new Set([...mesmo.paginas, ...t.paginas])].sort((a, b) => a - b);
    if (mesmo.vagas === null) mesmo.vagas = t.vagas;
    if (mesmo.unidades === null) mesmo.unidades = t.unidades;
    if (generico(mesmo.tipo) && !generico(t.tipo) && t.origem === 'texto') mesmo.tipo = t.tipo;
    mesmo.rotulo = rotuloTipologia(mesmo);
  }

  // Remove tipologias "só metragem" quando existe outra mais completa com a mesma área
  const tipologias = listaTipos.filter((t) => {
    if (t.quartos !== null || t.suites !== null) return true;
    const melhor = listaTipos.find((o) => o !== t && o.areaPrivativaM2 === t.areaPrivativaM2 && (o.quartos !== null || o.suites !== null));
    if (melhor) {
      melhor.paginas = [...new Set([...melhor.paginas, ...t.paginas])].sort((a, b) => a - b);
      return false;
    }
    return true;
  });
  // Leituras de OCR: só são aceitas sem conferência se a metragem aparece mais de uma vez no documento
  // (OCR pode trocar dígitos, ex.: 116,67 → 716,67).
  for (const t of tipologias) {
    if (t.origem === 'ocr' && t.areaPrivativaM2 !== null && (ocorrenciasArea.get(t.areaPrivativaM2.toFixed(2)) ?? 0) < 2) {
      t.conferir = true;
      t.confianca = Math.min(t.confianca, 0.6);
      t.motivo = [t.motivo, 'metragem lida por OCR uma única vez'].filter(Boolean).join('; ');
    }
  }
  // Metragem muito distante das demais do mesmo empreendimento → provável erro de leitura
  const areasOrd = tipologias.map((t) => t.areaPrivativaM2).filter((a): a is number => a !== null).sort((a, b) => a - b);
  if (areasOrd.length >= 3) {
    const mediana = areasOrd[Math.floor(areasOrd.length / 2)];
    for (const t of tipologias) {
      if (t.areaPrivativaM2 !== null && (t.areaPrivativaM2 > mediana * 3.5 || t.areaPrivativaM2 < mediana / 3.5)) {
        t.conferir = true;
        t.confianca = Math.min(t.confianca, 0.5);
        t.motivo = [t.motivo, `metragem atípica para este empreendimento (mediana ${formatarArea(mediana)})`].filter(Boolean).join('; ');
      }
    }
  }
  // Mesma área com quartos diferentes → conflito
  for (const t of tipologias) {
    const conflito = tipologias.find((o) => o !== t && o.areaPrivativaM2 === t.areaPrivativaM2 && o.quartos !== null && t.quartos !== null && o.quartos !== t.quartos);
    if (conflito) {
      t.conferir = true;
      t.motivo = [t.motivo, 'mesma metragem com quantidade de quartos diferente em outro trecho'].filter(Boolean).join('; ');
    }
  }
  for (const t of tipologias) {
    const vq = t.quartos !== null ? vagasPorQuartos.get(t.quartos) : undefined;
    if (vq && t.vagas === null) {
      t.vagas = vq.vagas;
      if (!t.paginas.includes(vq.pagina)) t.paginas.push(vq.pagina);
      t.trecho = `${t.trecho} / ${vq.trecho}`.slice(0, 380);
    }
  }
  tipologias.sort((a, b) => (a.areaPrivativaM2 ?? 0) - (b.areaPrivativaM2 ?? 0));
  const areasAssociadas = new Set(tipologias.map((t) => t.areaPrivativaM2?.toFixed(2)));
  const metragensSemAssociacao = [...semAssoc.values()]
    .filter((m) => !areasAssociadas.has(m.areaM2.toFixed(2)))
    .map((m) => ({ areaM2: m.areaM2, paginas: [...m.paginas].sort((a, b) => a - b), trecho: m.trecho }))
    .sort((a, b) => a.areaM2 - b.areaM2);

  // ------------------------------------------------------------- itens (lazer, serviços, infraestrutura, diferenciais)
  const itensAcc = new Map<string, Acumulador<string>>();
  for (const s of uteis) {
    if (paginasMapa.has(s.pagina)) continue;
    for (const termo of TERMOS) {
      if (termo.re.test(s.n)) {
        const k = `${termo.categoria}|${termo.chave}`;
        if (!itensAcc.has(k)) itensAcc.set(k, new Acumulador<string>());
        itensAcc.get(k)!.add(termo.chave, termo.rotulo, s);
      }
    }
  }
  const itens: ItemExtraido[] = [];
  for (const [k, acc] of itensAcc) {
    const [categoria] = k.split('|') as [CategoriaInfoComercial];
    for (const e of acc.lista()) {
      const fraco = e.origem === 'ocr' && e.paginas.length === 1;
      itens.push({
        categoria,
        chave: e.chave,
        valor: e.valor,
        paginas: e.paginas,
        origem: e.origem,
        confianca: e.origem === 'texto' ? 0.85 : fraco ? 0.55 : 0.7,
        conferir: fraco,
        motivo: fraco ? 'citado uma única vez, lido por OCR' : undefined,
        trecho: e.trecho,
      });
    }
  }

  // ------------------------------------------------------------- números da ficha técnica
  const torres = new Acumulador<number>();
  const pavs = new Acumulador<{ texto: string; quantidade: number }>();
  const unidadesTotal = new Acumulador<number>();
  const extras: ItemExtraido[] = [];
  const addExtra = (categoria: CategoriaInfoComercial, chave: string, valor: string, s: Segmento, numero?: number | null, unidade?: string | null, conferir = false, motivo?: string) => {
    const ex = extras.find((x) => x.categoria === categoria && x.chave === chave);
    if (ex) {
      if (ex.valor !== valor) {
        ex.conferir = true;
        ex.motivo = `valores diferentes no documento: "${ex.valor}" e "${valor}"`;
      }
      if (!ex.paginas.includes(s.pagina)) ex.paginas.push(s.pagina);
      return;
    }
    extras.push({ categoria, chave, valor, valorNumerico: numero ?? null, unidade: unidade ?? null, paginas: [s.pagina], origem: s.origem, confianca: s.origem === 'texto' ? 0.85 : 0.65, conferir: conferir || s.origem === 'ocr', motivo: motivo ?? (s.origem === 'ocr' ? 'lido por OCR' : undefined), trecho: s.texto.slice(0, 200) });
  };

  for (const s of uteis) {
    const n = s.n;
    let m: RegExpMatchArray | null;
    if ((m = n.match(/\b(\d{1,2}|duas|tres|quatro|cinco|seis)\s+(torres|blocos)\b/))) {
      const q = inteiro(m[1]);
      if (q >= 2) torres.add(String(q), q, s);
    } else if (/\b(torre unica|uma unica torre|1 torre|uma torre)\b/.test(n)) torres.add('1', 1, s);

    for (const pm of n.matchAll(/(terreo\s*\+\s*)?\b(\d{1,3})\s*(pavimentos?|andares)(\s*tipos?)?/g)) {
      const q = Number(pm[2]);
      if (q < 2 || q > 80) continue;
      const original = s.texto.slice(pm.index ?? 0, (pm.index ?? 0) + pm[0].length).replace(/\s+/g, ' ').trim();
      pavs.add(norm(original), { texto: original, quantidade: q }, s);
    }

    for (const um of n.matchAll(/(?<!\()\b(\d{2,4})\s+(unidades|apartamentos)\b(?!\s*(por|p\/)\s*(andar|pavimento))/g)) {
      const q = Number(um[1]);
      if (q >= 10 && !/\)/.test(n.slice((um.index ?? 0) + um[0].length, (um.index ?? 0) + um[0].length + 2))) unidadesTotal.add(String(q), q, s);
    }
    if ((m = n.match(/\b(\d{1,2})\s*(apartamentos|aptos?\.?|unidades|uh)\s*(por|p\/)\s*(andar|pavimento)/))) addExtra('OUTRO', 'unidades_por_andar', `${m[1]} por andar`, s, Number(m[1]), 'unid/andar');
    if ((m = n.match(/\b(\d{2,4})\s*vagas\b(?!\s*(de|para)\s*(visitante|bicicleta|moto|aplicativ))/)) && Number(m[1]) >= 20) addExtra('ESTACIONAMENTO', 'vagas_total', `${m[1]} vagas`, s, Number(m[1]), 'vagas');
    if ((m = n.match(/\b(\d{1,3})\s*vagas?\s*(de|para)\s*(visitantes?)/))) addExtra('ESTACIONAMENTO', 'vagas_visitantes', `${m[1]} vagas de visitantes`, s, Number(m[1]), 'vagas');
    if ((m = n.match(/\b(\d{1,3})\s*vagas?\s*(de|para)\s*(bicicletas?|bikes?)/))) addExtra('ESTACIONAMENTO', 'vagas_bicicleta', `${m[1]} vagas para bicicleta`, s, Number(m[1]), 'vagas');
    if ((m = n.match(/\b(\d)\s*vagas?\s*(de garagem\s*)?por\s*(unidade|apartamento|apto)/))) addExtra('ESTACIONAMENTO', 'vagas_por_unidade', `${m[1]} vaga(s) por unidade`, s, Number(m[1]), 'vagas');
    if (/vagas? rotativ|vaga rotativa/.test(n)) addExtra('ESTACIONAMENTO', 'vagas_rotativas', 'Vagas rotativas (sujeitas à disponibilidade)', s);
    if ((m = n.match(/(area (do |de )?terreno|terreno)[^0-9]{0,25}(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{3,6}(?:,\d{1,2})?)\s?m\s?[2²]/))) {
      const v = numeroBr(m[3]);
      if (v && v >= 300) addExtra('OUTRO', 'area_terreno', formatarArea(v), s, v, 'm²');
    }
    if ((m = n.match(/(\+?\s*de\s*)?(\d{1,3}(?:\.\d{3})+|\d{3,5})\s?m\s?[2²]\s*(de\s*)?(area\s*de\s*)?lazer/))) {
      const v = numeroBr(m[2]);
      if (v) addExtra('LAZER', 'area_lazer', `${m[1] ? 'Mais de ' : ''}${formatarArea(v)} de lazer`, s, v, 'm²');
    }
    if ((m = s.texto.match(/(arquitetura|paisagismo|ambienta[çc][ãa]o|decora[çc][ãa]o|interiores)\s*[:|–-]\s*([A-ZÀ-Ú][\p{L}&.' ]{2,40})/iu))) {
      const quem = m[2].trim().replace(/\s{2,}.*/, '');
      if (quem.length >= 3 && !AVISO_LEGAL.test(norm(quem))) addExtra('DIFERENCIAL', `projeto_${norm(m[1]).replace(/[^a-z]/g, '')}`, `${titulo(m[1])}: ${quem}`, s, null, null, true, 'crédito de projeto — conferir grafia');
    }
    if (/pronto para morar|imovel pronto|unidades prontas/.test(n)) addExtra('OUTRO', 'status_obra', 'Pronto para morar', s, null, null, true, 'confirmar situação atual da obra');
  }

  // ------------------------------------------------------------- previsão de entrega
  const entregas = new Acumulador<{ texto: string; data: string | null }>();
  for (const s of uteis) {
    const m = s.n.match(/(previsao de entrega|entrega prevista|data de entrega|entrega|conclusao da obra|conclusao)\s*(para|em|:|-)?\s*((jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*\.?\s*(?:\/|de)?\s*(\d{4})|(\d{2})\s*\/\s*(\d{4})|(\d)o?\s*semestre\s*(?:de\s*)?(\d{4}))/);
    if (!m) continue;
    let data: string | null = null;
    if (m[4] && m[5]) data = `${m[5]}-${String(MESES[m[4]]).padStart(2, '0')}-01`;
    else if (m[6] && m[7] && Number(m[6]) >= 1 && Number(m[6]) <= 12) data = `${m[7]}-${m[6]}-01`;
    const ano = Number(m[5] ?? m[7] ?? m[9]);
    if (ano < 2015 || ano > 2040) continue;
    const texto = s.texto.slice(m.index ?? 0, (m.index ?? 0) + m[0].length).replace(/\s+/g, ' ').trim();
    entregas.add(norm(texto), { texto, data }, s);
  }

  // ------------------------------------------------------------- link oficial
  const links = new Acumulador<string>();
  for (const s of uteis) {
    for (const m of s.texto.matchAll(/\b(https?:\/\/[^\s|,;]+|www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s|,;]*)?)/gi)) {
      let url = m[1].replace(/[.)]+$/, '').toLowerCase();
      if (!/\.(com|br|net|org|imb\.br|com\.br)(\/|$)/.test(url)) continue;
      if (!/^https?:\/\//.test(url)) url = 'https://' + url;
      links.add(url, url, s);
    }
  }

  // ------------------------------------------------------------- cidade / bairro / endereço
  const nomeArqN = norm(book.nomeBase);
  const contCidade = new Map<string, { cidade: (typeof CIDADES)[number]; n: number; paginas: Set<number> }>();
  for (const s of uteis) {
    for (const c of CIDADES) {
      if (c.re.test(s.n)) {
        const e = contCidade.get(c.nome) ?? { cidade: c, n: 0, paginas: new Set<number>() };
        e.n++;
        e.paginas.add(s.pagina);
        contCidade.set(c.nome, e);
      }
    }
  }
  for (const c of CIDADES) {
    if (c.re.test(nomeArqN)) {
      const e = contCidade.get(c.nome) ?? { cidade: c, n: 0, paginas: new Set<number>() };
      e.n += 3;
      contCidade.set(c.nome, e);
    }
  }
  const rankCidade = [...contCidade.values()].sort((a, b) => b.n - a.n);
  let cidade: Campo<string> = vazio('cidade não identificada no documento');
  let estado: Campo<string> = vazio('UF não identificada no documento');
  if (rankCidade.length) {
    const [top, seg] = rankCidade;
    const clara = top.n >= 2 && (!seg || top.n >= seg.n * 2);
    cidade = {
      valor: top.cidade.nome,
      paginas: [...top.paginas].sort((a, b) => a - b),
      origem: top.paginas.size ? 'ocr' : 'arquivo',
      confianca: clara ? 0.8 : 0.5,
      conferir: !clara,
      motivo: clara ? undefined : `cidade mais citada (${top.n}×) com concorrentes: ${rankCidade.slice(1, 4).map((x) => `${x.cidade.nome} ${x.n}×`).join(', ')}`,
    };
    estado = { ...cidade, valor: top.cidade.uf, motivo: cidade.motivo ? 'derivada da cidade sugerida' : undefined };
  }

  let bairro: Campo<string> = vazio('bairro não identificado no documento');
  const explicitoBairro = new Acumulador<string>();
  for (const s of uteis) {
    const m = s.texto.match(/\bbairro\s+(?:do|da|de|dos|das)?\s*([A-ZÀ-Ú][\p{L}]+(?:\s+(?:d[aeo]s?\s+)?[A-ZÀ-Ú][\p{L}]+){0,3})/u);
    if (m) explicitoBairro.add(norm(m[1]), m[1].trim(), s);
  }
  const contBairro = new Map<string, { n: number; paginas: Set<number>; origem: 'texto' | 'ocr' }>();
  const candidatosBairro = cidade.valor ? (BAIRROS[cidade.valor] ?? []) : Object.values(BAIRROS).flat();
  for (const b of candidatosBairro) {
    const re = new RegExp(`\\b${norm(b).replace(/\s+/g, '\\s+')}\\b`);
    for (const s of uteis) {
      if (re.test(s.n)) {
        const e = contBairro.get(b) ?? { n: 0, paginas: new Set<number>(), origem: s.origem };
        e.n++;
        e.paginas.add(s.pagina);
        contBairro.set(b, e);
      }
    }
    if (re.test(nomeArqN)) {
      const e = contBairro.get(b) ?? { n: 0, paginas: new Set<number>(), origem: 'texto' as const };
      e.n += 3;
      contBairro.set(b, e);
    }
  }
  const expl = explicitoBairro.lista().sort((a, b) => b.n - a.n)[0];
  const rankBairro = [...contBairro.entries()].sort((a, b) => b[1].n - a[1].n);
  if (expl) {
    bairro = { valor: titulo(expl.valor), paginas: expl.paginas, origem: expl.origem, confianca: 0.7, conferir: true, motivo: 'citado como "bairro …" no documento — conferir', trecho: expl.trecho };
  } else if (rankBairro.length) {
    const [nome, e] = rankBairro[0];
    bairro = { valor: nome, paginas: [...e.paginas].sort((a, b) => a - b), origem: e.origem, confianca: 0.5, conferir: true, motivo: `bairro mais citado (${e.n}×); outros: ${rankBairro.slice(1, 4).map(([b, x]) => `${b} ${x.n}×`).join(', ') || 'nenhum'}` };
  }

  const enderecos = new Acumulador<string>();
  const RE_END = /\b(Rua|R\.|Avenida|Av\.?|Alameda|Al\.|Estrada|Rodovia|Rod\.|Travessa|Tv\.|Praça)\s+([A-ZÀ-Ú0-9][\p{L}0-9ºª'.\s-]{2,60}?)\s*,\s*(?:n[ºo°.]?\s*)?(\d{1,5})\b/iu;
  for (const s of uteis) {
    const m = s.texto.match(RE_END);
    if (!m) continue;
    const texto = `${titulo(m[1].replace(/\.$/, '') === 'Av' ? 'Avenida' : m[1])} ${m[2].replace(/\s+/g, ' ').trim()}, ${m[3]}`.replace(/^R /, 'Rua ').replace(/^Av\. /, 'Avenida ');
    enderecos.add(norm(texto), texto, s);
  }
  const rankEnd = enderecos
    .lista()
    .map((e) => {
      let pontos = e.n;
      const pagsContexto = e.paginas.filter((pg) => {
        const p = paginas[pg - 1];
        return /endereco|localizacao|stand|central de vendas|decorado/.test(norm(p.texto + ' ' + p.ocr.map((l) => l.t).join(' ')));
      });
      pontos += pagsContexto.length * 2;
      if (e.paginas.some((pg) => pg >= paginas.length - 2)) pontos += 1;
      return { ...e, pontos };
    })
    .sort((a, b) => b.pontos - a.pontos);
  const endereco: Campo<string> = rankEnd.length
    ? { valor: rankEnd[0].valor, paginas: rankEnd[0].paginas, origem: rankEnd[0].origem, confianca: rankEnd[0].pontos >= 3 ? 0.65 : 0.45, conferir: true, motivo: rankEnd.length > 1 ? `${rankEnd.length} endereços citados (mapa/entorno); confirmar qual é o do empreendimento` : 'confirmar se é o endereço do empreendimento', trecho: rankEnd[0].trecho }
    : vazio('endereço com número não encontrado no documento');

  // ------------------------------------------------------------- descrição
  const blocos: { texto: string; pagina: number }[] = [];
  const limitePag = Math.max(6, Math.ceil(paginas.length * 0.6));
  for (const p of paginas.slice(0, limitePag)) {
    if (paginasMapa.has(p.pagina)) continue;
    for (const b of blocosProsa(p)) {
      const n = norm(b);
      const letras = (b.match(/\p{L}/gu) ?? []).length / Math.max(1, b.length);
      const palavras = b.split(/\s+/).length;
      if (b.length >= 160 && letras >= 0.72 && palavras >= 25 && !AVISO_LEGAL.test(n) && !/\b(rua|avenida)\b.*\b(rua|avenida)\b/.test(n)) blocos.push({ texto: b, pagina: p.pagina });
    }
  }
  const unicos = blocos.filter((b, i) => blocos.findIndex((o) => norm(o.texto).slice(0, 60) === norm(b.texto).slice(0, 60)) === i);
  let descricao: Campo<string> = vazio('nenhum parágrafo descritivo identificado');
  if (unicos.length) {
    let texto = unicos.slice(0, 2).map((b) => b.texto).join(' ');
    if (texto.length > 900) texto = texto.slice(0, 900).replace(/[^.!?]*$/, '').trim() || texto.slice(0, 900) + '…';
    descricao = { valor: texto, paginas: [...new Set(unicos.slice(0, 2).map((b) => b.pagina))], origem: 'ocr', confianca: 0.6, conferir: true, motivo: 'texto reconstruído por OCR — revisar ortografia e se descreve o empreendimento' };
  }

  // ------------------------------------------------------------- nome
  const nomeN = norm(book.nomeBase).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const reNome = new RegExp(`\\b${nomeN.split(' ').join('[\\s\\-]*')}\\b`);
  const ocorrNome = uteis.filter((s) => reNome.test(s.n.replace(/[^a-z0-9 \-]/g, ' ')));
  const pagsNome = [...new Set(ocorrNome.map((s) => s.pagina))].sort((a, b) => a - b);
  // Grafia do documento (acentos) quando o nome aparece no texto: "Maceio" (arquivo) → "Maceió".
  const grafias = new Map<string, number>();
  for (const s of ocorrNome) {
    const ini = s.n.replace(/[^a-z0-9 \-]/g, ' ').search(reNome);
    if (ini < 0) continue;
    const trecho = s.texto.slice(ini, ini + nomeN.length + 6).match(new RegExp(`^${nomeN.split(' ').map(() => '[\\p{L}\\d]+').join('[\\s\\-]+')}`, 'u'));
    if (trecho) grafias.set(trecho[0], (grafias.get(trecho[0]) ?? 0) + 1);
  }
  const melhorGrafia = [...grafias.entries()]
    .map(([g, n]) => ({ g: titulo(g), n, acentos: (g.match(/[À-ú]/g) ?? []).length }))
    .sort((a, b) => b.acentos - a.acentos || b.n - a.n)[0];
  const nomeFinal = melhorGrafia && norm(melhorGrafia.g) === norm(book.nomeBase) ? melhorGrafia.g : book.nomeBase;
  const nome: Campo<string> = { valor: nomeFinal, paginas: pagsNome, origem: pagsNome.length ? 'texto' : 'arquivo', confianca: pagsNome.length ? 0.9 : 0.6, conferir: !pagsNome.length, motivo: pagsNome.length ? undefined : 'nome vindo do arquivo; não encontrado no texto (logotipo em imagem?)' };
  const nomeComercial: Campo<string> = { ...nome };

  // ------------------------------------------------------------- consolidação de campos únicos
  function unico<T>(acc: Acumulador<T>, rotulo: string, motivoVazio: string): Campo<T> {
    const l = acc.lista();
    if (!l.length) return vazio<T>();
    if (l.length === 1) {
      const e = l[0];
      return { valor: e.valor, paginas: e.paginas, origem: e.origem, confianca: e.origem === 'texto' ? 0.85 : 0.65, conferir: e.origem === 'ocr', motivo: e.origem === 'ocr' ? 'lido por OCR' : undefined, trecho: e.trecho };
    }
    const ord = l.sort((a, b) => b.n - a.n);
    return { valor: ord[0].valor, paginas: ord.flatMap((x) => x.paginas), origem: ord[0].origem, confianca: 0.4, conferir: true, motivo: `${rotulo}: valores diferentes no documento (${ord.map((x) => x.trecho.slice(0, 40)).join(' | ')})` };
    void motivoVazio;
  }
  const quantidadeTorres = unico(torres, 'torres', '');
  const quantidadeUnidades = unico(unidadesTotal, 'unidades', '');
  const pavRaw = unico(pavs, 'pavimentos', '');
  const pavimentos: Campo<{ texto: string; quantidade: number | null }> = pavRaw.valor
    ? { ...pavRaw, valor: { texto: pavs.lista().map((x) => x.valor.texto).join('; '), quantidade: pavs.tamanho === 1 ? pavRaw.valor.quantidade : null } }
    : vazio();
  const previsaoEntrega = unico(entregas, 'previsão de entrega', '');
  const linksL = links.lista();
  const especificos = linksL.filter((l) => !/^https:\/\/(www\.)?mouradubeux\.com\.br\/?$/.test(l.valor));
  const linkEscolhido = especificos.sort((a, b) => b.n - a.n)[0] ?? linksL[0];
  const linkOficial: Campo<string> = linkEscolhido
    ? { valor: linkEscolhido.valor, paginas: linkEscolhido.paginas, origem: linkEscolhido.origem, confianca: especificos.length ? 0.75 : 0.5, conferir: !especificos.length || linkEscolhido.origem === 'ocr', motivo: !especificos.length ? 'link genérico da incorporadora (não específico do empreendimento)' : linkEscolhido.origem === 'ocr' ? 'lido por OCR' : undefined, trecho: linkEscolhido.trecho }
    : vazio();

  // unidades: se não há total explícito mas todas as tipologias têm unidades, registra a soma como info (não como total confirmado)
  if (!quantidadeUnidades.valor && tipologias.length && tipologias.every((t) => t.unidades)) {
    const soma = tipologias.reduce((s, t) => s + (t.unidades ?? 0), 0);
    extras.push({ categoria: 'OUTRO', chave: 'unidades_soma_tipologias', valor: `${soma} unidades (soma das tipologias)`, valorNumerico: soma, unidade: 'unid', paginas: [...new Set(tipologias.flatMap((t) => t.paginas))], origem: 'texto', confianca: 0.6, conferir: true, motivo: 'total calculado pela soma das tipologias — confirmar' });
  }
  const rqs = resumoQuartos.lista().sort((a, b) => b.n - a.n);
  if (rqs.length) {
    const r = rqs[0];
    extras.push({ categoria: 'TIPOLOGIA', chave: 'resumo_quartos', valor: r.valor.replace(/\s+/g, ' ').trim(), paginas: r.paginas, origem: r.origem, confianca: r.origem === 'texto' ? 0.85 : 0.65, conferir: r.origem === 'ocr', motivo: r.origem === 'ocr' ? 'lido por OCR' : undefined, trecho: r.trecho });
  }
  const js = jardins.lista().sort((a, b) => a.valor - b.valor);
  if (js.length) {
    const origem = js.some((j) => j.origem === 'texto') ? 'texto' : 'ocr';
    extras.push({ categoria: 'DIFERENCIAL', chave: 'area_garden', valor: `Garden privativo: ${js.map((j) => formatarArea(j.valor)).join(', ')}`, paginas: [...new Set(js.flatMap((j) => j.paginas))].sort((a, b) => a - b), origem, confianca: origem === 'texto' ? 0.8 : 0.6, conferir: true, motivo: 'área de jardim — confirmar a quais unidades pertence', trecho: js[0].trecho });
  }

  // ------------------------------------------------------------- pendências
  const campos: [string, Campo<unknown>][] = [
    ['nomeComercial', nomeComercial], ['descricao', descricao], ['endereco', endereco], ['bairro', bairro], ['cidade', cidade], ['estado', estado],
    ['linkOficial', linkOficial], ['previsaoEntrega', previsaoEntrega], ['quantidadeTorres', quantidadeTorres], ['quantidadeUnidades', quantidadeUnidades], ['pavimentos', pavimentos],
  ];
  for (const [campo, c] of campos) {
    if (c.valor === null) pendencias.push({ campo, motivo: c.motivo ?? 'não encontrado no documento' });
    else if (c.conferir) pendencias.push({ campo, motivo: c.motivo ?? 'conferir', paginas: c.paginas });
  }
  if (!tipologias.length) pendencias.push({ campo: 'tipologias', motivo: metragensSemAssociacao.length ? `nenhuma tipologia associada com segurança; ${metragensSemAssociacao.length} metragem(ns) sem associação` : 'nenhuma tipologia/metragem identificada' });
  for (const t of tipologias.filter((x) => x.conferir)) pendencias.push({ campo: `tipologia ${t.rotulo}`, motivo: t.motivo ?? 'conferir', paginas: t.paginas });
  if (metragensSemAssociacao.length) pendencias.push({ campo: 'metragens', motivo: `metragens sem associação segura: ${metragensSemAssociacao.map((m) => formatarArea(m.areaM2)).join(', ')}`, paginas: [...new Set(metragensSemAssociacao.flatMap((m) => m.paginas))].sort((a, b) => a - b) });
  const todosItens = [...itens, ...extras];
  const itensConferir = todosItens.filter((i) => i.conferir);
  if (itensConferir.length) pendencias.push({ campo: 'itens', motivo: `${itensConferir.length} item(ns) para conferir: ${itensConferir.slice(0, 8).map((i) => i.valor).join(', ')}${itensConferir.length > 8 ? '…' : ''}` });
  const paginasSemConteudo = paginas.filter((p) => p.texto.replace(/\s/g, '').length < 40 && p.ocr.length === 0).map((p) => p.pagina);
  if (paginas.length && paginasSemConteudo.length / paginas.length > 0.5) pendencias.push({ campo: 'documento', motivo: `${paginasSemConteudo.length} de ${paginas.length} páginas sem texto legível (só imagens/plantas) — conferência visual recomendada`, paginas: paginasSemConteudo });

  // ------------------------------------------------------------- resumo comercial (somente dados do documento)
  const resumo = gerarResumo(nomeComercial, tipologias, todosItens, cidade, estado, bairro, quantidadeTorres, previsaoEntrega);

  return {
    versaoExtrator: VERSAO_EXTRATOR,
    geradoEm: new Date().toISOString(),
    arquivo: {
      nome: book.arquivo,
      sha256: book.sha256,
      tamanhoBytes: book.tamanhoBytes,
      paginas: paginas.length,
      paginasComTexto: paginas.filter((p) => p.texto.replace(/\s/g, '').length >= 40).length,
      paginasSomenteOcr: paginas.filter((p) => p.texto.replace(/\s/g, '').length < 40 && p.ocr.length > 0).length,
      paginasSemConteudo,
      avisos: book.avisos,
      problemas: bruto.problemas,
      dirImagens: bruto.dirImagens,
    },
    empreendimento: {
      slug: book.slug,
      nome,
      nomeComercial,
      variacoesNome: book.variacoesNome,
      descricao,
      endereco,
      bairro,
      cidade,
      estado,
      linkOficial,
      previsaoEntrega,
      quantidadeTorres,
      quantidadeUnidades,
      pavimentos,
    },
    tipologias,
    metragensSemAssociacao,
    itens: todosItens.sort((a, b) => a.categoria.localeCompare(b.categoria) || a.chave.localeCompare(b.chave)),
    resumoComercial: resumo,
    pendencias,
  };
}

// ----------------------------------------------------------------------------- resumo

export const PRIORIDADE_DESTAQUES = [
  'beira_mar', 'vista_mar', 'vista_definitiva', 'piscina_borda_infinita', 'piscina_raia', 'rooftop', 'beach_club', 'areas_comuns_equipadas',
  'unidades_garden', 'coworking', 'academia', 'espaco_gourmet', 'salao_festas', 'quadra_beach_tennis', 'brinquedoteca', 'playground', 'pet_place',
  'mini_market', 'lavanderia', 'piscina', 'fechadura_eletronica', 'recarga_veiculo_eletrico', 'energia_solar', 'personalizacao',
];

function juntar(lista: string[]): string {
  if (lista.length <= 1) return lista.join('');
  return `${lista.slice(0, -1).join(', ')} e ${lista[lista.length - 1]}`;
}

function gerarResumo(
  nome: Campo<string>,
  tipologias: TipologiaExtraida[],
  itens: ItemExtraido[],
  cidade: Campo<string>,
  estado: Campo<string>,
  bairro: Campo<string>,
  torres: Campo<number>,
  entrega: Campo<{ texto: string; data: string | null }>,
): { texto: string | null; curto: string | null; baseadoEm: string[] } {
  const base: string[] = [];
  // Só tipologias sem pendência de conferência entram no resumo.
  const confiaveis = tipologias.filter((t) => !t.conferir && t.confianca >= 0.7);
  let tipoFrase = '';
  if (confiaveis.length) {
    const studios = confiaveis.some((t) => t.tipo === 'Studio');
    const quartos = [...new Set(confiaveis.map((t) => t.quartos).filter((q): q is number => q !== null && q > 0))].sort((a, b) => a - b);
    // Faixa de metragem só com tipologias sem pendência de conferência
    const areas = confiaveis.filter((t) => !t.conferir).map((t) => t.areaPrivativaM2).filter((a): a is number => a !== null);
    const casas = confiaveis.every((t) => t.tipo === 'Casa');
    const partes: string[] = [];
    if (studios) partes.push('studios');
    if (quartos.length) partes.push(`${casas ? 'casas' : 'apartamentos'} de ${juntar(quartos.map(String))} ${quartos.length === 1 && quartos[0] === 1 ? 'quarto' : 'quartos'}`);
    if (!partes.length) partes.push(casas ? 'casas' : 'unidades');
    tipoFrase = juntar(partes);
    if (areas.length) {
      const min = Math.min(...areas);
      const max = Math.max(...areas);
      tipoFrase += min === max ? ` de ${formatarArea(min)}` : `, de ${formatarArea(min)} a ${formatarArea(max)}`;
    }
    base.push('tipologias');
  } else {
    const rq = itens.find((i) => i.chave === 'resumo_quartos' && !i.conferir);
    if (rq) {
      tipoFrase = rq.valor.toLowerCase();
      base.push('resumo_quartos');
    }
  }
  let local = '';
  if (cidade.valor && !cidade.conferir) {
    local = bairro.valor && !bairro.conferir ? `no bairro ${bairro.valor}, em ${cidade.valor}/${estado.valor}` : `em ${cidade.valor}/${estado.valor}`;
    base.push('cidade');
    if (local.includes('bairro')) base.push('bairro');
  }
  const destaques = PRIORIDADE_DESTAQUES.map((k) => itens.find((i) => i.chave === k && !i.conferir))
    .filter((i): i is ItemExtraido => !!i)
    // "piscina" genérica só entra se não houver piscina mais específica
    .filter((i, _, arr) => i.chave !== 'piscina' || !arr.some((o) => o.chave.startsWith('piscina_')))
    .slice(0, 5)
    .map((i) => i.valor.toLowerCase());
  if (destaques.length) base.push('itens');

  if (!tipoFrase && !destaques.length) return { texto: null, curto: null, baseadoEm: [] };
  const n = nome.valor ?? '';
  const frases = [`${n}: ${[tipoFrase, local].filter(Boolean).join(' ') || 'empreendimento Moura Dubeux'}.`];
  if (destaques.length) frases.push(`Destaques: ${juntar(destaques)}.`);
  if (torres.valor && !torres.conferir) {
    frases.push(`${torres.valor} ${torres.valor === 1 ? 'torre' : 'torres'}.`);
    base.push('quantidadeTorres');
  }
  if (entrega.valor && !entrega.conferir) {
    frases.push(`Previsão de entrega: ${entrega.valor.texto.replace(/^.*?(entrega|conclus\w+)\s*(prevista)?\s*(para|em|:|-)?\s*/i, '')}.`);
    base.push('previsaoEntrega');
  }
  const texto = frases.join(' ').replace(/\s+/g, ' ').trim();
  // Versão curta (parâmetro de template do WhatsApp: uma linha, sem quebras, ≤ 200 caracteres)
  const curtoPartes = [tipoFrase, destaques.length ? `com ${juntar(destaques.slice(0, 3))}` : ''].filter(Boolean);
  let curto = curtoPartes.join(' ');
  if (curto.length > 200) curto = curto.slice(0, 197).replace(/[,\s]+\S*$/, '') + '…';
  return { texto, curto: curto || null, baseadoEm: base };
}
