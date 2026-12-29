/**
 * API do MODO DEMONSTRAÇÃO — totalmente isolada:
 *  • dados fictícios guardados só neste navegador (localStorage);
 *  • nenhuma requisição ao backend, nenhum login real, nenhuma mensagem enviada;
 *  • abas diferentes (ex.: administrador e corretora) ficam sincronizadas por BroadcastChannel.
 */
import type { Api, EventoTempoReal } from '@/api/client';
import { ApiError } from '@/api/client';
import { dataLocal, horaLocal } from '@/lib/format';
import { diasEntre, somarDias } from '@/lib/periodos';
import { preencher } from '@/lib/variaveis';
import type {
  AceiteAutomatico, EntradaPlantao, ModoAceite, Plantao,
  Atividade, Automacao, ChaveAutomacao, CorretorResumo, Dashboard, EmpreendimentoDetalhe, Etapa, Horarios, Lead, LeadDetalhe,
  ImagemCloudinary, ModeloEntrada, ModeloMensagem, PainelAutomacoes, PreviaTeste, ProcessamentoBooks, SincronizacaoImagens, SituacaoAtendimento, SituacaoImagem, SituacaoWhatsapp, StatusOperacao, Usuario,
} from '@/types';
import {
  baseEmpreendimento, type DemoEstado, type DemoOperacao, type DemoWhatsapp, EMPREENDIMENTOS_DEMO, gerarEstadoDemo, ID_ADMIN, imagensExemplo, mensagemDemo,
  NOMES_SIMULACAO, ORIGENS, rotuloEtapa, saudacaoDe, valoresEmpreendimento,
} from './seed';
import { migrarEstadoDemo } from './migracao';

const CHAVE = 'dione-demo-estado';
const CHAVE_SESSAO = 'dione-demo-sessao';
const canal = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('dione-demo') : null;
const ouvintes = new Set<(e: EventoTempoReal) => void>();

let cache: DemoEstado | null = null;

function carregar(): DemoEstado {
  if (cache) return cache;
  try {
    const bruto = localStorage.getItem(CHAVE);
    if (bruto) {
      const e = migrarEstadoDemo(JSON.parse(bruto) as DemoEstado);
      if (e) {
        salvar(e);
        return e;
      }
    }
  } catch {
    /* estado corrompido → recria */
  }
  cache = gerarEstadoDemo();
  salvar(cache);
  return cache;
}

function salvar(e: DemoEstado) {
  cache = e;
  try {
    localStorage.setItem(CHAVE, JSON.stringify(e));
  } catch {
    /* armazenamento cheio: segue em memória */
  }
}

function emitir(ev: EventoTempoReal) {
  canal?.postMessage(ev);
  ouvintes.forEach((f) => f(ev));
}

canal?.addEventListener('message', (m: MessageEvent<EventoTempoReal>) => {
  cache = null; // outra aba alterou o estado
  ouvintes.forEach((f) => f(m.data));
});
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === CHAVE) cache = null;
  });
}

const espera = (ms = 120 + Math.random() * 220) => new Promise((r) => setTimeout(r, ms));
const agoraIso = () => new Date().toISOString();

function mutar<T>(fn: (e: DemoEstado) => T): T {
  cache = null;
  const e = carregar();
  const r = fn(e);
  salvar(e);
  return r;
}

function proximoId(e: DemoEstado, p: string) {
  e.sequencia += 1;
  return `${p}-${e.sequencia.toString(36)}`;
}

function sessaoAtual(): { usuario: Usuario } {
  const id = sessionStorage.getItem(CHAVE_SESSAO);
  const e = carregar();
  const u = e.usuarios.find((x) => x.id === id && x.ativo);
  if (!u) throw new ApiError('Sessão encerrada. Entre novamente.', 401);
  return { usuario: paraUsuario(e, u.id) };
}

function paraUsuario(e: DemoEstado, id: string): Usuario {
  const u = e.usuarios.find((x) => x.id === id)!;
  const c = e.corretores.find((x) => x.id === u.corretorId);
  return { id: u.id, nome: u.nome, email: u.email, papel: u.papel, corretorId: u.corretorId, corretorNome: c?.nome ?? null, telefone: c?.telefone ?? null, fusoHorario: c?.fusoHorario ?? 'America/Bahia' };
}

/** Mesma regra do backend: corretor só acessa os próprios dados; admin precisa indicar o corretor. */
function escopo(corretorId?: string): string {
  const { usuario } = sessaoAtual();
  if (usuario.papel === 'CORRETOR') {
    if (corretorId && corretorId !== usuario.corretorId) throw new ApiError('Acesso negado a dados de outro corretor.', 403);
    return usuario.corretorId!;
  }
  if (!corretorId) throw new ApiError('Selecione um corretor.', 400);
  return corretorId;
}

function exigirAdmin() {
  const { usuario } = sessaoAtual();
  if (usuario.papel !== 'ADMIN') throw new ApiError('Ação permitida somente para administradores.', 403);
  return usuario;
}

function registrarAtividade(e: DemoEstado, a: Omit<Atividade, 'id' | 'ocorridoEm'> & { ocorridoEm?: string }) {
  e.atividades.unshift({ id: proximoId(e, 'atv'), ocorridoEm: a.ocorridoEm ?? agoraIso(), ...a });
  if (e.atividades.length > 600) e.atividades.length = 600;
}

function notificar(e: DemoEstado, corretorId: string, titulo: string, mensagem: string, gravidade: 'INFO' | 'SUCESSO' | 'AVISO' | 'ERRO' = 'INFO') {
  const destinos = e.usuarios.filter((u) => u.papel === 'ADMIN' || u.corretorId === corretorId).map((u) => u.id);
  for (const uid of destinos) {
    (e.notificacoes[uid] ??= []).unshift({ id: proximoId(e, 'ntf'), titulo, mensagem, gravidade, lida: false, criadaEm: agoraIso(), link: null });
  }
}

// --------------------------------------------------------------------------- horário de funcionamento

function minutos(h: string) {
  const [a, b] = h.split(':').map(Number);
  return a! * 60 + b!;
}

function foraDoHorario(op: DemoOperacao, agora = new Date()): boolean {
  const h = op.horarios;
  const hoje = dataLocal(agora);
  if (h.feriasInicio && h.feriasFim && hoje >= h.feriasInicio && hoje <= h.feriasFim) return true;
  if (h.funcionamento24h) return false;
  const dia = new Date(`${hoje}T12:00:00Z`).getUTCDay();
  const cfg = h.dias.find((d) => d.dia === dia);
  if (!cfg?.ativo) return true;
  const min = horaLocal(agora) * 60 + Number(new Intl.DateTimeFormat('pt-BR', { timeZone: h.fusoHorario, minute: 'numeric' }).format(agora));
  return !cfg.janelas.some((j) => min >= minutos(j.inicio) && min < minutos(j.fim));
}

function situacao(op: DemoOperacao): { situacao: SituacaoAtendimento; mensagem: string } {
  const pausada = !op.operacaoAtiva || (op.pausadaAte && op.pausadaAte > agoraIso());
  if (pausada) return { situacao: 'PAUSADO', mensagem: 'Atendimento automático pausado pela equipe CodeIn.' };
  if (foraDoHorario(op)) return { situacao: 'PAUSADO', mensagem: 'Fora do horário de funcionamento programado.' };
  const mon = op.automacoes.find((a) => a.chave === 'monitoramento_portal')!;
  if (['ERRO', 'DESCONECTADO'].includes(mon.estado)) return { situacao: 'INDISPONIVEL', mensagem: 'Reconectando ao Portal GO.' };
  if (!mon.habilitada || mon.estado !== 'ATIVO') return { situacao: 'PAUSADO', mensagem: 'Monitoramento do portal desligado.' };
  return { situacao: 'FUNCIONANDO', mensagem: 'Recebendo e atendendo novos leads automaticamente.' };
}

function painel(e: DemoEstado, corretorId: string): PainelAutomacoes {
  const op = e.operacoes[corretorId]!;
  return { corretorId, operacaoAtiva: op.operacaoAtiva, pausadaAte: op.pausadaAte, foraDoHorario: foraDoHorario(op), ultimoHeartbeatEm: agoraMenos(12_000), instancia: 'demo-navegador', automacoes: op.automacoes };
}

const agoraMenos = (ms: number) => new Date(Date.now() - ms).toISOString();

/** Transição visual simulada (Iniciando → Ativo). */
function agendarAtivacao(corretorId: string, chaves: ChaveAutomacao[], ms = 1600) {
  setTimeout(() => {
    mutar((e) => {
      const op = e.operacoes[corretorId]!;
      for (const a of op.automacoes) {
        if (!chaves.includes(a.chave) || !a.habilitada || a.estado !== 'INICIANDO') continue;
        a.estado = op.operacaoAtiva ? 'ATIVO' : 'PAUSADO';
        a.detalheEstado = op.operacaoAtiva ? 'Funcionando normalmente (simulação)' : 'Operação pausada';
        a.ultimaExecucaoEm = agoraIso();
        a.ultimoSucessoEm = agoraIso();
      }
    });
    emitir({ tipo: 'automacao', corretorId });
  }, ms);
}

// --------------------------------------------------------------------------- dashboard

function calcularDashboard(leads: Lead[], inicio: string, fim: string): Dashboard {
  const hoje = dataLocal();
  const mes = hoje.slice(0, 7);
  const dia = (l: Lead) => dataLocal(l.recebidoEm);
  const noPeriodo = leads.filter((l) => dia(l) >= inicio && dia(l) <= fim);
  const dias = diasEntre(inicio, fim);
  const anteriorInicio = somarDias(inicio, -dias.length);
  const anteriorFim = somarDias(inicio, -1);
  const anteriores = leads.filter((l) => dia(l) >= anteriorInicio && dia(l) <= anteriorFim);
  const aceitosHoje = leads.filter((l) => l.aceitoEm && dataLocal(l.aceitoEm) === hoje);
  const reacoes = noPeriodo.map((l) => l.tempoReacaoSeg).filter((x): x is number => x !== null);

  let serie: Dashboard['serie'];
  if (dias.length === 1) {
    const hora = (iso: string) => horaLocal(new Date(iso));
    serie = Array.from({ length: 24 }, (_, h) => ({
      dia: `${String(h).padStart(2, '0')}h`,
      leads: noPeriodo.filter((l) => hora(l.recebidoEm) === h).length,
      anterior: anteriores.filter((l) => hora(l.recebidoEm) === h).length,
    })).filter((p, i) => i >= 6 || p.leads || p.anterior);
  } else {
    serie = dias.map((d, i) => ({ dia: d, leads: noPeriodo.filter((l) => dia(l) === d).length, anterior: anteriores.filter((l) => dia(l) === somarDias(anteriorInicio, i)).length }));
  }

  const porEmp = new Map<string, number>();
  noPeriodo.forEach((l) => porEmp.set(l.empreendimentoNome ?? 'Não identificado', (porEmp.get(l.empreendimentoNome ?? 'Não identificado') ?? 0) + 1));
  const porEtapa = new Map<Etapa, number>();
  noPeriodo.forEach((l) => porEtapa.set(l.etapa, (porEtapa.get(l.etapa) ?? 0) + 1));

  return {
    indicadores: {
      leadsHoje: leads.filter((l) => dia(l) === hoje).length,
      aceitosHoje: aceitosHoje.length,
      aguardandoContato: leads.filter((l) => !l.descarte && ['NOVO', 'AGUARDANDO_CONTATO'].includes(l.etapa)).length,
      emAtendimento: leads.filter((l) => !l.descarte && ['CONTATADO', 'EM_ATENDIMENTO', 'VISITA_AGENDADA', 'EM_NEGOCIACAO'].includes(l.etapa)).length,
      mensagensEnviadas: noPeriodo.filter((l) => ['ENVIADA', 'ENTREGUE', 'LIDA'].includes(l.statusMensagem)).length,
      respostasRecebidas: noPeriodo.filter((l) => l.respostas > 0).length,
      tempoMedioAceiteSeg: reacoes.length ? Math.round(reacoes.reduce((a, b) => a + b, 0) / reacoes.length) : null,
      leadsMes: leads.filter((l) => dia(l).startsWith(mes)).length,
      leadsPeriodo: noPeriodo.length,
      leadsPeriodoAnterior: anteriores.length,
    },
    serie,
    porEmpreendimento: [...porEmp].map(([nome, total]) => ({ nome, total })).sort((a, b) => b.total - a.total),
    porEtapa: [...porEtapa].map(([etapa, total]) => ({ etapa, total })),
    ultimosLeads: [...leads].sort((a, b) => b.recebidoEm.localeCompare(a.recebidoEm)).slice(0, 8).map(resumoLead),
    leadsAceitosHoje: aceitosHoje.map((l) => ({ id: l.id, leadId: l.id, nome: l.nome, empreendimento: l.empreendimentoNome, em: l.aceitoEm!, descarte: l.descarte })).sort((a, b) => a.em.localeCompare(b.em)),
  };
}

function resumoLead(l: LeadDetalhe | Lead): Lead {
  const { ...x } = l as LeadDetalhe;
  delete (x as Partial<LeadDetalhe>).historico;
  delete (x as Partial<LeadDetalhe>).mensagem;
  delete (x as Partial<LeadDetalhe>).campanha;
  delete (x as Partial<LeadDetalhe>).conversa;
  return x;
}

function statusEmpreendimento(e: EmpreendimentoDetalhe) {
  return { id: e.id, nome: e.nome, cidade: e.cidade, estado: e.estado, bairro: e.bairro, status: e.status, resumoCurto: e.resumoCurto, tipologias: e.tipologiasLista.length, itens: e.itensLista.length, temBook: !!e.book, atualizadoEm: e.atualizadoEm };
}

/** Imagens escolhidas na demonstração: só em memória, nada é enviado. */
const imagens = new Map<string, File>();
const detalheEmp = (x: EmpreendimentoDetalhe): EmpreendimentoDetalhe => ({
  ...structuredClone(x),
  temImagem: imagens.has(x.id),
  linkSite: x.linkSite ?? null,
  descricaoWhatsapp: x.descricaoWhatsapp ?? null,
  imagens: structuredClone(carregar().imagensEmp?.[x.id] ?? []),
  cloudinaryConfigurado: false,
});

// ------------------------------------------------------------------ aceite e plantões (demonstração)
const FUSO = 'America/Sao_Paulo';
const fmtFuso = (d: Date, o: Intl.DateTimeFormatOptions) => d.toLocaleString('en-CA', { timeZone: FUSO, ...o });
const diaFuso = (d: Date) => fmtFuso(d, { year: 'numeric', month: '2-digit', day: '2-digit' }).slice(0, 10);
const horaFuso = (d: Date) => fmtFuso(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** Brasília não tem horário de verão: UTC−3 fixo. */
const instante = (dia: string, hhmm: string) => new Date(`${dia}T${hhmm}:00-03:00`);

function aceiteDemo(e: DemoEstado, corretorId: string): AceiteAutomatico {
  const a = (e.aceite ??= {})[corretorId] ?? { modo: 'ATIVADO_24H' as ModoAceite, plantoes: [] };
  const agora = new Date();
  const lista: Plantao[] = a.plantoes
    .filter((p) => new Date(p.fim) > agora)
    .sort((x, y) => x.inicio.localeCompare(y.inicio))
    .map((p) => {
      const ini = new Date(p.inicio);
      const fim = new Date(p.fim);
      return { ...p, data: diaFuso(ini), horaInicio: horaFuso(ini), horaFim: horaFuso(fim), atravessaMeiaNoite: diaFuso(ini) !== diaFuso(fim) && horaFuso(fim) !== '00:00', emAndamento: ini <= agora && agora < fim };
    });
  const atual = lista.find((p) => p.emAndamento) ?? null;
  const proximo = lista.find((p) => !p.emAndamento) ?? null;
  const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { timeZone: FUSO, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const [estado, mensagem]: [AceiteAutomatico['estado'], string] =
    a.modo === 'DESATIVADO' ? ['DESATIVADO', 'Os leads não estão sendo aceitos automaticamente.']
    : a.modo === 'PLANTOES' && !atual ? ['AGUARDANDO_PLANTAO', proximo ? `Aguardando o próximo plantão: ${quando(proximo.inicio)}.` : 'Cadastre um plantão para o aceite automático começar.']
    : ['CAPTANDO', a.modo === 'PLANTOES' ? `Captando leads no plantão até ${atual!.horaFim}. (demonstração)` : 'Captando leads agora. Você está Online no GO MD. (demonstração)'];
  return { modo: a.modo, fuso: FUSO, estado, mensagem, plantaoAtual: atual, proximosPlantoes: lista.filter((p) => !p.emAndamento), atualizadoEm: agora.toISOString() };
}

function periodoDemo(d: EntradaPlantao) {
  const inicio = instante(d.data, d.horaInicio);
  const diaFim = d.horaFim <= d.horaInicio ? diaFuso(new Date(instante(d.data, '12:00').getTime() + 86_400_000)) : d.data;
  const fim = instante(diaFim, d.horaFim);
  if (fim <= new Date()) throw new ApiError('Este plantão já terminou. Escolha uma data e um horário futuros.', 400);
  return { inicio: inicio.toISOString(), fim: fim.toISOString() };
}

// ------------------------------------------------------------------ WhatsApp da corretora (demonstração)
const NUMERO_TESTE = '+5571999990000';
const ESPERA_PAREAR = 6_000;

/** As duas mensagens do contato passam a enviadas e entram na conversa. */
function registrarEnvioDemo(e: DemoEstado, l: LeadDetalhe, em: string, imagens?: string[]) {
  const { segunda } = l.mensagem!;
  l.mensagem = { ...l.mensagem!, status: 'ENVIADA', enviadaEm: em, erro: null, segunda: segunda && { ...segunda, status: 'ENVIADA', enviadaEm: em } };
  l.statusMensagem = 'ENVIADA';
  const saida = { direcao: 'SAIDA', status: 'ENVIADA', em } as const;
  l.conversa.push({ ...saida, id: proximoId(e, 'msg'), texto: l.mensagem.texto, imagens });
  if (segunda) l.conversa.push({ ...saida, id: proximoId(e, 'msg'), texto: segunda.texto });
}

/** A mensagem pronta do lead passa a enviada, com o registro no histórico. */
function marcarEnviadaDemo(leadId: string, como: string): LeadDetalhe {
  const { usuario } = sessaoAtual();
  const r = mutar((e) => {
    const l = e.leads.find((x) => x.id === leadId);
    if (!l?.mensagem) throw new ApiError('Mensagem não encontrada.', 404);
    escopo(l.corretorId);
    if (l.mensagem.status !== 'PREPARADA' && l.mensagem.status !== 'FALHOU') throw new ApiError('Esta mensagem já estava registrada como enviada.', 409);
    const em = agoraIso();
    registrarEnvioDemo(e, l, em);
    if (l.etapa === 'NOVO') l.etapa = 'AGUARDANDO_CONTATO';
    l.historico.unshift({ id: proximoId(e, 'int'), tipo: 'MENSAGEM', descricao: `Mensagem enviada pelo WhatsApp (${como})`, autor: usuario.nome, ocorridoEm: em });
    return structuredClone(l);
  });
  emitir({ tipo: 'lead', corretorId: r.corretorId });
  return r;
}

function zapDemo(e: DemoEstado, corretorId: string): DemoWhatsapp {
  const conectado = e.operacoes[corretorId]!.conexoes.whatsapp.estado === 'CONECTADO';
  return ((e.whatsapp ??= {})[corretorId] ??= {
    conexao: conectado ? 'CONECTADO' : 'NAO_CONFIGURADO', numero: conectado ? '+5571998765400' : null, nome: conectado ? 'Conta de demonstração' : null, vinculado: conectado,
    conectadaEm: conectado ? agoraMenos(5 * 3600_000) : null, ultimaConexaoEm: conectado ? agoraMenos(5 * 3600_000) : null, producaoDesde: null, limiteDiario: 10, pareamento: null, ultimoTeste: null,
  });
}

function mudarZap(corretorId: string, dados: Partial<DemoWhatsapp>) {
  mutar((e) => {
    const z = Object.assign(zapDemo(e, corretorId), dados);
    const w = e.operacoes[corretorId]!.conexoes.whatsapp;
    if (w.provedor === 'baileys') Object.assign(w, { estado: z.conexao === 'RECONECTANDO' ? 'CONECTANDO' : z.conexao, numero: z.numero, nomeConta: z.nome, detalhe: `${z.conexao === 'CONECTADO' ? 'WhatsApp da corretora conectado' : 'WhatsApp não conectado'} (simulação).${z.producaoDesde ? '' : ' Modo de teste: nada sai sozinho para clientes.'}` });
  });
  emitir({ tipo: 'conexao', corretorId });
}

function situacaoZap(corretorId: string): SituacaoWhatsapp {
  const e = carregar();
  const z = zapDemo(e, corretorId);
  const hoje = dataLocal();
  return {
    corretorId, ...structuredClone(z), estado: z.conexao, motivo: null, desconectadaEm: null, erroPareamento: null, indisponivel: null,
    provedor: e.operacoes[corretorId]!.conexoes.whatsapp.provedor, modo: z.producaoDesde ? 'PRODUCAO' : 'TESTE', bloqueioProducao: null, numeroTeste: NUMERO_TESTE,
    enviadasHoje: Math.min(z.limiteDiario, e.leads.filter((l) => l.corretorId === corretorId && l.mensagem?.enviadaEm && dataLocal(l.mensagem.enviadaEm) === hoje).length), pendentes: 0, alertaPorEmail: false,
  };
}

function previaZap(corretorId: string): PreviaTeste {
  const e = carregar();
  const l = e.leads.filter((x) => x.corretorId === corretorId && x.aceitoEm && !x.descarte).sort((a, b) => b.aceitoEm!.localeCompare(a.aceitoEm!))[0];
  const emp = e.empreendimentos.find((x) => x.id === l?.empreendimentoId && x.status === 'APROVADO');
  const imagens = emp ? (e.imagensEmp?.[emp.id] ?? []).filter((i) => i.enviarWhatsapp).slice(0, 2).map((i) => i.url) : [];
  const { texto, segunda } = l ? mensagemDemo({ nome: 'Cliente', corretor: e.corretores.find((c) => c.id === corretorId)!.nome, empId: emp?.id ?? null, em: new Date() }) : { texto: null, segunda: null };
  const conectado = zapDemo(e, corretorId).conexao === 'CONECTADO';
  const impedimentos = [...(l ? [] : ['Ainda não há nenhum lead aceito para usar como referência.']), ...(conectado ? [] : ['O WhatsApp não está conectado. Conecte antes de testar.'])];
  return {
    pronto: !impedimentos.length, impedimentos, avisos: imagens.length ? [] : ['Este empreendimento ainda não tem imagem para o WhatsApp: seguem só o texto e o link.'],
    referencia: l ? { mdvop: l.mdvop, empreendimento: l.empreendimentoNome, aceitoEm: l.aceitoEm! } : null, destinatario: NUMERO_TESTE, proprioNumero: false, texto, segunda, imagens, link: emp?.linkSite ?? null,
    modelo: 'Boas-vindas', assinatura: `demo:${l?.id ?? ''}:${texto?.length ?? 0}`,
    cliente: l ? { leadId: l.id, nome: l.nome, telefone: l.telefone, texto: l.mensagem?.texto ?? null, segunda: l.mensagem?.segunda?.texto ?? null, imagens, impedimento: !conectado ? 'O WhatsApp não está conectado. Conecte em "Meu WhatsApp" e tente de novo.' : l.mensagem?.status === 'PREPARADA' || l.mensagem?.status === 'FALHOU' ? null : 'Esta mensagem já foi enviada ou está sendo enviada.' } : null,
  };
}

/** Pasta fictícia do Cloudinary: um exemplo de cada situação. */
function pastaDemo(aplicar: boolean): SincronizacaoImagens {
  const e = carregar();
  const escolhas = (e.imagensPasta ??= {});
  const [a, b] = e.empreendimentos;
  const url = (cor: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#f3e8d8"/><path d="M20 120V50h45v70M75 120V25h65v95" fill="${cor}"/></svg>`)}`;
  const base: [string, string, number | null, string | null, string | null][] = [
    ['exemplo-a-01', '#650d27', 1, a?.id ?? null, null],
    ['exemplo-a-02', '#967046', 2, a?.id ?? null, null],
    ['exemplo-b-01', '#071d49', 1, b?.id ?? null, null],
    ['mirante-01', '#c49a60', 1, null, 'O nome corresponde a mais de um empreendimento.'],
    ['capa-geral', '#667083', null, null, 'Nome fora do padrão "empreendimento01".'],
  ];
  const itens = base.map<ImagemCloudinary>(([arquivo, cor, numero, sugerido, motivo]) => {
    const salvo = escolhas[arquivo];
    const id = salvo ?? sugerido;
    const emp = e.empreendimentos.find((x) => x.id === id);
    const situacao: SituacaoImagem = salvo ? 'ASSOCIADA' : sugerido ? 'NOVA' : numero === null ? 'FORA_DO_PADRAO' : 'PENDENTE';
    if (aplicar && situacao === 'NOVA') escolhas[arquivo] = id!;
    return { publicId: `empreendimentos/${arquivo}`, arquivo, url: url(cor), numero, situacao, empreendimento: emp ? { id: emp.id, nome: emp.nome } : null, enviarWhatsapp: emp ? true : null, motivo: salvo ? null : motivo, candidatos: situacao === 'PENDENTE' ? e.empreendimentos.slice(0, 2).map((x) => ({ id: x.id, nome: x.nome })) : [] };
  });
  if (aplicar) salvar(e);
  const resumo = { ASSOCIADA: 0, NOVA: 0, PENDENTE: 0, FORA_DO_PADRAO: 0, AUSENTE: 0 } as Record<SituacaoImagem, number>;
  itens.forEach((i) => resumo[i.situacao]++);
  return { aplicada: aplicar, pasta: 'empreendimentos', itens, resumo };
}

const comPadroes = (m: ModeloMensagem): ModeloMensagem => ({ ...m, segundaMensagem: m.segundaMensagem ?? null, comImagens: m.comImagens ?? false, versao: m.versao ?? 1, edicao: m.edicao ?? null });

let processamento: ProcessamentoBooks = { emAndamento: false, etapa: 'Aguardando', total: 0, concluidos: 0, atual: null, erros: [], iniciadoEm: null, concluidoEm: null };

// --------------------------------------------------------------------------- implementação

export const demoApi: Api & {
  simularNovoLead(aoEtapa?: (n: number, titulo: string) => void): Promise<void>;
  restaurar(): Promise<void>;
} = {
  modo: 'demo',

  async login(email, senha, papel = 'CORRETOR') {
    await espera(450);
    const e = carregar();
    const u = e.usuarios.find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
    if (!u || u.senha !== senha || !u.ativo || u.papel !== papel) throw new ApiError('E-mail ou senha incorretos.', 401);
    sessionStorage.setItem(CHAVE_SESSAO, u.id);
    mutar((s) => (s.usuarios.find((x) => x.id === u.id)!.ultimoAcessoEm = agoraIso()));
    return { token: `demo:${u.id}`, usuario: paraUsuario(e, u.id) };
  },
  async me() {
    await espera(60);
    return sessaoAtual().usuario;
  },
  async logout() {
    sessionStorage.removeItem(CHAVE_SESSAO);
  },
  async atualizarPerfil(dados) {
    await espera();
    const { usuario } = sessaoAtual();
    return mutar((e) => {
      const u = e.usuarios.find((x) => x.id === usuario.id)!;
      if (dados.nome?.trim()) u.nome = dados.nome.trim();
      const c = e.corretores.find((x) => x.id === u.corretorId);
      if (c) {
        if (dados.nome?.trim()) c.nome = dados.nome.trim();
        if (dados.telefone !== undefined) c.telefone = dados.telefone ?? '';
      }
      return paraUsuario(e, u.id);
    });
  },
  async alterarSenha(atual, nova) {
    await espera();
    const { usuario } = sessaoAtual();
    mutar((e) => {
      const u = e.usuarios.find((x) => x.id === usuario.id)!;
      if (u.senha !== atual) throw new ApiError('A senha atual não confere.', 400);
      if (nova.length < 8) throw new ApiError('A nova senha precisa ter pelo menos 8 caracteres.', 400);
      u.senha = nova;
    });
  },

  async statusOperacao(corretorId) {
    await espera(80);
    const id = escopo(corretorId);
    const e = carregar();
    const op = e.operacoes[id]!;
    const s = situacao(op);
    const base: StatusOperacao = { corretorId: id, ...s, ultimaAtualizacao: agoraMenos(12_000) };
    if (sessaoAtual().usuario.papel !== 'ADMIN') return base;
    const mon = op.automacoes.find((a) => a.chave === 'monitoramento_portal')!;
    return {
      ...base,
      operacaoAtiva: op.operacaoAtiva,
      foraDoHorario: foraDoHorario(op),
      pausadaAte: op.pausadaAte,
      portal: { estado: op.conexoes.portal.estado, presenca: op.conexoes.portal.presenca, detalhe: op.conexoes.portal.detalhe },
      whatsapp: { estado: op.conexoes.whatsapp.estado, numero: op.conexoes.whatsapp.numero, detalhe: op.conexoes.whatsapp.detalhe },
      robo: { estado: op.operacaoAtiva ? mon.estado : 'PAUSADO', ultimoHeartbeatEm: agoraMenos(12_000), instancia: 'demo-navegador', detalhe: mon.detalheEstado },
    };
  },

  async dashboard(periodo, corretorId) {
    await espera();
    const id = escopo(corretorId);
    const leads = carregar().leads.filter((l) => l.corretorId === id);
    return calcularDashboard(leads, periodo.inicio, periodo.fim);
  },

  async leads(f) {
    await espera();
    const id = escopo(f.corretorId);
    let xs = carregar().leads.filter((l) => l.corretorId === id);
    if (f.busca?.trim()) {
      const b = f.busca.trim().toLowerCase();
      const dig = b.replace(/\D/g, '');
      xs = xs.filter((l) => (l.nome ?? '').toLowerCase().includes(b) || (dig.length >= 3 && (l.telefone ?? '').includes(dig)) || (l.mdvop ?? '').toLowerCase().includes(b));
    }
    if (f.empreendimentoId) xs = xs.filter((l) => l.empreendimentoId === f.empreendimentoId);
    if (f.etapa) xs = xs.filter((l) => (f.etapa === 'DESCARTADO' ? !!l.descarte : !l.descarte && l.etapa === f.etapa));
    if (f.inicio) xs = xs.filter((l) => dataLocal(l.recebidoEm) >= f.inicio!);
    if (f.fim) xs = xs.filter((l) => dataLocal(l.recebidoEm) <= f.fim!);
    const campo = f.ordenar ?? 'recebidoEm';
    const dir = f.direcao === 'asc' ? 1 : -1;
    xs = [...xs].sort((a, b) => String(a[campo] ?? '').localeCompare(String(b[campo] ?? ''), 'pt-BR') * dir);
    const porPagina = f.porPagina ?? 10;
    const pagina = Math.max(1, f.pagina ?? 1);
    return { itens: xs.slice((pagina - 1) * porPagina, pagina * porPagina).map(resumoLead), total: xs.length, pagina, porPagina };
  },

  async lead(leadId) {
    await espera(150);
    const l = carregar().leads.find((x) => x.id === leadId);
    if (!l) throw new ApiError('Cliente não encontrado.', 404);
    escopo(l.corretorId);
    return structuredClone(l);
  },

  async criarLead(dados) {
    await espera(400);
    const id = escopo(dados.corretorId);
    const { usuario } = sessaoAtual();
    const lead = mutar((e) => {
      const emp = e.empreendimentos.find((x) => x.id === dados.empreendimentoId);
      const novo: LeadDetalhe = {
        id: proximoId(e, 'lead'),
        corretorId: id,
        nome: dados.nome.trim(),
        telefone: dados.telefone,
        email: dados.email?.trim().toLowerCase() || null,
        empreendimentoId: emp?.id ?? null,
        empreendimentoNome: emp?.nome ?? null,
        origem: dados.origem || 'Cadastro manual',
        mdvop: null,
        recebidoEm: agoraIso(),
        aceitoEm: null,
        tempoReacaoSeg: null,
        etapa: 'AGUARDANDO_CONTATO',
        statusMensagem: 'SEM_MENSAGEM',
        respostas: 0,
        conversa: [],
        observacoes: dados.observacoes?.trim() || null,
        proximoRetornoEm: null,
        cadastroManual: true,
        campanha: null,
        mensagem: null,
        historico: [{ id: proximoId(e, 'int'), tipo: 'SISTEMA', descricao: 'Cliente cadastrado manualmente', autor: usuario.nome, ocorridoEm: agoraIso() }],
      };
      e.leads.unshift(novo);
      registrarAtividade(e, { corretorId: id, tipo: 'CLIENTE_CADASTRADO', titulo: 'Cliente cadastrado', descricao: `${novo.nome} (cadastro manual)`, gravidade: 'INFO', origem: 'USUARIO', usuario: usuario.nome, tecnico: false });
      return novo;
    });
    emitir({ tipo: 'lead', corretorId: id });
    return resumoLead(lead);
  },

  async atualizarLead(leadId, dados) {
    await espera(250);
    const { usuario } = sessaoAtual();
    const r = mutar((e) => {
      const l = e.leads.find((x) => x.id === leadId);
      if (!l) throw new ApiError('Cliente não encontrado.', 404);
      escopo(l.corretorId);
      if (dados.etapa && dados.etapa !== l.etapa) {
        l.historico.unshift({ id: proximoId(e, 'int'), tipo: 'ETAPA', descricao: `Etapa alterada de "${rotuloEtapa(l.etapa)}" para "${rotuloEtapa(dados.etapa)}"`, autor: usuario.nome, ocorridoEm: agoraIso() });
        l.etapa = dados.etapa;
      }
      if (dados.observacoes !== undefined) l.observacoes = dados.observacoes;
      if (dados.proximoRetornoEm !== undefined) {
        l.proximoRetornoEm = dados.proximoRetornoEm;
        if (dados.proximoRetornoEm) l.historico.unshift({ id: proximoId(e, 'int'), tipo: 'RETORNO', descricao: `Retorno agendado`, autor: usuario.nome, ocorridoEm: agoraIso() });
      }
      return structuredClone(l);
    });
    emitir({ tipo: 'lead', corretorId: r.corretorId });
    return r;
  },

  async enviarMensagemLead(leadId) {
    await espera(900);
    const l = carregar().leads.find((x) => x.id === leadId);
    if (!l?.mensagem) throw new ApiError('Mensagem não encontrada.', 404);
    escopo(l.corretorId);
    if (l.mensagem.status !== 'PREPARADA' && l.mensagem.status !== 'FALHOU') throw new ApiError('Esta mensagem já foi enviada ou está sendo enviada.', 409);
    if (l.descarte) throw new ApiError('Este lead foi descartado no Portal GO e não recebe mensagem.', 409);
    if (zapDemo(carregar(), l.corretorId).conexao !== 'CONECTADO') throw new ApiError('O WhatsApp não está conectado. Conecte em "Meu WhatsApp" e tente de novo.', 409);
    marcarEnviadaDemo(leadId, 'enviada pela ficha');
    return { mensagem: 'Envio SIMULADO: na demonstração nenhuma mensagem sai.' };
  },
  async confirmarEnvioMensagem(leadId) {
    await espera(250);
    return marcarEnviadaDemo(leadId, 'confirmada pela corretora');
  },
  async registrarInteracao(leadId, dados) {
    await espera(250);
    const { usuario } = sessaoAtual();
    const r = mutar((e) => {
      const l = e.leads.find((x) => x.id === leadId);
      if (!l) throw new ApiError('Cliente não encontrado.', 404);
      escopo(l.corretorId);
      l.historico.unshift({ id: proximoId(e, 'int'), tipo: dados.tipo, descricao: dados.descricao.trim(), autor: usuario.nome, ocorridoEm: agoraIso() });
      if (dados.tipo === 'CONTATO' && ['NOVO', 'AGUARDANDO_CONTATO'].includes(l.etapa)) l.etapa = 'CONTATADO';
      return structuredClone(l);
    });
    emitir({ tipo: 'lead', corretorId: r.corretorId });
    return r;
  },

  async atendimentos(corretorId) {
    await espera();
    const id = escopo(corretorId);
    const e = carregar();
    const retornos = e.leads.filter((l) => l.corretorId === id && l.proximoRetornoEm).sort((a, b) => a.proximoRetornoEm!.localeCompare(b.proximoRetornoEm!)).map(resumoLead);
    const atividades = e.atividades.filter((a) => a.corretorId === id && !a.tecnico).slice(0, 60);
    return { retornos, atividades };
  },

  async opcoesEmpreendimentos() {
    await espera(80);
    return carregar().empreendimentos.map((e) => ({ id: e.id, nome: e.nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  },
  async empreendimentos(busca) {
    await espera();
    exigirAdmin();
    const b = busca?.trim().toLowerCase();
    return carregar()
      .empreendimentos.filter((e) => !b || e.nome.toLowerCase().includes(b) || (e.cidade ?? '').toLowerCase().includes(b))
      .map(statusEmpreendimento)
      .sort((a, b2) => a.nome.localeCompare(b2.nome, 'pt-BR'));
  },
  async empreendimento(id) {
    await espera();
    exigirAdmin();
    const e = carregar().empreendimentos.find((x) => x.id === id);
    if (!e) throw new ApiError('Empreendimento não encontrado.', 404);
    return detalheEmp(e);
  },
  async criarEmpreendimento(dados) {
    await espera(350);
    const u = exigirAdmin();
    const r = mutar((e) => {
      const novo: EmpreendimentoDetalhe = {
        id: proximoId(e, 'emp'), nome: dados.nome.trim(), nomeComercial: dados.nomeComercial ?? null, cidade: dados.cidade ?? null, estado: dados.estado ?? null, bairro: dados.bairro ?? null,
        endereco: dados.endereco ?? null, status: 'AGUARDANDO_PROCESSAMENTO', resumoCurto: dados.resumoCurto ?? null, resumoComercial: dados.resumoComercial ?? null, descricao: null,
        previsaoEntrega: dados.previsaoEntrega ?? null, linkOficial: dados.linkOficial ?? null, temImagem: false, linkSite: dados.linkSite ?? null, descricaoWhatsapp: dados.descricaoWhatsapp ?? null, imagens: [], cloudinaryConfigurado: false, tipologias: 0, itens: 0, temBook: false, atualizadoEm: agoraIso(), revisadoPor: null, revisadoEm: null, book: null,
        tipologiasLista: [], itensLista: [], pendencias: 0,
      };
      e.empreendimentos.push(novo);
      registrarAtividade(e, { corretorId: null, tipo: 'EMPREENDIMENTO', titulo: 'Empreendimento cadastrado', descricao: novo.nome, gravidade: 'INFO', origem: 'USUARIO', usuario: u.nome, tecnico: true });
      return statusEmpreendimento(novo);
    });
    emitir({ tipo: 'empreendimento', corretorId: null });
    return r;
  },
  async editarEmpreendimento(id, dados) {
    await espera(300);
    exigirAdmin();
    const r = mutar((e) => {
      const x = e.empreendimentos.find((y) => y.id === id);
      if (!x) throw new ApiError('Empreendimento não encontrado.', 404);
      Object.assign(x, Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== undefined)));
      x.atualizadoEm = agoraIso();
      if (x.status === 'APROVADO') x.status = 'AGUARDANDO_REVISAO';
      return detalheEmp(x);
    });
    emitir({ tipo: 'empreendimento', corretorId: null });
    return r;
  },
  async aprovarEmpreendimento(id) {
    await espera(350);
    const u = exigirAdmin();
    const r = mutar((e) => {
      const x = e.empreendimentos.find((y) => y.id === id);
      if (!x) throw new ApiError('Empreendimento não encontrado.', 404);
      x.status = 'APROVADO';
      x.revisadoPor = u.nome;
      x.revisadoEm = agoraIso();
      x.pendencias = 0;
      x.tipologiasLista.forEach((t) => (t.status = 'APROVADO'));
      x.itensLista.forEach((t) => (t.status = 'APROVADO'));
      registrarAtividade(e, { corretorId: null, tipo: 'EMPREENDIMENTO', titulo: 'Informações aprovadas', descricao: x.nome, gravidade: 'SUCESSO', origem: 'USUARIO', usuario: u.nome, tecnico: true });
      return detalheEmp(x);
    });
    emitir({ tipo: 'empreendimento', corretorId: null });
    return r;
  },
  async enviarBooks(arquivos, aoProgresso) {
    exigirAdmin();
    for (let p = 10; p <= 100; p += 15) {
      await espera(160);
      aoProgresso?.(Math.min(100, p));
    }
    const recebidos = arquivos.filter((f) => /\.pdf$/i.test(f.name)).map((f) => f.name);
    const rejeitados = arquivos.filter((f) => !/\.pdf$/i.test(f.name)).map((f) => ({ arquivo: f.name, motivo: 'Apenas arquivos PDF são aceitos' }));
    mutar((e) => {
      for (const nome of recebidos) {
        const base = nome.replace(/\.pdf$/i, '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
        if (e.empreendimentos.some((x) => x.nome.toLowerCase() === base.toLowerCase())) continue;
        e.empreendimentos.push({
          id: proximoId(e, 'emp'), nome: base, nomeComercial: null, cidade: null, estado: null, bairro: null, endereco: null, status: 'AGUARDANDO_PROCESSAMENTO', resumoCurto: null, resumoComercial: null,
          descricao: null, previsaoEntrega: null, linkOficial: null, temImagem: false, linkSite: null, descricaoWhatsapp: null, imagens: [], cloudinaryConfigurado: false, tipologias: 0, itens: 0, temBook: true, atualizadoEm: agoraIso(), revisadoPor: null, revisadoEm: null,
          book: { id: proximoId(e, 'book'), arquivo: nome, paginas: null, processadoEm: null, tamanhoBytes: null }, tipologiasLista: [], itensLista: [], pendencias: 0,
        });
      }
    });
    emitir({ tipo: 'empreendimento', corretorId: null });
    return { recebidos, rejeitados };
  },
  async processarBooks() {
    exigirAdmin();
    const pendentes = carregar().empreendimentos.filter((x) => x.status === 'AGUARDANDO_PROCESSAMENTO' || x.status === 'ERRO');
    processamento = { emAndamento: pendentes.length > 0, etapa: pendentes.length ? 'Lendo PDFs' : 'Nada pendente', total: pendentes.length, concluidos: 0, atual: pendentes[0]?.nome ?? null, erros: [], iniciadoEm: agoraIso(), concluidoEm: pendentes.length ? null : agoraIso() };
    pendentes.forEach((p, i) => {
      setTimeout(() => {
        mutar((e) => {
          const x = e.empreendimentos.find((y) => y.id === p.id)!;
          x.status = 'PROCESSANDO';
        });
        processamento = { ...processamento, atual: p.nome, etapa: 'Extraindo texto e imagens' };
        emitir({ tipo: 'books', corretorId: null });
      }, 600 + i * 2600);
      setTimeout(() => {
        mutar((e) => {
          const x = e.empreendimentos.find((y) => y.id === p.id)!;
          const modelo = EMPREENDIMENTOS_DEMO[i % EMPREENDIMENTOS_DEMO.length]!;
          x.status = 'AGUARDANDO_REVISAO';
          x.cidade = modelo.cidade;
          x.estado = modelo.estado;
          x.resumoCurto = `apartamentos ${modelo.quartos.includes('quarto') ? 'de ' + modelo.quartos : modelo.quartos}, ${modelo.metragem}`;
          x.tipologiasLista = [{ id: proximoId(e, 'tip'), rotulo: modelo.quartos, areaPrivativaM2: 60, quartos: 2, suites: 1, vagas: 1, conferir: true, status: 'PENDENTE' }];
          x.itensLista = modelo.diferenciais.map((d) => ({ id: proximoId(e, 'itm'), categoria: 'LAZER', valor: d, conferir: false, status: 'PENDENTE' as const }));
          x.tipologias = x.tipologiasLista.length;
          x.itens = x.itensLista.length;
          x.pendencias = 1;
          x.book = { ...(x.book ?? { id: proximoId(e, 'book'), arquivo: `${x.nome}.pdf`, tamanhoBytes: null }), paginas: 38, processadoEm: agoraIso() };
        });
        processamento = { ...processamento, concluidos: i + 1, emAndamento: i + 1 < pendentes.length, etapa: i + 1 < pendentes.length ? 'Lendo PDFs' : 'Concluído', concluidoEm: i + 1 < pendentes.length ? null : agoraIso() };
        emitir({ tipo: 'books', corretorId: null });
      }, 2200 + i * 2600);
    });
    return processamento;
  },
  async reprocessarEmpreendimento(id) {
    exigirAdmin();
    mutar((e) => {
      const x = e.empreendimentos.find((y) => y.id === id);
      if (x) x.status = 'AGUARDANDO_PROCESSAMENTO';
    });
    return this.processarBooks();
  },
  async progressoBooks() {
    await espera(60);
    return processamento;
  },
  async urlBook() {
    return null; // no modo demonstração não existem PDFs reais
  },
  async urlImagem(id) {
    exigirAdmin();
    const f = imagens.get(id);
    return f ? URL.createObjectURL(f) : null;
  },
  async salvarImagem(id, imagem) {
    await espera(400);
    exigirAdmin();
    if (!['image/jpeg', 'image/png'].includes(imagem.type)) throw new ApiError('Envie uma imagem JPG ou PNG.', 400);
    imagens.set(id, imagem);
    emitir({ tipo: 'empreendimento', corretorId: null });
    return this.empreendimento(id);
  },
  async removerImagem(id) {
    exigirAdmin();
    imagens.delete(id);
    emitir({ tipo: 'empreendimento', corretorId: null });
    return this.empreendimento(id);
  },
  async enviarImagemEmpreendimento() {
    await espera(300);
    exigirAdmin();
    throw new ApiError('Demonstração: o Cloudinary não está configurado e nenhuma imagem é enviada.', 409);
  },
  async registrarImagemUrl(id, url) {
    await espera(200);
    exigirAdmin();
    if (!/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(url.trim())) throw new ApiError('Informe a URL https da imagem no Cloudinary (https://res.cloudinary.com/…/image/upload/…).', 400);
    return mutar((e) => {
      const lista = ((e.imagensEmp ??= {})[id] ??= []);
      if (lista.some((i) => i.url === url.trim())) throw new ApiError('Esta imagem já está cadastrada neste empreendimento.', 409);
      lista.push({ id: proximoId(e, 'img'), url: url.trim(), ordem: lista.length, principal: !lista.length, enviarWhatsapp: true, largura: null, altura: null, formato: null, bytes: null, noCloudinary: true });
      return structuredClone(lista);
    });
  },
  async atualizarImagemEmpreendimento(id, imagemId, d) {
    exigirAdmin();
    return mutar((e) => {
      const lista = e.imagensEmp?.[id] ?? [];
      const x = lista.find((i) => i.id === imagemId);
      if (!x) throw new ApiError('Imagem não encontrada.', 404);
      if (d.principal) lista.forEach((i) => (i.principal = i.id === imagemId));
      if (d.enviarWhatsapp !== undefined) x.enviarWhatsapp = d.enviarWhatsapp;
      return structuredClone(lista);
    });
  },
  async reordenarImagens(id, ids) {
    exigirAdmin();
    return mutar((e) => {
      const lista = e.imagensEmp?.[id] ?? [];
      ids.forEach((imgId, ordem) => {
        const x = lista.find((i) => i.id === imgId);
        if (x) x.ordem = ordem;
      });
      lista.sort((a, b) => a.ordem - b.ordem);
      return structuredClone(lista);
    });
  },
  async removerImagemEmpreendimento(id, imagemId) {
    exigirAdmin();
    return mutar((e) => {
      const lista = (e.imagensEmp ??= {})[id] ?? [];
      const x = lista.find((i) => i.id === imagemId);
      e.imagensEmp[id] = lista.filter((i) => i.id !== imagemId);
      if (x?.principal && e.imagensEmp[id][0]) e.imagensEmp[id][0].principal = true;
      return structuredClone(e.imagensEmp[id]);
    });
  },
  async imagensCloudinary() {
    await espera();
    exigirAdmin();
    return pastaDemo(false);
  },
  async sincronizarImagens() {
    await espera(700);
    exigirAdmin();
    return pastaDemo(true);
  },
  async associarImagem(publicId, empreendimentoId) {
    await espera(250);
    exigirAdmin();
    mutar((e) => ((e.imagensPasta ??= {})[publicId.split('/').pop()!] = empreendimentoId));
    return pastaDemo(false);
  },
  async previaEmpreendimento(id, corretorId) {
    await espera();
    const e = carregar();
    const c = e.corretores.find((x) => x.id === (corretorId ?? e.corretores[0]!.id))!;
    const emp = e.empreendimentos.find((x) => x.id === id);
    const aprovado = emp?.status === 'APROVADO';
    const m = mensagemDemo({ nome: 'Mariana Souza', corretor: c.nome, empId: aprovado ? id : null, em: new Date() });
    return { ...m, imagens: aprovado ? imagensExemplo(id) : [], variaveis: {}, faltando: aprovado ? [] : ['empreendimento (informações ainda não aprovadas)'] };
  },

  async corretores() {
    await espera();
    exigirAdmin();
    const e = carregar();
    const hoje = dataLocal();
    return e.corretores.map<CorretorResumo>((c) => {
      const ls = e.leads.filter((l) => l.corretorId === c.id);
      return {
        id: c.id, nome: c.nome, email: c.email, telefone: c.telefone, status: c.status, situacao: situacao(e.operacoes[c.id]!).situacao,
        leadsHoje: ls.filter((l) => dataLocal(l.recebidoEm) === hoje).length, leadsMes: ls.filter((l) => dataLocal(l.recebidoEm).startsWith(hoje.slice(0, 7))).length,
        ultimoHeartbeatEm: agoraMenos(12_000), errosAbertos: e.logs.filter((g) => g.corretorNome === c.nome && g.nivel === 'ERRO').length, criadoEm: c.criadoEm,
      };
    });
  },
  async criarCorretor(dados) {
    await espera(500);
    const u = exigirAdmin();
    const senhaInicial = 'Demo-' + Math.random().toString(36).slice(2, 8);
    const id = mutar((e) => {
      if (e.usuarios.some((x) => x.email.toLowerCase() === dados.email.trim().toLowerCase())) throw new ApiError('Já existe um usuário com este e-mail.', 409);
      const cid = proximoId(e, 'corretor');
      e.corretores.push({ id: cid, nome: dados.nome.trim(), email: dados.email.trim().toLowerCase(), telefone: dados.telefone ?? '', status: 'ATIVO', criadoEm: agoraIso(), fusoHorario: 'America/Bahia' });
      e.usuarios.push({ id: proximoId(e, 'usuario'), nome: dados.nome.trim(), email: dados.email.trim().toLowerCase(), senha: senhaInicial, papel: 'CORRETOR', corretorId: cid, ativo: true, ultimoAcessoEm: null });
      const base = gerarEstadoDemo();
      const op = structuredClone(base.operacoes[base.corretores[0]!.id]!);
      op.operacaoAtiva = false;
      op.reinicios = 0;
      op.automacoes.forEach((a) => Object.assign(a, { habilitada: false, estado: 'DESLIGADO', detalheEstado: 'Desligada (primeira configuração)', ultimaExecucaoEm: null, ultimoSucessoEm: null, ultimoErro: null, ultimoErroEm: null }));
      op.conexoes.portal = { ...op.conexoes.portal, estado: 'NAO_CONFIGURADO', conta: null, sessao: 'INEXISTENTE', presenca: 'DESCONHECIDA', credenciaisConfiguradas: false, detalhe: 'Credenciais ainda não cadastradas' };
      op.conexoes.whatsapp = { ...op.conexoes.whatsapp, estado: 'NAO_CONFIGURADO', numero: null, nomeConta: null, configurado: false, phoneNumberId: null, wabaId: null, detalhe: 'Integração ainda não configurada' };
      op.conexoes.telegram = { ...op.conexoes.telegram, estado: 'NAO_CONFIGURADO', ativo: false, configurado: false, chatId: null, nomeBot: null, detalhe: 'Integração ainda não configurada' };
      e.operacoes[cid] = op;
      e.modelos[cid] = structuredClone(base.modelos[base.corretores[0]!.id]!).map((m) => ({ ...m, id: `${cid}-${m.id.split('-').pop()}` }));
      registrarAtividade(e, { corretorId: cid, tipo: 'CORRETOR', titulo: 'Corretor cadastrado', descricao: dados.nome, gravidade: 'INFO', origem: 'USUARIO', usuario: u.nome, tecnico: true });
      return cid;
    });
    const corretor = (await this.corretores()).find((c) => c.id === id)!;
    return { corretor, senhaInicial };
  },
  async atualizarCorretor(id, dados) {
    await espera(300);
    exigirAdmin();
    mutar((e) => {
      const c = e.corretores.find((x) => x.id === id);
      if (!c) throw new ApiError('Corretor não encontrado.', 404);
      Object.assign(c, Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== undefined)));
    });
    return (await this.corretores()).find((c) => c.id === id)!;
  },
  async redefinirSenhaCorretor(id) {
    await espera(300);
    exigirAdmin();
    const senhaTemporaria = 'Demo-' + Math.random().toString(36).slice(2, 8);
    mutar((e) => {
      const u = e.usuarios.find((x) => x.corretorId === id);
      if (u) u.senha = senhaTemporaria;
    });
    return { senhaTemporaria };
  },

  async automacoes(corretorId) {
    await espera(120);
    exigirAdmin();
    return painel(carregar(), corretorId);
  },
  async configurarAutomacao(corretorId, chave, habilitada) {
    await espera(250);
    const u = exigirAdmin();
    const r = mutar((e) => {
      const op = e.operacoes[corretorId]!;
      const a = op.automacoes.find((x) => x.chave === chave)!;
      a.habilitada = habilitada;
      a.estado = habilitada ? (op.operacaoAtiva ? 'INICIANDO' : 'PAUSADO') : 'DESLIGADO';
      a.detalheEstado = habilitada ? (op.operacaoAtiva ? 'Iniciando (simulação)…' : 'Operação pausada') : 'Desligada pelo administrador';
      if (chave === 'aceite_automatico' && habilitada)
        for (const d of op.automacoes) if (['monitoramento_portal', 'manter_online'].includes(d.chave) && !d.habilitada) Object.assign(d, { habilitada: true, estado: op.operacaoAtiva ? 'INICIANDO' : 'PAUSADO', detalheEstado: a.detalheEstado });
      registrarAtividade(e, { corretorId, tipo: habilitada ? 'AUTOMACAO_ATIVADA' : 'AUTOMACAO_PAUSADA', titulo: habilitada ? 'Automação ativada' : 'Automação pausada pelo usuário', descricao: a.nome, gravidade: habilitada ? 'INFO' : 'AVISO', origem: 'USUARIO', usuario: u.nome, tecnico: false });
      return painel(e, corretorId);
    });
    if (habilitada) agendarAtivacao(corretorId, chave === 'aceite_automatico' ? [chave, 'monitoramento_portal', 'manter_online'] : [chave]);
    emitir({ tipo: 'automacao', corretorId });
    return r;
  },
  async comandoOperacao(corretorId, comando) {
    await espera(350);
    const u = exigirAdmin();
    const ligar = comando === 'start' || comando === 'resume' || comando === 'restart';
    const r = mutar((e) => {
      const op = e.operacoes[corretorId]!;
      op.operacaoAtiva = ligar;
      op.pausadaAte = null;
      if (comando === 'restart') op.reinicios += 1;
      for (const a of op.automacoes) {
        if (!a.habilitada) continue;
        a.estado = ligar ? 'INICIANDO' : 'PAUSADO';
        a.detalheEstado = ligar ? 'Iniciando (simulação)…' : 'Operação pausada pelo administrador';
      }
      const titulo = { start: 'Operação iniciada', resume: 'Operação retomada', restart: 'Automações reiniciadas', stop: 'Todas as automações pausadas', pause: 'Todas as automações pausadas' }[comando];
      registrarAtividade(e, { corretorId, tipo: ligar ? 'ROBO_INICIADO' : 'AUTOMACAO_PAUSADA', titulo, descricao: null, gravidade: ligar ? 'INFO' : 'AVISO', origem: 'USUARIO', usuario: u.nome, tecnico: false });
      return painel(e, corretorId);
    });
    if (ligar) agendarAtivacao(corretorId, r.automacoes.map((a) => a.chave), 1800);
    emitir({ tipo: 'automacao', corretorId });
    return r;
  },
  async testarAutomacao(corretorId, chave) {
    exigirAdmin();
    await espera(1100);
    const a = carregar().operacoes[corretorId]!.automacoes.find((x) => x.chave === chave)!;
    return { ok: true, mensagem: `${a.nome}: teste concluído (simulação — nenhuma ação real foi executada).` };
  },
  async diagnostico(corretorId) {
    exigirAdmin();
    await espera(1400);
    const op = carregar().operacoes[corretorId]!;
    return [
      { nome: 'Banco de dados', ok: true, nivel: 'OK', detalhe: 'Simulado: dados guardados neste navegador' },
      { nome: 'Portal GO', ok: op.conexoes.portal.estado === 'CONECTADO', nivel: op.conexoes.portal.estado === 'CONECTADO' ? 'OK' : 'AVISO', detalhe: op.conexoes.portal.detalhe },
      { nome: 'WhatsApp', ok: op.conexoes.whatsapp.configurado, nivel: op.conexoes.whatsapp.configurado ? 'OK' : 'AVISO', detalhe: op.conexoes.whatsapp.detalhe },
      { nome: 'Telegram', ok: op.conexoes.telegram.configurado, nivel: op.conexoes.telegram.configurado ? 'OK' : 'AVISO', detalhe: op.conexoes.telegram.detalhe },
      { nome: 'Horário de funcionamento', ok: !foraDoHorario(op), nivel: foraDoHorario(op) ? 'AVISO' : 'OK', detalhe: foraDoHorario(op) ? 'Fora do horário programado' : 'Dentro do horário programado' },
      { nome: 'Heartbeat do robô', ok: true, nivel: 'OK', detalhe: 'Último sinal há 12 s' },
    ];
  },

  async horarios(corretorId) {
    await espera(120);
    exigirAdmin();
    const op = carregar().operacoes[corretorId]!;
    return { ...op.horarios, foraDoHorario: foraDoHorario(op), proximaMudanca: null } satisfies Horarios;
  },
  async salvarHorarios(corretorId, dados) {
    await espera(350);
    const u = exigirAdmin();
    const r = mutar((e) => {
      const op = e.operacoes[corretorId]!;
      op.horarios = structuredClone(dados);
      op.pausadaAte = dados.pausadoAte;
      registrarAtividade(e, { corretorId, tipo: 'CONFIGURACAO', titulo: 'Horário de funcionamento alterado', descricao: null, gravidade: 'INFO', origem: 'USUARIO', usuario: u.nome, tecnico: true });
      return { ...op.horarios, foraDoHorario: foraDoHorario(op), proximaMudanca: null };
    });
    emitir({ tipo: 'automacao', corretorId });
    return r;
  },

  async conexoes(corretorId) {
    await espera(150);
    exigirAdmin();
    return structuredClone(carregar().operacoes[corretorId]!.conexoes);
  },
  async comandoPortal(corretorId, comando) {
    exigirAdmin();
    await espera(comando === 'testar' ? 1500 : 900);
    mutar((e) => {
      const p = e.operacoes[corretorId]!.conexoes.portal;
      if (comando === 'desconectar') Object.assign(p, { estado: 'DESCONECTADO', sessao: 'INEXISTENTE', presenca: 'OFFLINE', detalhe: 'Sessão encerrada pelo administrador (simulação)' });
      else if (p.credenciaisConfiguradas) Object.assign(p, { estado: 'CONECTADO', sessao: 'ATIVA', presenca: 'ONLINE', ultimoLoginEm: comando === 'testar' ? p.ultimoLoginEm : agoraIso(), ultimaVerificacaoEm: agoraIso(), detalhe: 'Sessão ativa e monitorando (simulação)' });
    });
    emitir({ tipo: 'conexao', corretorId });
    const p = carregar().operacoes[corretorId]!.conexoes.portal;
    if (!p.credenciaisConfiguradas && comando !== 'desconectar') return { ok: false, mensagem: 'Cadastre as credenciais do Portal GO antes de conectar.' };
    return { ok: true, mensagem: { conectar: 'Portal conectado (simulação).', reconectar: 'Portal reconectado (simulação).', desconectar: 'Portal desconectado (simulação).', testar: 'Conexão com o portal funcionando (simulação).' }[comando] };
  },
  async salvarCredenciaisPortal(corretorId, dados) {
    await espera(400);
    exigirAdmin();
    mutar((e) => Object.assign(e.operacoes[corretorId]!.conexoes.portal, { credenciaisConfiguradas: true, conta: dados.usuario, estado: 'DESCONECTADO', detalhe: 'Credenciais salvas. Clique em conectar.' }));
    emitir({ tipo: 'conexao', corretorId });
    return this.conexoes(corretorId);
  },
  async salvarWhatsapp(corretorId, dados) {
    await espera(400);
    exigirAdmin();
    const conta = { numero: '+55 71 99876-5400', nomeConta: 'Conta de demonstração', detalhe: 'Configuração salva (simulação)' };
    mutar((e) =>
      Object.assign(e.operacoes[corretorId]!.conexoes.whatsapp, {
        provedor: dados.provedor,
        configurado: true,
        estado: 'CONECTADO',
        ...(dados.provedor === 'meta' ? { ...conta, phoneNumberId: dados.phoneNumberId, wabaId: dados.wabaId, modeloPadrao: dados.modeloPadrao ?? null } : {}),
        ...(dados.provedor === '360dialog' ? { ...conta, phoneNumberId360: dados.phoneNumberId ?? null } : {}),
        ...(dados.provedor === 'baileys' ? { estado: zapDemo(e, corretorId).conexao, numero: zapDemo(e, corretorId).numero, nomeConta: zapDemo(e, corretorId).nome, detalhe: 'WhatsApp da corretora (simulação). Modo de teste: nada sai sozinho para clientes.' } : {}),
        ...(dados.provedor === 'assistido' ? { numero: null, nomeConta: null, detalhe: 'Envio assistido: a mensagem vai pronta e a corretora envia do próprio celular (simulação).' } : {}),
      }),
    );
    emitir({ tipo: 'conexao', corretorId });
    return this.conexoes(corretorId);
  },
  async comandoWhatsapp(corretorId, comando) {
    exigirAdmin();
    await espera(1000);
    if (comando === 'desconectar') mutar((e) => Object.assign(e.operacoes[corretorId]!.conexoes.whatsapp, { estado: 'DESCONECTADO', detalhe: 'Desconectado pelo administrador (simulação)' }));
    if (comando === 'reconectar') mutar((e) => Object.assign(e.operacoes[corretorId]!.conexoes.whatsapp, { estado: 'CONECTADO', detalhe: 'Reconectado (simulação)' }));
    emitir({ tipo: 'conexao', corretorId });
    return { ok: true, mensagem: comando === 'testar' ? 'Credenciais válidas e número ativo (simulação).' : comando === 'desconectar' ? 'WhatsApp desconectado (simulação).' : 'WhatsApp reconectado (simulação).' };
  },
  async mensagemTesteWhatsapp(_c, telefone) {
    exigirAdmin();
    await espera(1200);
    return { ok: true, mensagem: `Envio SIMULADO para ${telefone}. No modo demonstração nenhuma mensagem é enviada.` };
  },
  async mensagensWhatsapp(corretorId) {
    await espera();
    exigirAdmin();
    return carregar()
      .leads.filter((l) => l.corretorId === corretorId && l.mensagem)
      .sort((a, b) => b.recebidoEm.localeCompare(a.recebidoEm))
      .slice(0, 30)
      .map((l) => ({ id: l.id, telefone: l.telefone ?? '', clienteNome: l.nome, conteudo: [l.mensagem!.texto, l.mensagem!.segunda?.texto].filter(Boolean).join('\n\n'), status: l.statusMensagem, criadaEm: l.mensagem!.preparadaEm ?? l.recebidoEm, enviadaEm: l.mensagem!.enviadaEm, erro: l.mensagem!.erro }));
  },
  async whatsapp(corretorId) {
    await espera(80);
    return situacaoZap(escopo(corretorId));
  },
  async parearWhatsapp(dados, corretorId) {
    await espera(600);
    const id = escopo(corretorId);
    if (zapDemo(carregar(), id).vinculado) throw new ApiError('O WhatsApp já está conectado. Desconecte antes de trocar de número.', 409);
    const iniciadoEm = agoraIso();
    mudarZap(id, { pareamento: { modo: dados.modo, qr: dados.modo === 'qr' ? 'DEMONSTRAÇÃO: este código não conecta nenhum WhatsApp' : null, codigo: dados.modo === 'codigo' ? 'DEM0TEST' : null, finalizando: false, iniciadoEm } });
    setTimeout(() => {
      if (zapDemo(carregar(), id).pareamento?.iniciadoEm !== iniciadoEm) return; // cancelado
      mudarZap(id, { pareamento: null, conexao: 'CONECTADO', vinculado: true, numero: dados.telefone ?? '+5571998765400', nome: 'Conta de demonstração', conectadaEm: agoraIso(), ultimaConexaoEm: agoraIso() });
    }, ESPERA_PAREAR);
    return situacaoZap(id);
  },
  async cancelarPareamentoWhatsapp(corretorId) {
    const id = escopo(corretorId);
    mudarZap(id, { pareamento: null });
    return situacaoZap(id);
  },
  async reconectarWhatsapp(corretorId) {
    await espera(500);
    const id = escopo(corretorId);
    if (!zapDemo(carregar(), id).vinculado) throw new ApiError('Não há sessão guardada. Conecte com o QR Code ou com o código.', 409);
    mudarZap(id, { conexao: 'CONECTADO', ultimaConexaoEm: agoraIso() });
    return situacaoZap(id);
  },
  async desconectarWhatsapp(corretorId) {
    await espera(500);
    const id = escopo(corretorId);
    mudarZap(id, { conexao: 'NAO_CONFIGURADO', vinculado: false, numero: null, nome: null, conectadaEm: null, pareamento: null });
    return { ...situacaoZap(id), aviso: null };
  },
  async previaTesteWhatsapp(corretorId) {
    await espera();
    exigirAdmin();
    return previaZap(escopo(corretorId));
  },
  async enviarTesteWhatsapp(assinatura, corretorId) {
    await espera(900);
    exigirAdmin();
    const id = escopo(corretorId);
    const p = previaZap(id);
    if (!p.pronto) throw new ApiError(p.impedimentos[0]!, 409);
    if (p.assinatura !== assinatura) throw new ApiError('A mensagem mudou desde a prévia. Confira a nova prévia antes de enviar.', 409);
    const em = agoraIso();
    const teste = { status: 'ENVIADA' as const, em, erro: null, destinatario: NUMERO_TESTE, referencia: p.referencia?.mdvop ?? null, enviadaEm: em, entregueEm: null, lidaEm: null, proprioNumero: false, segunda: p.segunda ? ('ENVIADA' as const) : null };
    mudarZap(id, { ultimoTeste: teste });
    setTimeout(() => {
      const t = zapDemo(carregar(), id).ultimoTeste;
      if (t?.em === em) mudarZap(id, { ultimoTeste: { ...t, status: 'ENTREGUE', entregueEm: agoraIso() } });
    }, 1_500);
    return { ok: true, status: 'ENVIADA', mensagem: 'Envio SIMULADO: na demonstração nenhuma mensagem sai.' };
  },
  async whatsappCorretoras() {
    await espera(80);
    exigirAdmin();
    return carregar().corretores.map((c) => {
      const { corretorId, estado, numero, motivo, modo, ultimaConexaoEm, desconectadaEm } = situacaoZap(c.id);
      return { corretorId, corretorNome: c.nome, estado, numero, motivo, modo, ultimaConexaoEm, desconectadaEm };
    });
  },
  async definirModoWhatsapp(corretorId, dados) {
    await espera(300);
    exigirAdmin();
    if (dados.modo === 'PRODUCAO' && !dados.consentimento) throw new ApiError('Confirme que os clientes contatados pediram informações e autorizaram o contato.', 400);
    mudarZap(corretorId, { producaoDesde: dados.modo === 'PRODUCAO' ? agoraIso() : null });
    return situacaoZap(corretorId);
  },
  async definirLimiteWhatsapp(corretorId, limite) {
    await espera(200);
    exigirAdmin();
    mudarZap(corretorId, { limiteDiario: limite });
    return situacaoZap(corretorId);
  },
  async salvarTelegram(corretorId, dados) {
    await espera(350);
    exigirAdmin();
    const r = mutar((e) => {
      const t = e.operacoes[corretorId]!.conexoes.telegram;
      Object.assign(t, { chatId: dados.chatId, ativo: dados.ativo, eventos: dados.eventos, configurado: true, estado: 'CONECTADO', nomeBot: t.nomeBot ?? 'DioneAvisosBot', detalhe: 'Configuração salva (simulação)' });
      return structuredClone(t);
    });
    emitir({ tipo: 'conexao', corretorId });
    return r;
  },
  async comandoTelegram(_c, comando) {
    exigirAdmin();
    await espera(1000);
    return { ok: true, mensagem: comando === 'testar' ? 'Bot respondeu corretamente (simulação).' : 'Notificação de teste SIMULADA — nada foi enviado ao Telegram.' };
  },

  async modelos(corretorId) {
    await espera();
    exigirAdmin();
    const cid = escopo(corretorId);
    return structuredClone(carregar().modelos[cid] ?? []).map(comPadroes);
  },
  async salvarModelo(corretorId, dados, id) {
    await espera(300);
    exigirAdmin();
    corretorId = escopo(corretorId);
    const u = sessaoAtual().usuario;
    const r = mutar((e) => {
      const lista = (e.modelos[corretorId] ??= []);
      const emp = e.empreendimentos.find((x) => x.id === dados.empreendimentoId);
      const antes = lista.find((m) => m.id === id);
      // Mesma regra do servidor: texto novo de um modelo aprovado vira versão em edição; a aprovada segue em uso.
      const outroTexto = (m: Pick<ModeloEntrada, 'corpo' | 'segundaMensagem'>) => m.corpo !== dados.corpo || (m.segundaMensagem ?? null) !== (dados.segundaMensagem ?? null);
      if (antes && antes.statusMeta === 'APROVADO' && (outroTexto(antes) || antes.edicao)) {
        const mudou = antes.edicao ? outroTexto(antes.edicao) : true;
        const status = dados.statusMeta === 'APROVADO' && mudou ? 'RASCUNHO' : dados.statusMeta;
        const m: ModeloMensagem =
          status === 'APROVADO'
            ? { ...comPadroes(antes), ...dados, versao: (antes.versao ?? 1) + 1, edicao: null, empreendimentoNome: emp?.nome ?? null, atualizadoEm: agoraIso() }
            : { ...comPadroes(antes), nome: dados.nome, ativo: dados.ativo, comImagens: dados.comImagens, edicao: { corpo: dados.corpo, segundaMensagem: dados.segundaMensagem, statusMeta: status, nomeTemplateMeta: dados.nomeTemplateMeta, atualizadoEm: agoraIso() }, atualizadoEm: agoraIso() };
        lista[lista.indexOf(antes)] = m;
        return structuredClone(m);
      }
      const base: ModeloMensagem = { id: id ?? proximoId(e, 'mod'), versao: antes?.versao ?? 1, edicao: null, ...dados, empreendimentoNome: emp?.nome ?? null, atualizadoEm: agoraIso() };
      const i = lista.findIndex((m) => m.id === id);
      if (i >= 0) lista[i] = base;
      else lista.push(base);
      registrarAtividade(e, { corretorId, tipo: 'CONFIGURACAO', titulo: 'Modelo de mensagem salvo', descricao: dados.nome, gravidade: 'INFO', origem: 'USUARIO', usuario: u.nome, tecnico: true });
      return base;
    });
    return r;
  },
  async definirModeloPadrao(corretorId, id) {
    await espera(250);
    exigirAdmin();
    corretorId = escopo(corretorId);
    return mutar((e) => {
      const lista = e.modelos[corretorId] ?? [];
      lista.forEach((m) => {
        if (m.escopo === 'PADRAO' && m.id !== id) m.escopo = /\{(empreendimento|informacoes|link_empreendimento)\}/.test(`${m.corpo}${m.segundaMensagem ?? ''}`) ? 'RESERVA' : 'GENERICA';
      });
      const m = lista.find((x) => x.id === id);
      if (m) m.escopo = 'PADRAO';
      return structuredClone(lista).map(comPadroes);
    });
  },
  async duplicarModelo(corretorId, id) {
    await espera(200);
    exigirAdmin();
    corretorId = escopo(corretorId);
    return mutar((e) => {
      const lista = e.modelos[corretorId] ?? [];
      const m = lista.find((x) => x.id === id);
      if (!m) throw new ApiError('Modelo não encontrado.', 404);
      let nome = `${m.nome} (cópia)`;
      for (let i = 2; lista.some((x) => x.nome === nome); i++) nome = `${m.nome} (cópia ${i})`;
      const c: ModeloMensagem = { ...comPadroes(m), id: proximoId(e, 'mod'), nome, corpo: m.edicao?.corpo ?? m.corpo, segundaMensagem: (m.edicao ?? m).segundaMensagem ?? null, escopo: m.escopo === 'PADRAO' ? 'RESERVA' : m.escopo, statusMeta: 'RASCUNHO', nomeTemplateMeta: null, ativo: false, versao: 1, edicao: null, atualizadoEm: agoraIso() };
      lista.push(c);
      return structuredClone(c);
    });
  },
  async excluirModelo(corretorId, id) {
    await espera(200);
    exigirAdmin();
    corretorId = escopo(corretorId);
    return mutar((e) => {
      const lista = e.modelos[corretorId] ?? [];
      const m = lista.find((x) => x.id === id);
      if (!m) throw new ApiError('Modelo não encontrado.', 404);
      if (m.escopo === 'PADRAO') throw new ApiError('Defina outro modelo como padrão antes de excluir este.', 400);
      lista.splice(lista.indexOf(m), 1);
      return structuredClone(lista).map(comPadroes);
    });
  },
  async descartarEdicaoModelo(corretorId, id) {
    exigirAdmin();
    corretorId = escopo(corretorId);
    return mutar((e) => {
      const m = (e.modelos[corretorId] ?? []).find((x) => x.id === id);
      if (!m) throw new ApiError('Modelo não encontrado.', 404);
      m.edicao = null;
      return structuredClone(comPadroes(m));
    });
  },
  async sincronizarModeloMeta() {
    await espera(400);
    throw new ApiError('Demonstração: não há conta da Meta conectada. Nada foi consultado.', 409);
  },

  async aceite(corretorId) {
    await espera(80);
    return aceiteDemo(carregar(), escopo(corretorId));
  },
  async definirModoAceite(modo, corretorId) {
    await espera(250);
    const cid = escopo(corretorId);
    const r = mutar((e) => {
      const a = ((e.aceite ??= {})[cid] ??= { modo: 'ATIVADO_24H', plantoes: [] });
      a.modo = modo;
      return aceiteDemo(e, cid);
    });
    emitir({ tipo: 'automacao', corretorId: cid });
    return r;
  },
  async criarPlantao(d, corretorId) {
    await espera(200);
    const cid = escopo(corretorId);
    return mutar((e) => {
      const a = ((e.aceite ??= {})[cid] ??= { modo: 'ATIVADO_24H', plantoes: [] });
      const p = periodoDemo(d);
      if (a.plantoes.some((x) => x.inicio < p.fim && x.fim > p.inicio)) throw new ApiError('Já existe um plantão nesse horário.', 409);
      a.plantoes.push({ id: proximoId(e, 'plt'), ...p, observacao: d.observacao?.trim() || null });
      return aceiteDemo(e, cid);
    });
  },
  async editarPlantao(id, d, corretorId) {
    await espera(200);
    const cid = escopo(corretorId);
    return mutar((e) => {
      const a = e.aceite?.[cid];
      const x = a?.plantoes.find((p) => p.id === id);
      if (!a || !x) throw new ApiError('Plantão não encontrado.', 404);
      const p = periodoDemo(d);
      if (a.plantoes.some((y) => y.id !== id && y.inicio < p.fim && y.fim > p.inicio)) throw new ApiError('Já existe um plantão nesse horário.', 409);
      Object.assign(x, p, { observacao: d.observacao?.trim() || null });
      return aceiteDemo(e, cid);
    });
  },
  async removerPlantao(id, corretorId) {
    await espera(150);
    const cid = escopo(corretorId);
    return mutar((e) => {
      const a = e.aceite?.[cid];
      if (!a?.plantoes.some((p) => p.id === id)) throw new ApiError('Plantão não encontrado.', 404);
      a.plantoes = a.plantoes.filter((p) => p.id !== id);
      return aceiteDemo(e, cid);
    });
  },
  async previaModelo(corretorId, corpo, contexto) {
    await espera(120);
    exigirAdmin();
    const e = carregar();
    const c = e.corretores.find((x) => x.id === corretorId);
    const emp = baseEmpreendimento(contexto.empreendimentoId);
    const empAprovado = e.empreendimentos.find((x) => x.id === contexto.empreendimentoId)?.status === 'APROVADO';
    const nome = contexto.nomeCliente || 'Mariana Souza';
    const valores: Record<string, string | null> = {
      saudacao: saudacaoDe(new Date()),
      primeiro_nome: nome.split(' ')[0]!,
      nome_cliente: nome,
      nome_corretor: c?.nome ?? 'Corretora',
      ...(empAprovado ? valoresEmpreendimento(emp) : { empreendimento: null, localizacao: null, metragem: null, quartos: null, diferenciais: null, informacoes: null }),
    };
    const empDemo = e.empreendimentos.find((x) => x.id === contexto.empreendimentoId);
    valores.link_empreendimento = empAprovado ? (empDemo?.linkSite ?? null) : null;
    valores.descricao_whatsapp = empAprovado ? (empDemo?.descricaoWhatsapp ?? null) : null;
    const { texto, faltando } = preencher(corpo, valores);
    const segunda = contexto.segundaMensagem ? preencher(contexto.segundaMensagem, valores) : null;
    const imgs = contexto.comImagens && contexto.empreendimentoId ? (e.imagensEmp?.[contexto.empreendimentoId] ?? []).filter((i) => i.enviarWhatsapp) : [];
    return {
      texto,
      segunda: segunda && !segunda.faltando.length ? segunda.texto : null,
      faltandoSegunda: segunda?.faltando ?? [],
      variaveis: Object.fromEntries(Object.entries(valores).map(([k, v]) => [k, v ?? ''])),
      faltando,
      imagens: imgs.sort((a, b) => Number(b.principal) - Number(a.principal) || a.ordem - b.ordem).map((i) => i.url),
      link: valores.link_empreendimento,
      pendencias: [...(empAprovado && `${corpo}${contexto.segundaMensagem ?? ''}`.includes('{link_empreendimento}') && !valores.link_empreendimento ? ['link do site'] : []), ...(empAprovado && contexto.comImagens && !imgs.length ? ['imagens para o WhatsApp'] : [])],
    };
  },

  async atividades(f) {
    await espera();
    const { usuario } = sessaoAtual();
    let xs = carregar().atividades;
    if (usuario.papel === 'CORRETOR') xs = xs.filter((a) => a.corretorId === usuario.corretorId && !a.tecnico);
    else if (f.corretorId) xs = xs.filter((a) => a.corretorId === f.corretorId || a.corretorId === null);
    if (f.tipo) xs = xs.filter((a) => a.tipo === f.tipo);
    if (f.gravidade) xs = xs.filter((a) => a.gravidade === f.gravidade);
    if (f.inicio) xs = xs.filter((a) => dataLocal(a.ocorridoEm) >= f.inicio!);
    if (f.fim) xs = xs.filter((a) => dataLocal(a.ocorridoEm) <= f.fim!);
    if (f.tecnico === false) xs = xs.filter((a) => !a.tecnico);
    return xs.slice(0, f.limite ?? 200);
  },
  async logsTecnicos(f) {
    await espera();
    exigirAdmin();
    const e = carregar();
    const nome = f.corretorId ? e.corretores.find((c) => c.id === f.corretorId)?.nome : null;
    return e.logs.filter((l) => (!nome || l.corretorNome === nome) && (!f.nivel || l.nivel === f.nivel) && (!f.busca || l.mensagem.toLowerCase().includes(f.busca.toLowerCase())));
  },
  async monitoramento() {
    await espera();
    exigirAdmin();
    const e = carregar();
    return e.corretores.map((c) => {
      const op = e.operacoes[c.id]!;
      const mon = op.automacoes.find((a) => a.chave === 'monitoramento_portal')!;
      return {
        corretorId: c.id, corretorNome: c.nome, estadoRobo: op.operacaoAtiva ? mon.estado : 'PAUSADO', detalhe: op.operacaoAtiva ? mon.detalheEstado : 'Operação pausada', instancia: 'demo-navegador',
        ultimoHeartbeatEm: agoraMenos(12_000), iniciadoEm: op.iniciadoEm, memoriaMb: 160 + c.nome.length * 3, reinicios: op.reinicios, ultimoErro: mon.ultimoErro,
        heartbeats: Array.from({ length: 30 }, (_, i) => ({ em: agoraMenos((30 - i) * 60_000), ok: !(c.id !== ID_ADMIN && i === 11 && op.reinicios > 0) })),
      };
    });
  },
  async sistema() {
    await espera();
    exigirAdmin();
    return { versao: '1.0.0', ambiente: 'demonstração', instancia: 'demo-navegador', iniciadoEm: carregar().geradoEm, bancoConectado: false, acoesReaisPortal: false, envioRealWhatsapp: false, armazenamentoBooks: 'Simulado no navegador', fusoPadrao: 'America/Bahia' };
  },
  async usuarios() {
    await espera();
    exigirAdmin();
    const e = carregar();
    return e.usuarios.map((u) => ({ id: u.id, nome: u.nome, email: u.email, papel: u.papel, ativo: u.ativo, corretorNome: e.corretores.find((c) => c.id === u.corretorId)?.nome ?? null, ultimoAcessoEm: u.ultimoAcessoEm }));
  },
  async criarAdmin(dados) {
    await espera(400);
    exigirAdmin();
    const senhaInicial = 'Demo-' + Math.random().toString(36).slice(2, 8);
    const usuario = mutar((e) => {
      if (e.usuarios.some((x) => x.email === dados.email.toLowerCase())) throw new ApiError('Já existe um usuário com este e-mail.', 409);
      const u = { id: proximoId(e, 'usuario'), nome: dados.nome, email: dados.email.toLowerCase(), senha: senhaInicial, papel: 'ADMIN' as const, corretorId: null, ativo: true, ultimoAcessoEm: null };
      e.usuarios.push(u);
      return { id: u.id, nome: u.nome, email: u.email, papel: u.papel, ativo: true, corretorNome: null, ultimoAcessoEm: null };
    });
    return { usuario, senhaInicial };
  },
  async alternarUsuario(id, ativo) {
    await espera(250);
    const eu = exigirAdmin();
    if (eu.id === id && !ativo) throw new ApiError('Você não pode desativar o próprio acesso.', 400);
    return mutar((e) => {
      const u = e.usuarios.find((x) => x.id === id)!;
      u.ativo = ativo;
      return { id: u.id, nome: u.nome, email: u.email, papel: u.papel, ativo: u.ativo, corretorNome: e.corretores.find((c) => c.id === u.corretorId)?.nome ?? null, ultimoAcessoEm: u.ultimoAcessoEm };
    });
  },

  async notificacoes() {
    await espera(80);
    const { usuario } = sessaoAtual();
    return (carregar().notificacoes[usuario.id] ?? []).slice(0, 30);
  },
  async marcarNotificacoesLidas(ids) {
    const { usuario } = sessaoAtual();
    mutar((e) => (e.notificacoes[usuario.id] ?? []).forEach((n) => (!ids || ids.includes(n.id)) && (n.lida = true)));
  },

  assinar(fn) {
    ouvintes.add(fn);
    return () => ouvintes.delete(fn);
  },

  /** "Simular novo lead": percorre as 10 etapas do fluxo com pequenos intervalos. */
  async simularNovoLead(aoEtapa) {
    exigirAdmin();
    const e0 = carregar();
    const corretorId = e0.corretores[0]!.id;
    const corretorNome = e0.corretores[0]!.nome;
    const nome = NOMES_SIMULACAO[Math.floor(Math.random() * NOMES_SIMULACAO.length)]!;
    const aprovados = EMPREENDIMENTOS_DEMO.filter((x) => x.status === 'APROVADO');
    const emp = aprovados[Math.floor(Math.random() * aprovados.length)]!;
    const telefone = `+55719${Math.floor(8100 + Math.random() * 1800)}${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
    const recebido = new Date();
    const leadId = `lead-sim-${recebido.getTime().toString(36)}`;
    const reacao = 7 + Math.floor(Math.random() * 9);
    const passo = async (n: number, titulo: string, fn?: (e: DemoEstado) => void, gravidade: 'INFO' | 'SUCESSO' = 'INFO', descricao?: string) => {
      await espera(n === 1 ? 300 : 1100);
      mutar((e) => {
        fn?.(e);
        registrarAtividade(e, { corretorId, tipo: `SIMULACAO_${n}`, titulo, descricao: descricao ?? `${nome} — ${emp.nome}`, gravidade, origem: 'ROBO', usuario: null, tecnico: false });
      });
      aoEtapa?.(n, titulo);
      emitir({ tipo: n === 10 ? 'notificacao' : 'lead', corretorId, etapaSimulacao: n, titulo, mensagem: `${nome} · ${emp.nome}` });
    };
    const lead = (e: DemoEstado) => e.leads.find((l) => l.id === leadId)!;
    const hist = (e: DemoEstado, descricao: string, tipo: 'SISTEMA' | 'MENSAGEM' = 'SISTEMA') => lead(e).historico.unshift({ id: proximoId(e, 'int'), tipo, descricao, autor: 'Robô', ocorridoEm: agoraIso() });

    await passo(1, 'Nova oportunidade identificada', undefined, 'INFO', `Portal GO · ${emp.nome}`);
    await passo(2, 'Lead aceito', undefined, 'SUCESSO', `Aceito automaticamente em ${reacao} s`);
    await passo(3, 'Informações do cliente capturadas', undefined, 'INFO', `${nome} · telefone e e-mail lidos da ficha`);
    await passo(4, 'Cliente cadastrado', (e) => {
      e.leads.unshift({
        id: leadId, corretorId, nome, telefone, email: null, empreendimentoId: null, empreendimentoNome: null, origem: ORIGENS[Math.floor(Math.random() * ORIGENS.length)]!,
        mdvop: `MDVOP-${Math.floor(500000 + Math.random() * 99999)}`, recebidoEm: recebido.toISOString(), aceitoEm: new Date(recebido.getTime() + reacao * 1000).toISOString(), tempoReacaoSeg: reacao,
        etapa: 'NOVO', statusMensagem: 'SEM_MENSAGEM', respostas: 0, conversa: [], observacoes: null, proximoRetornoEm: null, cadastroManual: false, campanha: 'Campanha digital', mensagem: null,
        historico: [
          { id: proximoId(e, 'int'), tipo: 'SISTEMA', descricao: 'Oportunidade identificada no Portal GO', autor: 'Robô', ocorridoEm: recebido.toISOString() },
          { id: proximoId(e, 'int'), tipo: 'SISTEMA', descricao: `Lead aceito automaticamente em ${reacao} s`, autor: 'Robô', ocorridoEm: new Date(recebido.getTime() + reacao * 1000).toISOString() },
        ].reverse() as LeadDetalhe['historico'],
      });
    }, 'SUCESSO');
    await passo(5, 'Empreendimento identificado', (e) => {
      Object.assign(lead(e), { empreendimentoId: emp.id, empreendimentoNome: emp.nome });
      hist(e, `Empreendimento identificado: ${emp.nome}`);
    });
    const { texto, segunda } = mensagemDemo({ nome, corretor: corretorNome, empId: emp.id, em: new Date() });
    await passo(6, 'Mensagem preparada', (e) => {
      Object.assign(lead(e), {
        statusMensagem: 'PREPARADA',
        mensagem: { texto, segunda: segunda && { texto: segunda, status: 'PREPARADA', enviadaEm: null, erro: null }, imagens: imagensExemplo(emp.id), status: 'PREPARADA', modelo: 'Boas-vindas com empreendimento', modeloAprovadoMeta: true, preparadaEm: agoraIso(), enviadaEm: null, entregueEm: null, lidaEm: null, erro: null },
      });
      hist(e, 'Mensagem de boas-vindas preparada', 'MENSAGEM');
    });
    await passo(7, 'Mensagem enviada (simulação)', (e) => {
      const l = lead(e);
      l.etapa = 'AGUARDANDO_CONTATO';
      registrarEnvioDemo(e, l, agoraIso(), imagensExemplo(emp.id));
      hist(e, 'Mensagem de boas-vindas enviada pelo WhatsApp (simulação)', 'MENSAGEM');
    }, 'SUCESSO');
    await passo(8, 'Indicadores atualizados', undefined, 'INFO', 'Painel da corretora atualizado');
    await passo(9, 'Histórico atualizado', (e) => hist(e, 'Ficha atualizada no GO CRM: Lead em tentativa de contato (simulação)'), 'INFO', 'Linha do tempo registrada');
    await passo(10, 'Corretora notificada', (e) => notificar(e, corretorId, 'Novo cliente recebido', `${nome} · ${emp.nome}`, 'SUCESSO'), 'SUCESSO');
  },

  async restaurar() {
    exigirAdmin();
    const atual = sessionStorage.getItem(CHAVE_SESSAO);
    salvar(gerarEstadoDemo());
    if (atual) sessionStorage.setItem(CHAVE_SESSAO, atual);
    emitir({ tipo: 'lead', corretorId: null, titulo: 'Dados de demonstração restaurados' });
  },
};

export type { Automacao };
