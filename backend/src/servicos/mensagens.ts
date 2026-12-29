/**
 * Mensagens personalizadas a partir de MODELOS do corretor (modelos_whatsapp) e dos dados APROVADOS
 * do banco. Nunca usa informações pendentes de revisão: se o modelo escolhido precisar de um dado que
 * não está aprovado, cai para o modelo genérico (que só usa nome do cliente/corretor/saudação).
 *
 * Variáveis: {saudacao} {primeiro_nome} {nome_cliente} {nome_corretor} {empreendimento}
 *            {localizacao} {metragem} {quartos} {diferenciais}
 *            {informacoes} — frase pronta com TUDO o que o book aprovado informa. Adapta-se ao que existe,
 *            por isso é a usada no modelo padrão (nem todo book traz metragem, quartos ou bairro).
 *            Se uma pessoa escreveu a "Descrição para WhatsApp" do empreendimento, ela tem prioridade.
 *            {link_empreendimento} — página oficial do empreendimento no site (cadastrada/importada).
 *            {descricao_whatsapp} — a descrição escrita por uma pessoa, sem complementos automáticos.
 *
 * Duas etapas: o modelo tem a primeira mensagem (apresentação e informações, com as imagens) e, se houver, a segunda (o
 * link), enviada logo depois. Na API da Meta e no envio assistido as duas vão juntas, em uma mensagem só.
 *
 * Materiais: modelos "com imagens" só são usados quando o empreendimento tem imagens marcadas para envio; sem imagens, o
 * próximo modelo da ordem (reserva) é usado. Sem link cadastrado vai só a primeira mensagem. A pendência fica registrada.
 * Ordem de escolha: modelo do empreendimento → padrão → reserva (com empreendimento) → genérica.
 */
import type { ModeloWhatsapp } from '../generated/prisma/client';
import { PRIORIDADE_DESTAQUES } from '../books/interpretador';
import type { Db } from '../db/repositorio';
import { primeiroNome, SEM_NOME } from '../whatsapp/mensagem-inicial';
import { saudacao } from './tempo';

export const VARIAVEIS = ['saudacao', 'primeiro_nome', 'nome_cliente', 'nome_corretor', 'empreendimento', 'localizacao', 'metragem', 'quartos', 'diferenciais', 'informacoes', 'link_empreendimento', 'descricao_whatsapp'] as const;
export const VARIAVEIS_EMPREENDIMENTO = ['empreendimento', 'localizacao', 'metragem', 'quartos', 'diferenciais', 'informacoes', 'link_empreendimento', 'descricao_whatsapp'] as const;
/** Ordem em que os modelos são tentados. RESERVA = com empreendimento, mas sem depender de link/imagens. */
export const ESCOPOS = ['PADRAO', 'RESERVA', 'GENERICA', 'EMPREENDIMENTO'] as const;
export type EscopoModelo = (typeof ESCOPOS)[number];

// A Meta não aceita template que comece ou termine com variável: por isso "Olá," fixo no início.
// Texto definido pela corretora para o primeiro contato, em duas mensagens: ela se apresenta e depois manda o link.
const APRESENTACAO = 'Olá, {primeiro_nome}! {saudacao}, tudo bem? 😊\n\nSou {nome_corretor}, do comercial da Construtora Moura Dubeux.';
/** Primeira mensagem. As imagens do empreendimento vão junto (modelo "com imagens"). */
export const CORPO_PADRAO = `${APRESENTACAO}\n\nRecebi seu cadastro de interesse no {empreendimento} e estou entrando em contato para te passar mais informações sobre o empreendimento.\n\n🏢 {informacoes}`;
/** Segunda mensagem, logo depois da primeira. */
export const SEGUNDA_PADRAO = 'Confira mais detalhes do empreendimento 👇\n\n{link_empreendimento}';
export const CORPO_GENERICO = `${APRESENTACAO}\n\nRecebi seu cadastro de interesse nos empreendimentos da Moura Dubeux e estou entrando em contato para te passar mais informações.`;

// Textos padrão de versões anteriores, só para reconhecer e trocar quem ainda usa.
const INICIO_UNICA = 'Olá, {primeiro_nome}! Tudo bem? 😊';
const FINAL_UNICA = 'A {nome_corretor}, especialista em vendas da Moura Dubeux, entrará em contato com você por aqui para apresentar as melhores opções.';
const SOLICITACAO_UNICA = 'Recebemos sua solicitação de informações sobre o {empreendimento}, da Moura Dubeux.\n\n🏢 {informacoes}';
const FINAL_ANTERIOR =
  'Vou encaminhar suas informações para {nome_corretor}, para que ela possa apresentar as melhores opções e dar continuidade ao seu atendimento.\n\nQual horário seria melhor para conversar?';
const ASSISTENTE = 'Olá, {primeiro_nome}! Tudo bem?\n\nAqui é a assistente virtual da {nome_corretor}, especialista de vendas da Moura Dubeux.\n\nRecebemos sua solicitação de informações sobre';
const PADRAO_ANTERIOR = `Olá, {primeiro_nome}! Tudo bem? Aqui é do atendimento de {nome_corretor}, especialista Moura Dubeux. Recebemos seu interesse no {empreendimento}.\n\n{informacoes}\n\n${FINAL_ANTERIOR}`;
const GENERICO_ANTERIOR = `Olá, {primeiro_nome}! Tudo bem? Aqui é do atendimento de {nome_corretor}, especialista Moura Dubeux. Recebemos seu interesse em nossos empreendimentos.\n\n${FINAL_ANTERIOR}`;
/** Textos padrão de versões anteriores → as duas mensagens de agora. Só troca modelos em rascunho que ninguém editou. Os anteriores às imagens passam a levá-las. */
export const CORPOS_ANTERIORES: [anterior: string, atual: string, segunda: string | null, ganhaImagens?: true][] = [
  ['Olá, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. Recebi seu interesse no {empreendimento}.\n\n{informacoes}\n\nPosso te enviar plantas, valores e condições?', CORPO_PADRAO, SEGUNDA_PADRAO, true],
  ['Olá, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. Recebi seu interesse em nossos empreendimentos. Posso te ajudar a encontrar o imóvel ideal?', CORPO_GENERICO, null],
  [PADRAO_ANTERIOR, CORPO_PADRAO, SEGUNDA_PADRAO, true],
  [GENERICO_ANTERIOR, CORPO_GENERICO, null],
  [`${ASSISTENTE} o {empreendimento}.\n\n{informacoes}\n\nSelecionei algumas imagens para você conhecer melhor o empreendimento.\n\nVocê também pode conferir todos os detalhes pelo link abaixo.\n\n{link_empreendimento}\n\n${FINAL_ANTERIOR}`, CORPO_PADRAO, SEGUNDA_PADRAO],
  [`${ASSISTENTE} o {empreendimento}.\n\n{informacoes}\n\nVocê pode conferir todos os detalhes pelo link abaixo.\n\n{link_empreendimento}\n\n${FINAL_ANTERIOR}`, CORPO_PADRAO, SEGUNDA_PADRAO],
  [`${ASSISTENTE} o {empreendimento}.\n\n{informacoes}\n\n${FINAL_ANTERIOR}`, CORPO_PADRAO, null],
  [`${ASSISTENTE} nossos empreendimentos.\n\n${FINAL_ANTERIOR}`, CORPO_GENERICO, null],
  [`${INICIO_UNICA}\n\n${SOLICITACAO_UNICA}\n\nConfira mais detalhes do empreendimento 👇\n{link_empreendimento}\n\n${FINAL_UNICA}`, CORPO_PADRAO, SEGUNDA_PADRAO],
  [`${INICIO_UNICA}\n\n${SOLICITACAO_UNICA}\n\n${FINAL_UNICA}`, CORPO_PADRAO, null],
  [`${INICIO_UNICA}\n\nRecebemos sua solicitação de informações sobre os empreendimentos da Moura Dubeux.\n\n${FINAL_UNICA}`, CORPO_GENERICO, null],
];
export const NOME_RESERVA = 'Boas-vindas sem imagens e link';
export const NOME_COM_LINK = 'Boas-vindas com link (sem imagens)';

/** As duas etapas em um texto só: é o que vai para a API da Meta, para o envio assistido e para copiar. */
export const textoCompleto = (primeira: string, segunda: string | null | undefined) => (segunda ? `${primeira}\n\n${segunda}` : primeira);
const variaveisDe = (corpo: string, segunda: string | null = null) => [...new Set([...textoCompleto(corpo, segunda).matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]))];

/**
 * Atualiza os textos padrão de rascunhos que ninguém editou e garante o modelo de reserva (com empreendimento,
 * sem link/imagens) para quem já tem modelos: sem ele, faltar material faria cair direto na mensagem genérica.
 */
export async function atualizarModelosPadrao(db: Db) {
  for (const [anterior, corpo, segundaMensagem, ganhaImagens] of CORPOS_ANTERIORES)
    await db.modeloWhatsapp.updateMany({ where: { corpo: anterior, segundaMensagem: null, statusAprovacao: 'RASCUNHO', corpoEmEdicao: null }, data: { corpo, segundaMensagem, variaveis: variaveisDe(corpo, segundaMensagem), ...(ganhaImagens ? { comImagens: true } : {}) } });
  const corretores = await db.modeloWhatsapp.findMany({ where: { excluidoEm: null }, distinct: ['corretorId'], select: { corretorId: true } });
  for (const { corretorId } of corretores) {
    const tem = await db.modeloWhatsapp.count({ where: { corretorId, OR: [{ escopo: 'RESERVA' }, { nome: NOME_RESERVA }] } });
    if (!tem) await db.modeloWhatsapp.createMany({ data: [{ corretorId, nome: NOME_RESERVA, corpo: CORPO_PADRAO, escopo: 'RESERVA', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', variaveis: variaveisDe(CORPO_PADRAO) }], skipDuplicates: true });
    // Etapa entre a padrão (com imagens) e a reserva: enquanto não há imagens, o link já vai.
    const temComLink = await db.modeloWhatsapp.count({ where: { corretorId, nome: NOME_COM_LINK } });
    if (!temComLink) await db.modeloWhatsapp.createMany({ data: [{ corretorId, nome: NOME_COM_LINK, corpo: CORPO_PADRAO, segundaMensagem: SEGUNDA_PADRAO, escopo: 'RESERVA', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', variaveis: variaveisDe(CORPO_PADRAO, SEGUNDA_PADRAO) }], skipDuplicates: true });
  }
}

const juntar = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const numero = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: n % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });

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
  const itens = PRIORIDADE_DESTAQUES.map((k) => e.infosComerciais.find((i) => i.chave === k))
    .filter((i): i is NonNullable<typeof i> => !!i)
    .filter((i, _, arr) => i.chave !== 'piscina' || !arr.some((o) => o.chave.startsWith('piscina_')))
    .map((i) => ({ chave: i.chave, texto: i.valorTexto.toLowerCase().replace(/^(.+?) \/ (.+)$/, '$1 ($2)') }));
  const destaques = itens.map((i) => i.texto);
  const min = areas.length ? Math.min(...areas) : null;
  const max = areas.length ? Math.max(...areas) : null;
  const cidade = campoConferido(e, 'cidade') ? e.cidade : null;
  const bairro = cidade && campoConferido(e, 'bairro') ? e.bairro : null;
  const localizacao = bairro && bairro !== cidade ? `${bairro}, ${cidade}` : cidade;
  const metragem = min === null ? null : min === max ? `de ${numero(min)} m²` : `de ${numero(min)} a ${numero(max!)} m²`;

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
  // Uma frase só: "Studios e apartamentos de 2 quartos, de 25 a 67,79 m², com rooftop, academia, coworking e muito mais."
  const beiraMar = itens.find((i) => i.chave === 'beira_mar')?.texto;
  const outros = itens.filter((i) => i.chave !== 'beira_mar').map((i) => i.texto);
  const frase = [
    oferta,
    localizacao ? `em ${localizacao}` : null,
    beiraMar ? `à ${beiraMar}` : null,
    outros.length ? `com ${outros.length > 3 ? `${outros.slice(0, 3).join(', ')} e muito mais` : juntar(outros)}` : null,
  ].filter(Boolean).join(', ');
  // O link vai em {link_empreendimento}: só a página do site cadastrada/importada (os lidos dos books são genéricos).
  const link = linkValido(e.linkSite);
  // A Meta não aceita quebra de linha dentro de parâmetro: textos de pessoas viram uma linha só.
  const descricao = umaLinha(e.descricaoWhatsapp);
  // Texto escrito por uma pessoa tem prioridade sobre o automático: descrição para WhatsApp > "Resumo curto".
  const manual = descricao || (e.camposManuais.includes('resumoCurto') ? umaLinha(e.resumoCurto) : '');

  return {
    empreendimento: (e.nomeComercial ?? e.nome).trim(),
    localizacao,
    metragem,
    quartos: partesQuartos.length ? juntar(partesQuartos) : resumoQuartos,
    diferenciais: destaques.length ? juntar(destaques.slice(0, 3)) : null,
    informacoes: manual ? maiuscula(/[.!?]$/.test(manual) ? manual : `${manual}.`) : oferta || destaques.length ? `${maiuscula(frase)}.` : null,
    link_empreendimento: link,
    descricao_whatsapp: descricao || null,
  };
}

/** Texto em uma linha, sem espaços repetidos (exigência dos parâmetros de template da Meta). */
export const umaLinha = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
/** Só links http(s) inteiros, preservados exatamente como cadastrados (inclusive o "#empreendimento/…"). */
export const linkValido = (s: string | null | undefined) => (s && /^https?:\/\/[^\s]+$/i.test(s.trim()) ? s.trim() : null);

export interface ImagemEnvio {
  imagemId: string;
  url: string;
}

/** Imagens do empreendimento marcadas para o WhatsApp, na ordem de envio (a principal primeiro). */
export async function imagensParaEnvio(db: Db, empreendimentoId: string | null | undefined): Promise<ImagemEnvio[]> {
  if (!empreendimentoId) return [];
  const xs = await db.empreendimentoImagem.findMany({ where: { empreendimentoId, enviarWhatsapp: true }, orderBy: [{ principal: 'desc' }, { ordem: 'asc' }, { criadoEm: 'asc' }], select: { id: true, url: true } });
  return xs.filter((x) => /^https:\/\//i.test(x.url)).map((x) => ({ imagemId: x.id, url: x.url }));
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
    nome_corretor: c.nome.trim(),
  };
}

/** Modelos ativos do corretor na ordem de preferência para um empreendimento. */
async function modelosCandidatos(db: Db, corretorId: string, empreendimentoId: string | null): Promise<ModeloWhatsapp[]> {
  const ms = await db.modeloWhatsapp.findMany({ where: { corretorId, ativo: true, excluidoEm: null }, orderBy: { atualizadoEm: 'desc' } });
  const especifico = empreendimentoId ? ms.filter((m) => m.escopo === 'EMPREENDIMENTO' && m.empreendimentoId === empreendimentoId) : [];
  // Entre as reservas, primeiro a que leva mais material (imagens, depois link): cai para a mais simples só quando falta.
  const materiais = (m: ModeloWhatsapp) => (m.comImagens ? 2 : 0) + (textoCompleto(m.corpo, m.segundaMensagem).includes('{link_empreendimento}') ? 1 : 0);
  const reservas = ms.filter((m) => m.escopo === 'RESERVA').sort((a, b) => materiais(b) - materiais(a));
  return [...especifico, ...ms.filter((m) => m.escopo === 'PADRAO'), ...reservas, ...ms.filter((m) => m.escopo === 'GENERICA')];
}

export interface MensagemGerada {
  texto: string;
  /** Segunda mensagem, enviada logo depois. null = o modelo não tem, ou falta o link do empreendimento. */
  segunda: string | null;
  modelo: ModeloWhatsapp;
  usouEmpreendimento: boolean;
  motivo: string;
  /** Imagens que acompanham a mensagem (só em modelos "com imagens"). */
  midias: ImagemEnvio[];
  /** Materiais do empreendimento que faltaram para o modelo preferido (link, imagens…). */
  pendencias: string[];
}

const NOME_PENDENCIA: Record<string, string> = { link_empreendimento: 'link do site', imagens: 'imagens para o WhatsApp', descricao_whatsapp: 'descrição para WhatsApp' };

/** Cliente sem nome: "Olá, {primeiro_nome}! Bom dia…" vira "Olá! Bom dia…". */
const semNome = (corpo: string) => corpo.replace(/(\S),? +\{primeiro_nome\}/g, '$1');

/**
 * A mensagem pode esperar horas para sair (plantão, limite do dia, conexão): a saudação acompanha a hora do envio.
 * Só mexe no texto de modelo que usa {saudacao}.
 */
const comSaudacao = (texto: string, corpo: string | null | undefined, agora: string) => (corpo?.includes('{saudacao}') ? texto.replace(/Bom dia|Boa tarde|Boa noite/, agora) : texto);

/** As duas etapas de uma mensagem ainda não enviada, como sairiam agora. */
export async function textosDeAgora(db: Db, m: { corretorId: string; conteudo: string; segundaTexto: string | null; modelo: { corpo: string; segundaMensagem: string | null } | null }): Promise<{ texto: string; segunda: string | null }> {
  const { modelo } = m;
  if (!modelo || !textoCompleto(modelo.corpo, modelo.segundaMensagem).includes('{saudacao}')) return { texto: m.conteudo, segunda: m.segundaTexto };
  const c = await db.corretor.findUniqueOrThrow({ where: { id: m.corretorId }, select: { fusoHorario: true } });
  const agora = saudacao(new Date(), c.fusoHorario);
  return { texto: comSaudacao(m.conteudo, modelo.corpo, agora), segunda: m.segundaTexto && comSaudacao(m.segundaTexto, modelo.segundaMensagem, agora) };
}

/** O que uma mensagem gerada grava em mensagens_whatsapp. */
export const dadosDaMensagem = (g: MensagemGerada) => ({ modeloId: g.modelo.id, conteudo: g.texto, segundaTexto: g.segunda, segundaStatus: g.segunda ? ('PENDENTE' as const) : null, midias: g.midias.map((x) => ({ ...x })) });

/**
 * Escolhe o primeiro modelo cuja primeira mensagem pode ser preenchida por completo com dados aprovados. Se faltar algo
 * para a segunda (o link), vai só a primeira. Retorna null se nenhum modelo couber (ex.: corretor sem modelo genérico).
 */
export async function gerarMensagem(db: Db, o: { corretorId: string; nomeCliente: string | null; empreendimentoId: string | null; em?: Date }): Promise<MensagemGerada | null> {
  const base = await valoresBase(db, o);
  const emp = await valoresEmpreendimento(db, o.empreendimentoId);
  const valores = { ...base, ...(emp ?? {}) };
  const imagens = emp ? await imagensParaEnvio(db, o.empreendimentoId) : [];
  const pendencias = new Set<string>();
  for (const m of await modelosCandidatos(db, o.corretorId, o.empreendimentoId)) {
    // O template aprovado pela Meta é fixo: leva as duas etapas inteiras e o nome sempre preenchido.
    const fixo = m.statusAprovacao === 'APROVADO';
    const ajustar = (corpo: string) => (base.primeiro_nome === SEM_NOME && !fixo ? semNome(corpo) : corpo);
    const { texto, faltando } = preencher(ajustar(m.corpo), valores);
    const segunda = m.segundaMensagem ? preencher(ajustar(m.segundaMensagem), valores) : null;
    const semImagem = m.comImagens && !imagens.length;
    if (emp) for (const f of [...faltando, ...(segunda?.faltando ?? []), ...(semImagem ? ['imagens'] : [])]) if (NOME_PENDENCIA[f]) pendencias.add(NOME_PENDENCIA[f]);
    if (faltando.length === 0 && !semImagem && !(fixo && segunda?.faltando.length)) {
      const usa = VARIAVEIS_EMPREENDIMENTO.some((v) => textoCompleto(m.corpo, m.segundaMensagem).includes(`{${v}}`));
      return {
        texto,
        segunda: segunda && !segunda.faltando.length ? segunda.texto : null,
        modelo: m,
        usouEmpreendimento: usa,
        midias: m.comImagens ? imagens : [],
        pendencias: [...pendencias],
        motivo: usa
          ? pendencias.size ? `modelo sem os materiais que faltam (${[...pendencias].join(', ')})` : 'modelo com informações aprovadas do empreendimento'
          : o.empreendimentoId ? 'empreendimento sem informações aprovadas suficientes — modelo genérico' : 'empreendimento não identificado — modelo genérico',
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
      { corretorId, nome: 'Boas-vindas com empreendimento', corpo: CORPO_PADRAO, segundaMensagem: SEGUNDA_PADRAO, escopo: 'PADRAO', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', comImagens: true, variaveis: variaveisDe(CORPO_PADRAO, SEGUNDA_PADRAO) },
      { corretorId, nome: NOME_COM_LINK, corpo: CORPO_PADRAO, segundaMensagem: SEGUNDA_PADRAO, escopo: 'RESERVA', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', variaveis: variaveisDe(CORPO_PADRAO, SEGUNDA_PADRAO) },
      { corretorId, nome: NOME_RESERVA, corpo: CORPO_PADRAO, escopo: 'RESERVA', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', variaveis: variaveisDe(CORPO_PADRAO) },
      { corretorId, nome: 'Boas-vindas genérica', corpo: CORPO_GENERICO, escopo: 'GENERICA', categoria: 'MARKETING', statusAprovacao: 'RASCUNHO', variaveis: variaveisDe(CORPO_GENERICO) },
    ],
    skipDuplicates: true,
  });
}
