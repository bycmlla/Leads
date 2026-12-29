/**
 * Dados FICTÍCIOS do modo demonstração. Nada aqui vem do banco real nem é enviado a lugar algum.
 * Gerador determinístico: "Restaurar dados de demonstração" sempre recria o mesmo cenário
 * (com datas relativas ao momento da restauração).
 */
import type {
  Atividade, Automacao, ChaveAutomacao, Conexoes, EmpreendimentoDetalhe, Etapa, Horarios, Interacao, LeadDetalhe, LogTecnico,
  ImagemEmpreendimento, MensagemConversa, ModoAceite, ModeloMensagem, Notificacao, SituacaoWhatsapp, StatusMensagem,
} from '@/types';

export interface DemoCorretor {
  id: string;
  nome: string;
  email: string;
  telefone: string;
  status: 'ATIVO' | 'PAUSADO' | 'INATIVO';
  criadoEm: string;
  fusoHorario: string;
}

export interface DemoUsuario {
  id: string;
  nome: string;
  email: string;
  senha: string;
  papel: 'ADMIN' | 'CORRETOR';
  corretorId: string | null;
  ativo: boolean;
  ultimoAcessoEm: string | null;
}

export interface DemoOperacao {
  operacaoAtiva: boolean;
  pausadaAte: string | null;
  automacoes: Automacao[];
  horarios: Omit<Horarios, 'foraDoHorario' | 'proximaMudanca'>;
  conexoes: Conexoes;
  ultimoHeartbeatEm: string;
  iniciadoEm: string;
  reinicios: number;
}

export interface DemoEstado {
  versao: number;
  geradoEm: string;
  corretores: DemoCorretor[];
  usuarios: DemoUsuario[];
  leads: LeadDetalhe[];
  empreendimentos: EmpreendimentoDetalhe[];
  modelos: Record<string, ModeloMensagem[]>;
  operacoes: Record<string, DemoOperacao>;
  atividades: Atividade[];
  notificacoes: Record<string, Notificacao[]>;
  logs: LogTecnico[];
  sequencia: number;
  /** Aceite automático e plantões por corretora (opcional: estados antigos não têm). */
  aceite?: Record<string, { modo: ModoAceite; plantoes: { id: string; inicio: string; fim: string; observacao: string | null }[] }>;
  /** Imagens fictícias por empreendimento (nenhum arquivo real: só URLs de exemplo). */
  imagensEmp?: Record<string, ImagemEmpreendimento[]>;
  /** Pasta fictícia do Cloudinary: arquivo → empreendimento escolhido. */
  imagensPasta?: Record<string, string>;
  /** Conexão simulada do WhatsApp por corretora. */
  whatsapp?: Record<string, DemoWhatsapp>;
}

export type DemoWhatsapp = Pick<SituacaoWhatsapp, 'conexao' | 'numero' | 'nome' | 'vinculado' | 'conectadaEm' | 'ultimaConexaoEm' | 'producaoDesde' | 'limiteDiario' | 'pareamento' | 'ultimoTeste'>;

export const VERSAO_DEMO = 8;
export const ID_CORRETORA = 'demo-corretora-dione';
export const ID_ADMIN = 'demo-admin-codein';

/** Credenciais fictícias, usadas somente na demonstração local. */
export const ACESSOS_DEMO = [
  { papel: 'CORRETOR' as const, nome: 'Dione Menezes', email: 'dione@demo.dione', senha: 'Dione@2026!' },
  { papel: 'ADMIN' as const, nome: 'Administrador CodeIn', email: 'admin@demo.codein', senha: 'demo' },
];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOMES = [
  'Mariana Souza', 'Carlos Eduardo Lima', 'Fernanda Oliveira', 'Rafael Santos Costa', 'Juliana Mendes', 'Bruno Almeida', 'Patrícia Rocha',
  'Lucas Ferreira', 'Camila Barreto', 'Thiago Nascimento', 'Larissa Pimentel', 'André Carvalho', 'Beatriz Moura', 'Gustavo Teixeira',
  'Aline Batista', 'Rodrigo Pereira', 'Natália Cunha', 'Felipe Araújo', 'Vanessa Queiroz', 'Diego Matos', 'Renata Figueiredo',
  'Marcelo Viana', 'Isabela Freitas', 'Leonardo Sampaio', 'Tatiane Brito', 'Ricardo Bastos', 'Priscila Dantas', 'Eduardo Galvão',
  'Gabriela Lago', 'Vinícius Prado', 'Luana Cardoso', 'Henrique Pacheco', 'Débora Sales', 'Fábio Guimarães', 'Sabrina Reis',
  'Otávio Coelho', 'Carolina Tavares', 'Igor Monteiro', 'Letícia Andrade', 'Paulo Sérgio Neves',
];

const ORIGENS = ['Instagram', 'Facebook', 'Google', 'Site Moura Dubeux', 'Portal Zap', 'Indicação', 'Stand de vendas'];

interface BaseEmp {
  id: string;
  nome: string;
  bairro: string;
  cidade: string;
  estado: string;
  resumo: string;
  metragem: string;
  quartos: string;
  diferenciais: string[];
  status: EmpreendimentoDetalhe['status'];
}

const EMPREENDIMENTOS: BaseEmp[] = [
  { id: 'emp-mood-sol-bahia', nome: 'Mood Sol Bahia', bairro: 'Patamares', cidade: 'Salvador', estado: 'BA', resumo: 'apartamentos de 2 e 3 quartos, de 53 m² a 90 m², com piscina com raia, unidades garden e coworking', metragem: 'de 53 m² a 90 m²', quartos: '2 e 3 quartos', diferenciais: ['piscina com raia', 'coworking', 'unidades garden', 'academia'], status: 'APROVADO' },
  { id: 'emp-beach-class-rio-vermelho', nome: 'Beach Class Rio Vermelho', bairro: 'Rio Vermelho', cidade: 'Salvador', estado: 'BA', resumo: 'studios e apartamentos de 1 quarto, de 25 m² a 48 m², com rooftop, vista mar e coworking', metragem: 'de 25 m² a 48 m²', quartos: 'studios e 1 quarto', diferenciais: ['rooftop com vista mar', 'coworking', 'lavanderia'], status: 'APROVADO' },
  { id: 'emp-infinity-salvador', nome: 'Infinity Salvador', bairro: 'Horto Florestal', cidade: 'Salvador', estado: 'BA', resumo: 'apartamentos de 4 suítes, de 180 m² a 220 m², com piscina aquecida e espaço gourmet', metragem: 'de 180 m² a 220 m²', quartos: '4 suítes', diferenciais: ['piscina aquecida', 'espaço gourmet', 'salão de festas'], status: 'APROVADO' },
  { id: 'emp-mood-costa-azul', nome: 'Mood Costa Azul', bairro: 'Costa Azul', cidade: 'Salvador', estado: 'BA', resumo: 'apartamentos de 2 e 3 quartos, de 55 m² a 82 m², com piscina, playground e academia', metragem: 'de 55 m² a 82 m²', quartos: '2 e 3 quartos', diferenciais: ['piscina', 'playground', 'academia'], status: 'APROVADO' },
  { id: 'emp-poeme-horto', nome: 'Poème Horto', bairro: 'Horto Florestal', cidade: 'Salvador', estado: 'BA', resumo: 'apartamentos de 173 m² a 204 m², com piscina com raia, espaço gourmet e salão de festas', metragem: 'de 173 m² a 204 m²', quartos: '3 e 4 suítes', diferenciais: ['piscina com raia', 'espaço gourmet', 'salão de festas'], status: 'APROVADO' },
  { id: 'emp-beach-class-bahia', nome: 'Beach Class Bahia', bairro: 'Ondina', cidade: 'Salvador', estado: 'BA', resumo: 'studios e apartamentos de 2 quartos, de 25 m² a 68 m², com rooftop, coworking e academia', metragem: 'de 25 m² a 68 m²', quartos: 'studios e 2 quartos', diferenciais: ['rooftop', 'coworking', 'academia'], status: 'APROVADO' },
  { id: 'emp-salvador-220', nome: 'Salvador 220', bairro: 'Comércio', cidade: 'Salvador', estado: 'BA', resumo: 'studios e lofts em retrofit histórico, de 28 m² a 61 m², com rooftop e coworking', metragem: 'de 28 m² a 61 m²', quartos: 'studios e lofts', diferenciais: ['rooftop', 'coworking', 'retrofit histórico'], status: 'AGUARDANDO_REVISAO' },
  { id: 'emp-elleve-horto', nome: 'Elleve Horto', bairro: 'Horto Florestal', cidade: 'Salvador', estado: 'BA', resumo: 'apartamentos de 3 suítes, de 130 m² a 150 m², com piscina e quadra de beach tennis', metragem: 'de 130 m² a 150 m²', quartos: '3 suítes', diferenciais: ['piscina', 'beach tennis', 'pet place'], status: 'APROVADO' },
];

/** Desenho no lugar da foto: a demonstração não usa imagens reais. */
const desenho = (cor: string, janelas: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 160 105"><rect width="160" height="105" fill="#f3e8d8"/><path d="M20 105V45h45v60M75 105V18h65v87" fill="${cor}"/><path d="${janelas}" fill="#f3e8d8"/></svg>`)}`;
/** Duas imagens por empreendimento aprovado. O Poème Horto fica sem, para mostrar o aviso. */
export const imagensExemplo = (empreendimentoId: string): string[] =>
  EMPREENDIMENTOS.some((e) => e.id === empreendimentoId && e.status === 'APROVADO') && empreendimentoId !== 'emp-poeme-horto'
    ? [desenho('#650d27', 'M84 28h12v10H84zM102 28h12v10h-12zM120 28h12v10h-12zM84 46h12v10H84zM102 46h12v10h-12zM120 46h12v10h-12z'), desenho('#967046', 'M28 55h10v10H28zM46 55h10v10H46zM84 28h48v8H84zM84 44h48v8H84z')]
    : [];

export const AUTOMACOES_BASE: { chave: ChaveAutomacao; nome: string; descricao: string; testavel: boolean }[] = [
  { chave: 'monitoramento_portal', nome: 'Monitoramento do Portal GO', descricao: 'Fica de olho no Portal GO e percebe na hora quando chega uma nova oportunidade.', testavel: true },
  { chave: 'manter_online', nome: 'Manter status Online', descricao: 'Mantém a corretora como "Online" no portal para continuar recebendo leads da roleta.', testavel: false },
  { chave: 'aceite_automatico', nome: 'Aceite automático de leads', descricao: 'Aceita a oportunidade assim que ela chega, antes que expire ou vá para outra pessoa.', testavel: false },
  { chave: 'captura_dados', nome: 'Captura dos dados do cliente', descricao: 'Lê nome, telefone, e-mail e empreendimento da ficha do cliente no portal.', testavel: true },
  { chave: 'armazenamento', nome: 'Armazenamento no banco de dados', descricao: 'Guarda cada cliente e cada acontecimento com segurança, sem duplicar.', testavel: true },
  { chave: 'identificacao_empreendimento', nome: 'Identificação do empreendimento', descricao: 'Reconhece o empreendimento de interesse e busca as informações aprovadas do book.', testavel: true },
  { chave: 'geracao_mensagens', nome: 'Geração de mensagens personalizadas', descricao: 'Monta a mensagem de boas-vindas com o nome do cliente e os destaques do empreendimento.', testavel: true },
  { chave: 'envio_whatsapp', nome: 'Envio automático pelo WhatsApp', descricao: 'Envia a mensagem de boas-vindas pelo WhatsApp oficial da corretora.', testavel: true },
  { chave: 'registro_portal', nome: 'Registro no GO CRM', descricao: 'Depois do envio pelo WhatsApp, muda a ficha para "Lead em tentativa de contato" e registra a anotação "Tentativa de contato". Nunca mexe em fases mais avançadas.', testavel: false },
  { chave: 'notificacoes_telegram', nome: 'Notificações pelo Telegram', descricao: 'Avisa a corretora no Telegram quando chega um cliente novo.', testavel: true },
  { chave: 'lembretes', nome: 'Lembretes de acompanhamento', descricao: 'Lembra dos retornos agendados para nenhum cliente ficar sem resposta.', testavel: false },
];

// Os mesmos textos do servidor (backend/src/servicos/mensagens.ts): apresentação e, em outra mensagem, o link.
const APRESENTACAO = 'Olá, {primeiro_nome}! {saudacao}, tudo bem? 😊\n\nSou {nome_corretor}, do comercial da Construtora Moura Dubeux.';
const MODELO_PADRAO = `${APRESENTACAO}\n\nRecebi seu cadastro de interesse no {empreendimento} e estou entrando em contato para te passar mais informações sobre o empreendimento.\n\n🏢 {informacoes}`;
const SEGUNDA_PADRAO = 'Confira mais detalhes do empreendimento 👇\n\n{link_empreendimento}';
const MODELO_GENERICO = `${APRESENTACAO}\n\nRecebi seu cadastro de interesse nos empreendimentos da Moura Dubeux e estou entrando em contato para te passar mais informações.`;
const INICIO_UNICA = 'Olá, {primeiro_nome}! Tudo bem? 😊\n\nRecebemos sua solicitação de informações sobre';
const FINAL_UNICA = 'A {nome_corretor}, especialista em vendas da Moura Dubeux, entrará em contato com você por aqui para apresentar as melhores opções.';
const FINAL_ANTERIOR =
  'Vou encaminhar suas informações para {nome_corretor}, para que ela possa apresentar as melhores opções e dar continuidade ao seu atendimento.\n\nQual horário seria melhor para conversar?';
/** Textos padrão das versões anteriores da demonstração → as duas mensagens de agora. */
export const MODELOS_ANTERIORES: [anterior: string, atual: string, segunda: string | null][] = [
  [`${INICIO_UNICA} o {empreendimento}, da Moura Dubeux.\n\n🏢 {informacoes}\n\nConfira mais detalhes do empreendimento 👇\n{link_empreendimento}\n\n${FINAL_UNICA}`, MODELO_PADRAO, SEGUNDA_PADRAO],
  [`${INICIO_UNICA} os empreendimentos da Moura Dubeux.\n\n${FINAL_UNICA}`, MODELO_GENERICO, null],
  ['Olá, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. Recebi seu interesse no {empreendimento}.\n\n{informacoes}\n\nPosso te enviar plantas, valores e condições?', MODELO_PADRAO, SEGUNDA_PADRAO],
  ['Olá, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. Recebi seu interesse em nossos empreendimentos. Posso te ajudar a encontrar o imóvel ideal?', MODELO_GENERICO, null],
  [`Olá, {primeiro_nome}! Tudo bem? Aqui é do atendimento de {nome_corretor}, especialista Moura Dubeux. Recebemos seu interesse no {empreendimento}.\n\n{informacoes}\n\n${FINAL_ANTERIOR}`, MODELO_PADRAO, SEGUNDA_PADRAO],
  [`Olá, {primeiro_nome}! Tudo bem? Aqui é do atendimento de {nome_corretor}, especialista Moura Dubeux. Recebemos seu interesse em nossos empreendimentos.\n\n${FINAL_ANTERIOR}`, MODELO_GENERICO, null],
];

/** Endereço de exemplo: na demonstração nenhum link leva a um site real. */
export const linkDemo = (id: string) => `https://exemplo.com.br/#empreendimento/${id.replace(/^emp-/, '')}`;

export function valoresEmpreendimento(e: BaseEmp | undefined) {
  return {
    empreendimento: e?.nome ?? null,
    localizacao: e ? `${e.bairro}, ${e.cidade}` : null,
    metragem: e?.metragem ?? null,
    quartos: e?.quartos ?? null,
    diferenciais: e ? listar(e.diferenciais.slice(0, 3)) : null,
    informacoes: e ? `${e.quartos.charAt(0).toUpperCase()}${e.quartos.slice(1)}, ${e.metragem}, em ${e.bairro}, ${e.cidade}, com ${e.diferenciais.length > 3 ? `${e.diferenciais.slice(0, 3).join(', ')} e muito mais` : listar(e.diferenciais)}.` : null,
    link_empreendimento: e ? linkDemo(e.id) : null,
  };
}

export const listar = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);

export function baseEmpreendimento(id: string | null | undefined) {
  return EMPREENDIMENTOS.find((e) => e.id === id);
}

export function saudacaoDe(d: Date): string {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', hour: 'numeric', hourCycle: 'h23' }).format(d));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

interface DadosMensagem {
  nome: string | null;
  corretor: string;
  /** null = empreendimento sem informações aprovadas: vai a mensagem genérica. */
  empId: string | null;
  em: Date;
}

/** As duas etapas do primeiro contato, prontas. */
export const mensagemDemo = (d: DadosMensagem): { texto: string; segunda: string | null } =>
  d.empId ? { texto: renderizar(MODELO_PADRAO, d), segunda: renderizar(SEGUNDA_PADRAO, d) } : { texto: renderizar(MODELO_GENERICO, d), segunda: null };

function renderizar(corpo: string, dados: DadosMensagem): string {
  const e = baseEmpreendimento(dados.empId);
  const v: Record<string, string | null> = {
    saudacao: saudacaoDe(dados.em),
    primeiro_nome: (dados.nome ?? '').split(' ')[0] || 'tudo bem',
    nome_cliente: dados.nome ?? '',
    nome_corretor: dados.corretor,
    ...valoresEmpreendimento(e),
  };
  return corpo.replace(/\{([a-z_]+)\}/g, (o, k: string) => v[k] ?? o);
}

export function automacoesIniciais(ativas: boolean, agora: Date): Automacao[] {
  return AUTOMACOES_BASE.map((a, i) => ({
    ...a,
    habilitada: ativas,
    estado: ativas ? 'ATIVO' : 'DESLIGADO',
    detalheEstado: ativas ? 'Funcionando normalmente (simulação)' : 'Desligada pelo administrador',
    implementada: true,
    motivoBloqueio: null,
    ultimaExecucaoEm: ativas ? new Date(agora.getTime() - (i + 1) * 47_000).toISOString() : null,
    ultimoSucessoEm: ativas ? new Date(agora.getTime() - (i + 1) * 47_000).toISOString() : null,
    ultimoErroEm: i === 0 && ativas ? new Date(agora.getTime() - 3 * 86400_000).toISOString() : null,
    ultimoErro: i === 0 && ativas ? 'Sessão do portal expirou — reconectado automaticamente em 18 s' : null,
  }));
}

function horariosPadrao(): DemoOperacao['horarios'] {
  return {
    fusoHorario: 'America/Bahia',
    funcionamento24h: true,
    dias: [0, 1, 2, 3, 4, 5, 6].map((dia) => ({
      dia,
      ativo: true,
      janelas: [{ inicio: '07:00', fim: '23:00' }],
    })),
    pausadoAte: null,
    feriasInicio: null,
    feriasFim: null,
  };
}

function conexoesDemo(ativas: boolean, agora: Date, nome: string): Conexoes {
  const iso = (ms: number) => new Date(agora.getTime() - ms).toISOString();
  return {
    portal: {
      estado: ativas ? 'CONECTADO' : 'DESCONECTADO',
      conta: ativas ? `${nome.toLowerCase().split(' ')[0]}@exemplo.com.br` : null,
      sessao: ativas ? 'ATIVA' : 'INEXISTENTE',
      presenca: ativas ? 'ONLINE' : 'OFFLINE',
      ultimaVerificacaoEm: iso(40_000),
      ultimoLoginEm: iso(5 * 3600_000),
      credenciaisConfiguradas: ativas,
      somenteLeitura: false,
      detalhe: ativas ? 'Sessão ativa e monitorando (simulação)' : 'Portal não conectado',
    },
    whatsapp: {
      estado: ativas ? 'CONECTADO' : 'NAO_CONFIGURADO',
      provedor: 'baileys',
      numero: ativas ? '+5571998765400' : null,
      nomeConta: ativas ? `${nome} · Moura Dubeux` : null,
      configurado: ativas,
      phoneNumberId: null,
      wabaId: null,
      modeloPadrao: null,
      webhookUrl: null,
      ultimaVerificacaoEm: iso(120_000),
      detalhe: ativas ? 'WhatsApp da corretora conectado (simulação). Modo de teste: nada sai sozinho para clientes.' : 'Integração ainda não configurada',
    },
    telegram: {
      estado: ativas ? 'CONECTADO' : 'NAO_CONFIGURADO',
      ativo: ativas,
      configurado: ativas,
      chatId: ativas ? '-1001234567890' : null,
      nomeBot: ativas ? 'DioneAvisosBot' : null,
      eventos: ['NOVO_LEAD', 'ERRO', 'SESSAO_EXPIRADA', 'LEMBRETE'],
      ultimaVerificacaoEm: iso(300_000),
      detalhe: ativas ? 'Bot conectado ao grupo de avisos (simulação)' : 'Integração ainda não configurada',
    },
  };
}

export function gerarEstadoDemo(agora = new Date()): DemoEstado {
  const r = rng(20261217);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!;
  const agoraMs = agora.getTime();
  let seq = 1;
  const id = (p: string) => `${p}-${(seq++).toString(36).padStart(4, '0')}`;
  const iso = (ms: number) => new Date(ms).toISOString();

  const corretores: DemoCorretor[] = [
    { id: ID_CORRETORA, nome: ACESSOS_DEMO[0].nome, email: ACESSOS_DEMO[0].email, telefone: '+5571998765400', status: 'ATIVO', criadoEm: iso(agoraMs - 62 * 86400_000), fusoHorario: 'America/Bahia' },
  ];
  const usuarios: DemoUsuario[] = [
    { id: ID_ADMIN, ...ACESSOS_DEMO[1], corretorId: null, ativo: true, ultimoAcessoEm: iso(agoraMs - 3600_000) },
    { id: 'demo-usuario-dione', ...ACESSOS_DEMO[0], corretorId: ID_CORRETORA, ativo: true, ultimoAcessoEm: iso(agoraMs - 86400_000) },
  ];

  const atividades: Atividade[] = [];
  const atividade = (a: Omit<Atividade, 'id'>) => atividades.push({ id: id('atv'), ...a });

  // ------------------------------------------------------------------ leads
  const leads: LeadDetalhe[] = [];
  const total = 40;
  const nomes = [...NOMES].sort(() => r() - 0.5);
  for (let i = 0; i < total; i++) {
    const corretorId = ID_CORRETORA;
    const corretorNome = corretores.find((c) => c.id === corretorId)!.nome;
    // distribuição: ~6 hoje, ~4 ontem, restante nos últimos 35 dias (mais recentes mais densos)
    let diasAtras: number;
    if (i < 6) diasAtras = 0;
    else if (i < 10) diasAtras = 1;
    else diasAtras = Math.min(34, Math.floor(Math.pow(r(), 1.3) * 34) + 2);
    const base = new Date(agoraMs - diasAtras * 86400_000);
    const minutos = diasAtras === 0 ? Math.floor(r() * Math.max(30, minutosDesdeMeiaNoiteBahia(agora) - 20)) : 8 * 60 + Math.floor(r() * 13 * 60);
    const recebido = new Date(inicioDoDiaBahia(base).getTime() + minutos * 60_000);
    if (recebido.getTime() > agoraMs - 5 * 60_000) recebido.setTime(agoraMs - (10 + i * 7) * 60_000);
    const reacao = 6 + Math.floor(r() * 32);
    const aceito = new Date(recebido.getTime() + reacao * 1000);
    const emp = EMPREENDIMENTOS[Math.floor(Math.pow(r(), 1.4) * EMPREENDIMENTOS.length)]!;
    const nome = nomes[i % nomes.length]!;
    const ddd = pick(['71', '71', '71', '75', '73', '11', '81']);
    const telefone = `+55${ddd}9${Math.floor(8000 + r() * 1999)}${String(Math.floor(r() * 10000)).padStart(4, '0')}`;
    const email = r() < 0.7 ? `${nome.split(' ')[0]!.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')}.${nome.split(' ').pop()!.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')}@email.com` : null;

    let etapa: Etapa;
    if (diasAtras === 0) etapa = i < 3 ? 'NOVO' : pick(['AGUARDANDO_CONTATO', 'CONTATADO'] as Etapa[]);
    else if (diasAtras <= 2) etapa = pick(['AGUARDANDO_CONTATO', 'CONTATADO', 'EM_ATENDIMENTO'] as Etapa[]);
    else etapa = pick(['EM_ATENDIMENTO', 'EM_ATENDIMENTO', 'VISITA_AGENDADA', 'EM_NEGOCIACAO', 'CONTATADO', 'VENDA_REALIZADA', 'SEM_INTERESSE', 'PERDIDO'] as Etapa[]);

    let statusMensagem: StatusMensagem = diasAtras === 0 ? pick(['ENVIADA', 'ENTREGUE', 'LIDA'] as StatusMensagem[]) : pick(['LIDA', 'LIDA', 'ENTREGUE'] as StatusMensagem[]);
    if (i === 4 || i === 5) statusMensagem = 'PREPARADA'; // o 4 é descartado; o 5 mostra o envio pela ficha
    if (i === 17) statusMensagem = 'FALHOU';
    const enviada = new Date(aceito.getTime() + (20 + Math.floor(r() * 40)) * 1000);
    const { texto: mensagemTexto, segunda } = mensagemDemo({ nome, corretor: corretorNome, empId: emp.status === 'APROVADO' ? emp.id : null, em: aceito });
    // Parte dos clientes que leram já respondeu (o sistema só guarda; quem continua é a corretora).
    const resposta = statusMensagem === 'LIDA' && i % 2 === 0 ? RESPOSTAS[i % RESPOSTAS.length]! : null;
    const respondeuEm = enviada.getTime() + 18 * 60_000;
    const conversa: MensagemConversa[] = [];
    const foiEnviada = ['ENVIADA', 'ENTREGUE', 'LIDA'].includes(statusMensagem);
    const segundaEm = iso(enviada.getTime() + 4000);
    if (foiEnviada) conversa.push({ id: `msg-${i}-s`, direcao: 'SAIDA', texto: mensagemTexto, imagens: imagensExemplo(emp.id), status: statusMensagem, em: iso(enviada.getTime()) });
    if (foiEnviada && segunda) conversa.push({ id: `msg-${i}-s:2`, direcao: 'SAIDA', texto: segunda, status: statusMensagem, em: segundaEm });
    if (resposta) conversa.push({ id: `msg-${i}-e`, direcao: 'ENTRADA', texto: resposta, status: 'ENTREGUE', em: iso(Math.min(respondeuEm, agoraMs)) });
    const historico: Interacao[] = [
      { id: id('int'), tipo: 'SISTEMA', descricao: 'Oportunidade identificada no Portal GO', autor: 'Robô', ocorridoEm: iso(recebido.getTime()) },
      { id: id('int'), tipo: 'SISTEMA', descricao: `Lead aceito automaticamente em ${reacao} s`, autor: 'Robô', ocorridoEm: iso(aceito.getTime()) },
      { id: id('int'), tipo: 'SISTEMA', descricao: `Empreendimento identificado: ${emp.nome}`, autor: 'Robô', ocorridoEm: iso(aceito.getTime() + 4000) },
    ];
    if (statusMensagem === 'FALHOU') historico.push({ id: id('int'), tipo: 'MENSAGEM', descricao: 'Falha no envio: número sem WhatsApp', autor: 'Robô', ocorridoEm: iso(enviada.getTime()) });
    else if (statusMensagem === 'PREPARADA') historico.push({ id: id('int'), tipo: 'MENSAGEM', descricao: 'Mensagem de boas-vindas preparada (aguardando envio)', autor: 'Robô', ocorridoEm: iso(enviada.getTime()) });
    else historico.push({ id: id('int'), tipo: 'MENSAGEM', descricao: 'Mensagem de boas-vindas enviada pelo WhatsApp', autor: 'Robô', ocorridoEm: iso(enviada.getTime()) });
    if (resposta) historico.push({ id: `int-resposta-${i}`, tipo: 'MENSAGEM', descricao: `Cliente respondeu: ${resposta}`, autor: nome, ocorridoEm: conversa.at(-1)!.em });
    if (!['NOVO', 'AGUARDANDO_CONTATO'].includes(etapa)) {
      historico.push({ id: id('int'), tipo: 'ETAPA', descricao: `Etapa alterada para "${rotuloEtapa(etapa)}"`, autor: corretorNome, ocorridoEm: iso(aceito.getTime() + 3 * 3600_000) });
      if (r() < 0.6) historico.push({ id: id('int'), tipo: 'NOTA', descricao: pick(NOTAS), autor: corretorNome, ocorridoEm: iso(aceito.getTime() + 5 * 3600_000) });
    }
    // Dois exemplos de lead descartado no portal, com o motivo.
    const motivo = i === 4 ? 'Contatos inválidos' : i === 11 ? 'Sem intenção de compra' : null;
    const descarte = motivo ? { motivo, em: iso(Math.min(aceito.getTime() + 18 * 60_000, agoraMs)) } : null;
    if (descarte) historico.push({ id: `int-descarte-${i}`, tipo: 'SISTEMA', descricao: `Lead descartado no Portal GO. Motivo: ${motivo}`, autor: 'Portal GO', ocorridoEm: descarte.em });
    let proximoRetornoEm: string | null = null;
    if (['EM_ATENDIMENTO', 'VISITA_AGENDADA', 'EM_NEGOCIACAO', 'CONTATADO'].includes(etapa) && r() < 0.75) {
      const emDias = Math.floor(r() * 6) - 1;
      const ret = new Date(inicioDoDiaBahia(new Date(agoraMs + emDias * 86400_000)).getTime() + (9 + Math.floor(r() * 9)) * 3600_000);
      proximoRetornoEm = iso(ret.getTime());
    }

    leads.push({
      id: `lead-${String(i + 1).padStart(3, '0')}`,
      corretorId,
      nome,
      telefone,
      email,
      empreendimentoId: emp.id,
      empreendimentoNome: emp.nome,
      origem: pick(ORIGENS),
      mdvop: `MDVOP-${String(486210 + i * 37 + Math.floor(r() * 30)).padStart(6, '0')}`,
      recebidoEm: iso(recebido.getTime()),
      aceitoEm: iso(aceito.getTime()),
      tempoReacaoSeg: reacao,
      etapa,
      descarte,
      statusMensagem,
      respostas: resposta ? 1 : 0,
      observacoes: r() < 0.35 ? pick(OBSERVACOES) : null,
      proximoRetornoEm,
      cadastroManual: false,
      campanha: pick(['Lançamento verão', 'Feirão de imóveis', 'Campanha digital', null]),
      mensagem: {
        texto: mensagemTexto,
        segunda: segunda ? { texto: segunda, status: foiEnviada ? statusMensagem : 'PREPARADA', enviadaEm: foiEnviada ? segundaEm : null, erro: null } : null,
        imagens: imagensExemplo(emp.id),
        avisoImagens: imagensExemplo(emp.id).length ? null : 'Este empreendimento ainda não tem imagens para o WhatsApp: a mensagem vai só com o texto. Assim que as imagens forem sincronizadas, elas aparecem aqui.',
        status: statusMensagem,
        modelo: emp.status === 'APROVADO' ? 'Boas-vindas com empreendimento' : 'Boas-vindas genérica',
        modeloAprovadoMeta: true,
        preparadaEm: iso(aceito.getTime() + 6000),
        enviadaEm: foiEnviada ? iso(enviada.getTime()) : null,
        entregueEm: ['ENTREGUE', 'LIDA'].includes(statusMensagem) ? iso(enviada.getTime() + 3000) : null,
        lidaEm: statusMensagem === 'LIDA' ? iso(enviada.getTime() + 15 * 60_000) : null,
        erro: statusMensagem === 'FALHOU' ? 'O número informado não possui WhatsApp (código 131026)' : null,
      },
      conversa,
      historico: historico.sort((a, b) => b.ocorridoEm.localeCompare(a.ocorridoEm)),
    });

    atividade({ corretorId, tipo: 'OPORTUNIDADE', titulo: 'Nova oportunidade identificada', descricao: `${nome} — ${emp.nome}`, gravidade: 'INFO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(recebido.getTime()) });
    atividade({ corretorId, tipo: 'LEAD_ACEITO', titulo: 'Lead aceito', descricao: `${nome} aceito em ${reacao} s`, gravidade: 'SUCESSO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(aceito.getTime()) });
    if (foiEnviada)
      atividade({ corretorId, tipo: 'MENSAGEM_ENVIADA', titulo: 'Mensagem enviada', descricao: `Boas-vindas para ${nome}`, gravidade: 'SUCESSO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(enviada.getTime()) });
    if (resposta)
      atividade({ corretorId, tipo: 'RESPOSTA_CLIENTE', titulo: 'Cliente respondeu', descricao: nome, gravidade: 'SUCESSO', origem: 'SISTEMA', usuario: null, tecnico: false, ocorridoEm: conversa.at(-1)!.em });
    if (statusMensagem === 'FALHOU')
      atividade({ corretorId, tipo: 'MENSAGEM_FALHOU', titulo: 'Falha no envio da mensagem', descricao: `${nome}: número sem WhatsApp`, gravidade: 'ERRO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(enviada.getTime()) });
  }

  // ------------------------------------------------------------------ atividades operacionais
  for (const c of corretores) {
    atividade({ corretorId: c.id, tipo: 'ROBO_INICIADO', titulo: 'Robô iniciado', descricao: 'Automações carregadas a partir das configurações salvas', gravidade: 'INFO', origem: 'SISTEMA', usuario: null, tecnico: false, ocorridoEm: iso(agoraMs - 5 * 3600_000 - 60_000) });
    atividade({ corretorId: c.id, tipo: 'PORTAL_CONECTADO', titulo: 'Portal conectado', descricao: 'Sessão do Portal GO ativa', gravidade: 'SUCESSO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(agoraMs - 5 * 3600_000) });
    atividade({ corretorId: c.id, tipo: 'MONITORAMENTO_INICIADO', titulo: 'Monitoramento iniciado', descricao: 'Aguardando novas oportunidades', gravidade: 'INFO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(agoraMs - 5 * 3600_000 + 20_000) });
  }
  atividade({ corretorId: ID_CORRETORA, tipo: 'SESSAO_EXPIRADA', titulo: 'Sessão expirada', descricao: 'A sessão do portal expirou', gravidade: 'AVISO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(agoraMs - 3 * 86400_000) });
  atividade({ corretorId: ID_CORRETORA, tipo: 'RECONEXAO', titulo: 'Reconexão realizada', descricao: 'Sessão restabelecida automaticamente em 18 s', gravidade: 'SUCESSO', origem: 'ROBO', usuario: null, tecnico: false, ocorridoEm: iso(agoraMs - 3 * 86400_000 + 18_000) });
  atividade({ corretorId: ID_CORRETORA, tipo: 'CONFIGURACAO', titulo: 'Horário de funcionamento alterado', descricao: 'Sábado: 08:00 às 14:00', gravidade: 'INFO', origem: 'USUARIO', usuario: 'Administrador CodeIn', tecnico: true, ocorridoEm: iso(agoraMs - 6 * 86400_000) });
  atividades.sort((a, b) => b.ocorridoEm.localeCompare(a.ocorridoEm));

  // ------------------------------------------------------------------ empreendimentos
  const empreendimentos: EmpreendimentoDetalhe[] = EMPREENDIMENTOS.map((e, i) => {
    const tipologiasLista = e.quartos.split(' e ').map((q, j) => ({
      id: `${e.id}-t${j}`,
      rotulo: `${q.trim()}${j === 0 ? '' : ''}`.replace(/^\w/, (c) => c.toUpperCase()),
      areaPrivativaM2: Number(e.metragem.match(/\d+/g)?.[j] ?? 0) || null,
      quartos: Number(q.match(/\d/)?.[0] ?? 0) || null,
      suites: /suíte/.test(q) ? Number(q.match(/\d/)?.[0] ?? 1) : j === 1 ? 1 : null,
      vagas: j + 1,
      conferir: e.status !== 'APROVADO' && j === 0,
      status: e.status === 'APROVADO' ? ('APROVADO' as const) : ('PENDENTE' as const),
    }));
    const itensLista = e.diferenciais.map((d, j) => ({ id: `${e.id}-i${j}`, categoria: j === 0 ? 'LAZER' : j === 1 ? 'DIFERENCIAL' : 'INFRAESTRUTURA', valor: d, conferir: false, status: e.status === 'APROVADO' ? ('APROVADO' as const) : ('PENDENTE' as const) }));
    return {
      id: e.id,
      nome: e.nome,
      nomeComercial: e.nome,
      cidade: e.cidade,
      estado: e.estado,
      bairro: e.bairro,
      endereco: null,
      status: e.status,
      resumoCurto: e.resumo,
      resumoComercial: `${e.nome}, em ${e.bairro}, ${e.cidade}: ${e.resumo}.`,
      descricao: null,
      previsaoEntrega: i % 2 ? 'Dezembro/2027' : 'Junho/2028',
      linkOficial: null,
      temImagem: false,
      linkSite: e.status === 'APROVADO' ? linkDemo(e.id) : null,
      descricaoWhatsapp: null,
      imagens: [],
      cloudinaryConfigurado: false,
      tipologias: tipologiasLista.length,
      itens: itensLista.length,
      temBook: true,
      atualizadoEm: iso(agoraMs - (i + 2) * 86400_000),
      revisadoPor: e.status === 'APROVADO' ? 'Administrador CodeIn' : null,
      revisadoEm: e.status === 'APROVADO' ? iso(agoraMs - (i + 1) * 86400_000) : null,
      book: { id: `${e.id}-book`, arquivo: `${e.nome.toUpperCase()}.pdf`, paginas: 40 + i * 3, processadoEm: iso(agoraMs - (i + 2) * 86400_000), tamanhoBytes: (18 + i * 4) * 1024 * 1024 },
      tipologiasLista,
      itensLista,
      pendencias: e.status === 'APROVADO' ? 0 : 3,
    };
  });

  // ------------------------------------------------------------------ modelos
  const modelos: Record<string, ModeloMensagem[]> = {};
  for (const c of corretores) {
    modelos[c.id] = [
      { id: `${c.id}-m1`, nome: 'Boas-vindas com empreendimento', corpo: MODELO_PADRAO, segundaMensagem: SEGUNDA_PADRAO, escopo: 'PADRAO', empreendimentoId: null, empreendimentoNome: null, statusMeta: 'APROVADO', nomeTemplateMeta: 'lead_boas_vindas_empreendimento', ativo: true, comImagens: true, versao: 1, edicao: null, atualizadoEm: iso(agoraMs - 10 * 86400_000) },
      { id: `${c.id}-m2`, nome: 'Boas-vindas genérica', corpo: MODELO_GENERICO, escopo: 'GENERICA', empreendimentoId: null, empreendimentoNome: null, statusMeta: 'APROVADO', nomeTemplateMeta: 'lead_boas_vindas_generico', ativo: true, comImagens: false, versao: 1, edicao: null, atualizadoEm: iso(agoraMs - 10 * 86400_000) },
      { id: `${c.id}-m3`, nome: 'Infinity Salvador — alto padrão', corpo: '{saudacao}, {primeiro_nome}! Sou {nome_corretor}, especialista Moura Dubeux. Que bom ter você interessado(a) no {empreendimento}: {quartos}, {metragem}, com {diferenciais}. Posso agendar uma apresentação exclusiva?', escopo: 'EMPREENDIMENTO', empreendimentoId: 'emp-infinity-salvador', empreendimentoNome: 'Infinity Salvador', statusMeta: 'RASCUNHO', nomeTemplateMeta: null, ativo: true, comImagens: false, versao: 1, edicao: null, atualizadoEm: iso(agoraMs - 2 * 86400_000) },
    ];
  }

  // ------------------------------------------------------------------ operação
  const operacoes: Record<string, DemoOperacao> = {};
  for (const c of corretores) {
    const automacoes = automacoesIniciais(true, agora);
    operacoes[c.id] = {
      operacaoAtiva: true,
      pausadaAte: null,
      automacoes,
      horarios: horariosPadrao(),
      conexoes: conexoesDemo(true, agora, c.nome),
      ultimoHeartbeatEm: iso(agoraMs - 20_000),
      iniciadoEm: iso(agoraMs - 5 * 3600_000),
      reinicios: 1,
    };
  }

  // ------------------------------------------------------------------ notificações
  const notificacoes: Record<string, Notificacao[]> = {};
  const porUsuario = (corretorId: string | null) =>
    atividades
      .filter((a) => (corretorId ? a.corretorId === corretorId : true) && ['LEAD_ACEITO', 'MENSAGEM_FALHOU', 'SESSAO_EXPIRADA'].includes(a.tipo))
      .slice(0, 8)
      .map<Notificacao>((a, i) => ({ id: `ntf-${a.id}`, titulo: a.tipo === 'LEAD_ACEITO' ? 'Novo cliente recebido' : a.titulo, mensagem: a.descricao ?? '', gravidade: a.gravidade, lida: i > 2, criadaEm: a.ocorridoEm, link: null }));
  notificacoes[ID_ADMIN] = porUsuario(null);
  notificacoes['demo-usuario-dione'] = porUsuario(ID_CORRETORA);

  // ------------------------------------------------------------------ logs técnicos
  const logs: LogTecnico[] = [
    { id: 'log-1', origem: 'OCORRENCIA', nivel: 'AVISO', categoria: 'SESSAO', mensagem: 'Sessão do portal expirada; reautenticação automática concluída', detalhes: 'tentativa 1/5 · 18 s', corretorNome: ACESSOS_DEMO[0].nome, quantidade: 1, ocorridoEm: iso(agoraMs - 3 * 86400_000) },
    { id: 'log-2', origem: 'OCORRENCIA', nivel: 'ERRO', categoria: 'WHATSAPP', mensagem: 'Envio recusado pela Meta: destinatário sem WhatsApp (131026)', detalhes: 'lead-018', corretorNome: ACESSOS_DEMO[0].nome, quantidade: 1, ocorridoEm: iso(agoraMs - 9 * 86400_000) },
    { id: 'log-5', origem: 'HEARTBEAT', nivel: 'INFO', categoria: 'ROBO', mensagem: 'Heartbeat normal', detalhes: 'memória 182 MB · SignalR conectado', corretorNome: ACESSOS_DEMO[0].nome, quantidade: 1, ocorridoEm: iso(agoraMs - 20_000) },
  ];

  const imagensEmp = Object.fromEntries(
    empreendimentos.map((e) => [e.id, imagensExemplo(e.id).map((url, ordem) => ({ id: `${e.id}-img${ordem + 1}`, url, ordem, principal: !ordem, enviarWhatsapp: true, largura: 640, altura: 420, formato: null, bytes: null, noCloudinary: false }))]),
  );
  return { versao: VERSAO_DEMO, geradoEm: agora.toISOString(), corretores, usuarios, leads, empreendimentos, modelos, operacoes, atividades, notificacoes, logs, imagensEmp, sequencia: 1000 };
}

const NOTAS = [
  'Cliente prefere contato à noite, depois das 19h.',
  'Interessado em unidade com vista mar. Enviei plantas.',
  'Pediu simulação de financiamento com entrada de 20%.',
  'Vai visitar o decorado no sábado com a esposa.',
  'Já possui imóvel na região; quer investir para aluguel.',
];
const RESPOSTAS = ['Oi! Pode ser amanhã às 15h.', 'Boa tarde, prefiro depois das 19h.', 'Olá, tenho interesse sim. Sábado de manhã funciona para mim.', 'Pode me ligar hoje ainda?'];
const OBSERVACOES = ['Prefere WhatsApp a ligação.', 'Busca imóvel para morar com a família (2 filhos).', 'Investidor — foco em rentabilidade.', 'Avaliar permuta do apartamento atual.'];

const ROTULOS_ETAPA: Record<Etapa, string> = {
  NOVO: 'Novo lead', AGUARDANDO_CONTATO: 'Aguardando contato', CONTATADO: 'Contatado', EM_ATENDIMENTO: 'Em atendimento', VISITA_AGENDADA: 'Visita agendada',
  EM_NEGOCIACAO: 'Em negociação', VENDA_REALIZADA: 'Venda realizada', SEM_INTERESSE: 'Sem interesse', PERDIDO: 'Perdido',
};
export const rotuloEtapa = (e: Etapa) => ROTULOS_ETAPA[e];

/** Início do dia (00:00) em America/Bahia (UTC−3, sem horário de verão). */
export function inicioDoDiaBahia(d: Date): Date {
  const local = new Date(d.getTime() - 3 * 3600_000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + 3 * 3600_000);
}
function minutosDesdeMeiaNoiteBahia(d: Date) {
  return Math.floor((d.getTime() - inicioDoDiaBahia(d).getTime()) / 60_000);
}

export const NOMES_SIMULACAO = ['Amanda Rezende', 'João Victor Prates', 'Mirela Fontes', 'Caio Albuquerque', 'Bianca Serra', 'Matheus Lacerda', 'Yasmin Portela', 'Pedro Henrique Lins'];
export const EMPREENDIMENTOS_DEMO = EMPREENDIMENTOS;
export { ORIGENS };
