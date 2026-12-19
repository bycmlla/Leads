/**
 * Mensagens personalizadas a partir de MODELOS do corretor (modelos_whatsapp) e dos dados APROVADOS
 * do banco. Nunca usa informações pendentes de revisão: se o modelo escolhido precisar de um dado que
 * não está aprovado, cai para o modelo genérico (que só usa nome do cliente/corretor/saudação).
 *
 * Variáveis: {saudacao} {primeiro_nome} {nome_cliente} {nome_corretor} {empreendimento}
 *            {localizacao} {metragem} {quartos} {diferenciais}
 *            {informacoes} — frase pronta com TUDO o que o book aprovado informa. Adapta-se ao que existe,
 *            por isso é a usada no modelo padrão (nem todo book traz metragem, quartos ou bairro).
 */
import type { ModeloWhatsapp } from '../generated/prisma/client';
import { PRIORIDADE_DESTAQUES } from '../books/interpretador';
import type { Db } from '../db/repositorio';
import { primeiroNome } from '../whatsapp/mensagem-inicial';
import { saudacao } from './tempo';

export const VARIAVEIS = ['saudacao', 'primeiro_nome', 'nome_cliente', 'nome_corretor', 'empreendimento', 'localizacao', 'metragem', 'quartos', 'diferenciais', 'informacoes'] as const;
export const VARIAVEIS_EMPREENDIMENTO = ['empreendimento', 'localizacao', 'metragem', 'quartos', 'diferenciais', 'informacoes'] as const;

// A Meta não aceita template que comece ou termine com variável: por isso "Olá," fixo no início.
// O final é o texto definido para o primeiro contato: o robô apresenta e a corretora continua o atendimento.
const FINAL =
  'Vou encaminhar suas informações para {nome_corretor}, para que ela possa apresentar as melhores opções e dar continuidade ao seu atendimento.\n\nQual horário seria melhor para conversar?';
export const CORPO_PADRAO = `Olá, {primeiro_nome}! Tudo bem? Aqui é do atendimento de {nome_corretor}, especialista Moura Dubeux. Recebemos seu interesse no {empreendimento}.\n\n{informacoes}\n\n${FINAL}`;
export const CORPO_GENERICO = `Olá, {primeiro_nome}! Tudo bem? Aqui é do atendimento de {nome_corretor}, especialista Moura Dubeux. Recebemos seu interesse em nossos empreendimentos.\n\n${FINAL}`;
/** Textos padrão de versões anteriores → atual. Só troca modelos em rascunho que ninguém editou. */
const CORPOS_ANTERIORES: [anterior: string, atual: string][] = [
  ['Olá, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. Recebi seu interesse no {empreendimento}.\n\n{informacoes}\n\nPosso te enviar plantas, valores e condições?', CORPO_PADRAO],
  ['Olá, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. Recebi seu interesse em nossos empreendimentos. Posso te ajudar a encontrar o imóvel ideal?', CORPO_GENERICO],
];

export async function atualizarModelosPadrao(db: Db) {
  for (const [anterior, corpo] of CORPOS_ANTERIORES) await db.modeloWhatsapp.updateMany({ where: { corpo: anterior, statusAprovacao: 'RASCUNHO' }, data: { corpo } });
}

const juntar = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const area = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 }) + ' m²';

/**
 * Bairro/cidade deduzidos do PDF vêm com `fontes.<campo>.conferir` (ex.: "Torre" do prédio lido como bairro).
 * Só entram na mensagem se a extração foi segura ou se uma pessoa conferiu/editou o campo no painel.
 */
export function campoConferido(e: { camposManuais: string[]; fontes: unknown }, campo: string): boolean {
  if (e.camposManuais.includes(campo)) return true;
  const f = (e.fontes as Record<string, { conferir?: boolean } | undefined> | null)?.[campo];
  return f?.conferir !== true;
}

/** Descarta leituras que não fazem sentido (área de jardim lida como apartamento, 13 suítes, 1 quarto com 101 m²). */
export function plantaPlausivel(t: { tipo: string | null; quartos: number | null; suites: number | null; areaPrivativaM2: unknown }): boolean {
  if (t.tipo === 'Garden' && !t.quartos && !t.suites) return false;
  if ((t.quartos ?? 0) > 6 || (t.suites ?? 0) > 6) return false;
  const a = t.areaPrivativaM2 === null ? null : Number(t.areaPrivativaM2);
  const q = t.quartos ?? t.suites;
  if (a === null || !q) return true;
  return q === 1 ? a <= 90 : a >= q * 16;
}

export type ValoresEmpreendimento = Record<(typeof VARIAVEIS_EMPREENDIMENTO)[number], string | null>;

/** Valores do empreendimento SOMENTE se o cadastro estiver APROVADO e ativo; itens pendentes/“conferir” ficam fora. */
export async function valoresEmpreendimento(db: Db, empreendimentoId: string | null | undefined): Promise<ValoresEmpreendimento | null> {
  if (!empreendimentoId) return null;
  const e = await db.empreendimento.findUnique({
    where: { id: empreendimentoId },
    include: {
      tipologias: { where: { statusRevisao: 'APROVADO', conferir: false } },
      infosComerciais: { where: { statusRevisao: 'APROVADO', conferir: false } },
    },
  });
  if (!e || e.statusRevisao !== 'APROVADO' || !e.ativo) return null;
  const plantasOk = e.tipologias.filter(plantaPlausivel);
  const quartos = [...new Set(plantasOk.map((t) => t.quartos).filter((q): q is number => q !== null && q > 0))].sort((a, b) => a - b);
  const studios = plantasOk.some((t) => t.tipo === 'Studio');
  const areas = plantasOk.map((t) => (t.areaPrivativaM2 === null ? null : Number(t.areaPrivativaM2))).filter((a): a is number => a !== null && a > 0);
  const partesQuartos = [...(studios ? ['studios'] : []), ...(quartos.length ? [`${juntar(quartos.map(String))} ${quartos.length === 1 && quartos[0] === 1 ? 'quarto' : 'quartos'}`] : [])];
  const suites = [...new Set(plantasOk.map((t) => t.suites).filter((q): q is number => q !== null && q > 0))].sort((a, b) => a - b);
  // Alguns books só trazem a frase "2 e 3 quartos", sem tabela de plantas.
  const resumoQuartos = e.infosComerciais.find((i) => i.chave === 'resumo_quartos')?.valorTexto.trim().toLowerCase() || null;
  const destaques = PRIORIDADE_DESTAQUES.map((k) => e.infosComerciais.find((i) => i.chave === k))
    .filter((i): i is NonNullable<typeof i> => !!i)
    .filter((i, _, arr) => i.chave !== 'piscina' || !arr.some((o) => o.chave.startsWith('piscina_')))
    .map((i) => i.valorTexto.toLowerCase().replace(/^(.+?) \/ (.+)$/, '$1 ($2)'));
  const min = areas.length ? Math.min(...areas) : null;
  const max = areas.length ? Math.max(...areas) : null;
  const cidade = campoConferido(e, 'cidade') ? e.cidade : null;
  const bairro = cidade && campoConferido(e, 'bairro') ? e.bairro : null;
  const localizacao = bairro && bairro !== cidade ? `${bairro}, ${cidade}` : cidade;
  const metragem = min === null ? null : min === max ? `de ${area(min)}` : `de ${area(min)} a ${area(max!)}`;

  // {informacoes}: usa só o que existe e está aprovado; nunca inventa nem deixa lacuna.
  const apartamento = plantasOk.some((t) => t.tipo === 'Apartamento') ? 'apartamentos' : 'unidades';
  const suitesMaiores = suites.filter((n) => quartos.length && n > Math.max(...quartos));
  const plantas = quartos.length
    ? `${studios ? 'studios e ' : ''}apartamentos de ${juntar(quartos.map(String))} ${quartos.length === 1 && quartos[0] === 1 ? 'quarto' : 'quartos'}${suitesMaiores.length ? `, com opções de ${juntar(suitesMaiores.map(String))} suítes` : ''}`
    : resumoQuartos
      ? /^\d/.test(resumoQuartos) ? `apartamentos de ${resumoQuartos}` : resumoQuartos
      : studios
        ? 'studios'
        : suites.length
          ? `${apartamento} com ${juntar(suites.map(String))} ${suites.length === 1 && suites[0] === 1 ? 'suíte' : 'suítes'}`
          : null;
  const oferta = plantas ? [plantas, metragem].filter(Boolean).join(', ') : metragem ? `${apartamento} ${metragem}` : null;
  const frases = [
    oferta ? `${maiuscula(oferta)}${localizacao ? `, em ${localizacao}` : ''}.` : localizacao ? `Fica em ${localizacao}.` : null,
    destaques.length ? `Destaques: ${juntar(destaques.slice(0, 5))}.` : null,
  ].filter(Boolean);
  // Link só se uma pessoa conferiu/cadastrou (os lidos dos books costumam ser páginas institucionais genéricas).
  const link = e.camposManuais.includes('linkOficial') && /^https?:\/\/\S+$/i.test(e.linkOficial ?? '') ? ` Saiba mais: ${e.linkOficial}` : '';
  // Texto escrito por uma pessoa no painel ("Resumo curto") tem prioridade sobre o automático.
  const manual = e.camposManuais.includes('resumoCurto') ? e.resumoCurto?.replace(/\s+/g, ' ').trim() : '';

  return {
    empreendimento: (e.nomeComercial ?? e.nome).trim(),
    localizacao,
    metragem,
    quartos: partesQuartos.length ? juntar(partesQuartos) : resumoQuartos,
    diferenciais: destaques.length ? juntar(destaques.slice(0, 3)) : null,
    informacoes: manual ? maiuscula(/[.!?]$/.test(manual) ? manual : `${manual}.`) + link : oferta || destaques.length ? frases.join(' ') + link : null,
  };
}

/** Substitui {variavel}; variáveis sem valor ficam marcadas e listadas em `faltando`. */
export function preencher(corpo: string, valores: Record<string, string | null | undefined>): { texto: string; faltando: string[] } {
  const faltando = new Set<string>();
  const texto = corpo.replace(/\{([a-z_]+)\}/g, (orig, chave: string) => {
    if (!(VARIAVEIS as readonly string[]).includes(chave)) return orig;
    const v = valores[chave];
    if (v === null || v === undefined || v === '') {
      faltando.add(chave);
      return `[${chave}]`;
    }
    return v;
  });
  return { texto, faltando: [...faltando] };
}

export async function valoresBase(db: Db, o: { corretorId: string; nomeCliente: string | null; em?: Date }) {
  const c = await db.corretor.findUniqueOrThrow({ where: { id: o.corretorId }, select: { nome: true, fusoHorario: true } });
  return {
    saudacao: saudacao(o.em ?? new Date(), c.fusoHorario),
    primeiro_nome: primeiroNome(o.nomeCliente),
    nome_cliente: o.nomeCliente?.trim() || null,
    nome_corretor: c.nome.split(/\s+/)[0] ?? c.nome,
  };
}

/** Modelos ativos do corretor na ordem de preferência para um empreendimento. */
async function modelosCandidatos(db: Db, corretorId: string, empreendimentoId: string | null): Promise<ModeloWhatsapp[]> {
  const ms = await db.modeloWhatsapp.findMany({ where: { corretorId, ativo: true }, orderBy: { atualizadoEm: 'desc' } });
  const especifico = empreendimentoId ? ms.filter((m) => m.escopo === 'EMPREENDIMENTO' && m.empreendimentoId === empreendimentoId) : [];
  return [...especifico, ...ms.filter((m) => m.escopo === 'PADRAO'), ...ms.filter((m) => m.escopo === 'GENERICA')];
}

export interface MensagemGerada {
  texto: string;
  modelo: ModeloWhatsapp;
  usouEmpreendimento: boolean;
  motivo: string;
}

/**
 * Escolhe o primeiro modelo que pode ser preenchido por completo com dados aprovados.
 * Retorna null se nenhum modelo couber (ex.: corretor sem modelo genérico).
 */
export async function gerarMensagem(db: Db, o: { corretorId: string; nomeCliente: string | null; empreendimentoId: string | null; em?: Date }): Promise<MensagemGerada | null> {
  const base = await valoresBase(db, o);
  const emp = await valoresEmpreendimento(db, o.empreendimentoId);
  const valores = { ...base, ...(emp ?? {}) };
  for (const m of await modelosCandidatos(db, o.corretorId, o.empreendimentoId)) {
    const { texto, faltando } = preencher(m.corpo, valores);
    if (faltando.length === 0) {
      const usa = VARIAVEIS_EMPREENDIMENTO.some((v) => m.corpo.includes(`{${v}}`));
      return {
        texto,
        modelo: m,
        usouEmpreendimento: usa,
        motivo: usa ? 'modelo com informações aprovadas do empreendimento' : o.empreendimentoId ? 'empreendimento sem informações aprovadas suficientes — modelo genérico' : 'empreendimento não identificado — modelo genérico',
      };
    }
  }
  return null;
}

/** Modelos iniciais de um corretor novo (rascunhos: prévia e cópia manual até aprovação na Meta). */
export async function criarModelosPadrao(db: Db, corretorId: string) {
  const existentes = await db.modeloWhatsapp.count({ where: { corretorId } });
  if (existentes) return;
  await db.modeloWhatsapp.createMany({
    data: [
      { corretorId, nome: 'Boas-vindas com empreendimento', corpo: CORPO_PADRAO, escopo: 'PADRAO', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', variaveis: ['primeiro_nome', 'nome_corretor', 'empreendimento', 'informacoes'] },
      { corretorId, nome: 'Boas-vindas genérica', corpo: CORPO_GENERICO, escopo: 'GENERICA', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', variaveis: ['primeiro_nome', 'nome_corretor'] },
    ],
    skipDuplicates: true,
  });
}
