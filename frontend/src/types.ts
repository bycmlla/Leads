/**
 * Contrato de dados entre o frontend e a API.
 * O modo demonstração (src/api/demo) e o backend real (backend/src/api) seguem exatamente estes formatos.
 * Datas trafegam como ISO 8601 em UTC; a exibição usa o fuso do corretor (padrão America/Bahia).
 */

export type Papel = 'ADMIN' | 'CORRETOR';

export interface Usuario {
  id: string;
  nome: string;
  email: string;
  papel: Papel;
  /** Corretor vinculado (perfil CORRETOR). */
  corretorId: string | null;
  corretorNome: string | null;
  telefone?: string | null;
  fusoHorario?: string;
}

export interface Sessao {
  token: string;
  usuario: Usuario;
}

// --------------------------------------------------------------------------- leads / clientes

export type Etapa =
  | 'NOVO'
  | 'AGUARDANDO_CONTATO'
  | 'CONTATADO'
  | 'EM_ATENDIMENTO'
  | 'VISITA_AGENDADA'
  | 'EM_NEGOCIACAO'
  | 'VENDA_REALIZADA'
  | 'SEM_INTERESSE'
  | 'PERDIDO';

/** Situação da mensagem inicial. PREPARADA = gerada, ainda NÃO enviada. */
export type StatusMensagem = 'SEM_MENSAGEM' | 'PREPARADA' | 'ENFILEIRADA' | 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU' | 'CANCELADA';

export interface Lead {
  id: string;
  corretorId: string;
  nome: string | null;
  telefone: string | null;
  email: string | null;
  empreendimentoId: string | null;
  empreendimentoNome: string | null;
  origem: string | null;
  /** Código MDVOP do portal; nulo em cadastro manual. */
  mdvop: string | null;
  recebidoEm: string;
  aceitoEm: string | null;
  /** Segundos entre o recebimento e o aceite pelo robô. */
  tempoReacaoSeg: number | null;
  etapa: Etapa;
  /** Descartado no Portal GO: o motivo registrado lá e quando. Ausente ou null = lead ativo. */
  descarte?: { motivo: string | null; em: string | null } | null;
  statusMensagem: StatusMensagem;
  /** Quantas mensagens o cliente respondeu pelo WhatsApp. */
  respostas: number;
  observacoes: string | null;
  proximoRetornoEm: string | null;
  cadastroManual: boolean;
}

export type TipoInteracao = 'SISTEMA' | 'ETAPA' | 'NOTA' | 'RETORNO' | 'CONTATO' | 'MENSAGEM';

export interface Interacao {
  id: string;
  tipo: TipoInteracao;
  descricao: string;
  autor: string | null;
  ocorridoEm: string;
}

export interface MensagemLead {
  /** Primeira mensagem (ou a única). */
  texto: string;
  /** Segunda mensagem, com o link, enviada logo depois. null ou ausente = é uma mensagem só. */
  segunda?: { texto: string; status: StatusMensagem; enviadaEm: string | null; erro: string | null } | null;
  /** Ainda não enviada: as imagens que o cliente recebe junto do texto, na ordem. */
  imagens?: string[];
  /** Por que a mensagem vai sem imagens. */
  avisoImagens?: string | null;
  /** Para copiar ou abrir no WhatsApp (link com a imagem na prévia, quando configurado). Ausente = usar `texto`. */
  textoEnvio?: string;
  status: StatusMensagem;
  modelo: string | null;
  /** true quando o modelo é um template aprovado pela Meta (apto a envio automático). */
  modeloAprovadoMeta: boolean;
  preparadaEm: string | null;
  enviadaEm: string | null;
  entregueEm: string | null;
  lidaEm: string | null;
  erro: string | null;
}

/** Conversa real: o que foi enviado com confirmação e o que o cliente respondeu. */
export interface MensagemConversa {
  id: string;
  direcao: 'SAIDA' | 'ENTRADA';
  texto: string;
  /** Imagens que foram com a mensagem. */
  imagens?: string[];
  status: StatusMensagem;
  em: string;
}

export interface LeadDetalhe extends Lead {
  campanha: string | null;
  mensagem: MensagemLead | null;
  /** Em ordem cronológica. */
  conversa: MensagemConversa[];
  historico: Interacao[];
}

export interface FiltroLeads {
  corretorId?: string;
  busca?: string;
  empreendimentoId?: string;
  etapa?: Etapa | 'DESCARTADO';
  inicio?: string;
  fim?: string;
  pagina?: number;
  porPagina?: number;
  ordenar?: 'recebidoEm' | 'nome' | 'etapa' | 'empreendimentoNome';
  direcao?: 'asc' | 'desc';
}

export interface Pagina<T> {
  itens: T[];
  total: number;
  pagina: number;
  porPagina: number;
}

export interface NovoLead {
  corretorId?: string;
  nome: string;
  telefone: string;
  email?: string;
  empreendimentoId?: string | null;
  origem?: string;
  observacoes?: string;
}

export interface AtualizacaoLead {
  etapa?: Etapa;
  observacoes?: string | null;
  proximoRetornoEm?: string | null;
}

// --------------------------------------------------------------------------- operação / dashboard

/** Visão simplificada (a única que a corretora recebe). */
export type SituacaoAtendimento = 'FUNCIONANDO' | 'PAUSADO' | 'INDISPONIVEL';

export type EstadoConexao = 'CONECTADO' | 'DESCONECTADO' | 'CONECTANDO' | 'ERRO' | 'NAO_CONFIGURADO';

export interface StatusOperacao {
  corretorId: string;
  situacao: SituacaoAtendimento;
  mensagem: string;
  ultimaAtualizacao: string | null;
  /** Campos abaixo só chegam para administradores. */
  operacaoAtiva?: boolean;
  foraDoHorario?: boolean;
  pausadaAte?: string | null;
  portal?: { estado: EstadoConexao; presenca: 'ONLINE' | 'OFFLINE' | 'DESCONHECIDA'; detalhe: string };
  whatsapp?: { estado: EstadoConexao; numero: string | null; detalhe: string };
  robo?: { estado: EstadoAutomacao; ultimoHeartbeatEm: string | null; instancia: string | null; detalhe: string };
}

export interface Indicadores {
  leadsHoje: number;
  aceitosHoje: number;
  aguardandoContato: number;
  emAtendimento: number;
  mensagensEnviadas: number;
  /** Clientes que responderam no período. */
  respostasRecebidas: number;
  tempoMedioAceiteSeg: number | null;
  leadsMes: number;
  leadsPeriodo: number;
  leadsPeriodoAnterior: number;
}

export interface PontoSerie {
  dia: string; // AAAA-MM-DD (fuso do corretor)
  leads: number;
  anterior: number;
}

/** Aceite confirmado pelo portal. `leadId` e `nome` podem chegar alguns segundos depois. */
export interface LeadAceito {
  id: string;
  leadId: string | null;
  nome: string | null;
  empreendimento: string | null;
  em: string;
  descarte?: Lead['descarte'];
}

export interface Dashboard {
  indicadores: Indicadores;
  serie: PontoSerie[];
  porEmpreendimento: { nome: string; total: number }[];
  porEtapa: { etapa: Etapa; total: number }[];
  ultimosLeads: Lead[];
  /** Em ordem de horário. */
  leadsAceitosHoje: LeadAceito[];
}

export interface Periodo {
  inicio: string;
  fim: string;
}

// --------------------------------------------------------------------------- automações

export type ChaveAutomacao =
  | 'monitoramento_portal'
  | 'manter_online'
  | 'aceite_automatico'
  | 'captura_dados'
  | 'armazenamento'
  | 'identificacao_empreendimento'
  | 'geracao_mensagens'
  | 'envio_whatsapp'
  | 'registro_portal'
  | 'notificacoes_telegram'
  | 'lembretes';

export type EstadoAutomacao =
  | 'ATIVO'
  | 'PAUSADO'
  | 'INICIANDO'
  | 'AGUARDANDO_CONFIGURACAO'
  | 'RECONECTANDO'
  | 'DESCONECTADO'
  | 'ERRO'
  | 'INDISPONIVEL'
  | 'DESLIGADO';

export interface Automacao {
  chave: ChaveAutomacao;
  nome: string;
  descricao: string;
  /** Configuração salva (switch). */
  habilitada: boolean;
  /** Estado real de execução, informado pelo backend. */
  estado: EstadoAutomacao;
  detalheEstado: string;
  /** false = integração ainda não implementada/validada: ativação real bloqueada. */
  implementada: boolean;
  motivoBloqueio: string | null;
  testavel: boolean;
  ultimaExecucaoEm: string | null;
  ultimoSucessoEm: string | null;
  ultimoErroEm: string | null;
  ultimoErro: string | null;
}

export interface PainelAutomacoes {
  corretorId: string;
  operacaoAtiva: boolean;
  pausadaAte: string | null;
  foraDoHorario: boolean;
  ultimoHeartbeatEm: string | null;
  instancia: string | null;
  automacoes: Automacao[];
}

export interface ResultadoTeste {
  ok: boolean;
  mensagem: string;
  detalhes?: string[];
}

export interface ItemDiagnostico {
  nome: string;
  ok: boolean;
  nivel: 'OK' | 'AVISO' | 'ERRO';
  detalhe: string;
}

// --------------------------------------------------------------------------- horários

export interface JanelaHorario {
  inicio: string; // HH:MM
  fim: string; // HH:MM
}

export interface DiaHorario {
  dia: number; // 0 = domingo
  ativo: boolean;
  janelas: JanelaHorario[];
}

export interface Horarios {
  fusoHorario: string;
  funcionamento24h: boolean;
  dias: DiaHorario[];
  pausadoAte: string | null;
  feriasInicio: string | null; // AAAA-MM-DD
  feriasFim: string | null;
  foraDoHorario: boolean;
  proximaMudanca: string | null;
}

// --------------------------------------------------------------------------- conexões

export interface ConexaoPortal {
  estado: EstadoConexao;
  conta: string | null;
  sessao: 'ATIVA' | 'EXPIRADA' | 'INEXISTENTE' | 'AGUARDANDO_INTERVENCAO';
  presenca: 'ONLINE' | 'OFFLINE' | 'DESCONHECIDA';
  ultimaVerificacaoEm: string | null;
  ultimoLoginEm: string | null;
  credenciaisConfiguradas: boolean;
  somenteLeitura: boolean;
  detalhe: string;
}

/** 'baileys' = o WhatsApp da corretora, conectado por QR Code · 'assistido' = a corretora envia do próprio celular, sem API. */
export type ProvedorWhatsapp = 'baileys' | 'meta' | '360dialog' | 'assistido' | 'simulado';

export type ConfigWhatsapp =
  | { provedor: 'meta'; phoneNumberId: string; wabaId: string; accessToken?: string; modeloPadrao?: string }
  | { provedor: '360dialog'; phoneNumberId?: string; chaveApi?: string }
  | { provedor: 'baileys' | 'assistido' };

export interface ConexaoWhatsapp {
  estado: EstadoConexao;
  provedor: ProvedorWhatsapp;
  /** A conta da API não pode enviar: as mensagens vão prontas para a corretora. */
  bloqueio?: { codigo: string; motivo: string; desde: string } | null;
  modo?: ModoWhatsapp;
  numero: string | null;
  nomeConta: string | null;
  configurado: boolean;
  phoneNumberId: string | null;
  phoneNumberId360?: string | null;
  wabaId: string | null;
  modeloPadrao: string | null;
  webhookUrl: string | null;
  ultimaVerificacaoEm: string | null;
  detalhe: string;
}

/** TESTE = nada sai sozinho para clientes; o botão da ficha envia nos dois modos. */
export type ModoWhatsapp = 'TESTE' | 'PRODUCAO';
export type EstadoWhatsapp = 'NAO_CONFIGURADO' | 'CONECTADO' | 'RECONECTANDO' | 'DESCONECTADO';
export type StatusTesteWhatsapp = 'ENVIANDO' | 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU' | 'INCERTO';

/** O WhatsApp da corretora: conexão, modo de envio, limite e último teste. */
export interface SituacaoWhatsapp {
  corretorId: string;
  estado: EstadoWhatsapp;
  numero: string | null;
  motivo: string | null;
  nome: string | null;
  /** Existe um aparelho vinculado, mesmo que caído. */
  vinculado: boolean;
  /** Situação da conexão por QR Code/código (o indicador pode ser o de uma API oficial). */
  conexao: EstadoWhatsapp;
  conectadaEm: string | null;
  ultimaConexaoEm: string | null;
  desconectadaEm: string | null;
  pareamento: { modo: 'qr' | 'codigo'; qr: string | null; codigo: string | null; finalizando: boolean; iniciadoEm: string } | null;
  erroPareamento: string | null;
  /** Por que não dá para conectar agora (null = dá). */
  indisponivel: string | null;
  provedor: ProvedorWhatsapp;
  modo: ModoWhatsapp;
  producaoDesde: string | null;
  bloqueioProducao: string | null;
  numeroTeste: string | null;
  limiteDiario: number;
  enviadasHoje: number;
  pendentes: number;
  alertaPorEmail: boolean;
  ultimoTeste: {
    status: StatusTesteWhatsapp;
    em: string;
    erro: string | null;
    destinatario: string;
    referencia: string | null;
    enviadaEm: string | null;
    entregueEm: string | null;
    lidaEm: string | null;
    proprioNumero: boolean;
    /** Como foi a segunda mensagem. null ou ausente = não havia. */
    segunda?: 'ENVIANDO' | 'ENVIADA' | 'FALHOU' | 'INCERTO' | null;
  } | null;
}

export interface WhatsappCorretora extends Pick<SituacaoWhatsapp, 'corretorId' | 'estado' | 'numero' | 'motivo' | 'modo' | 'ultimaConexaoEm' | 'desconectadaEm'> {
  corretorNome: string;
}

/** O que sai de verdade para o cliente do último lead aceito. `impedimento`: por que não dá para enviar (null = dá). */
export interface PreviaCliente {
  leadId: string;
  nome: string | null;
  telefone: string | null;
  texto: string | null;
  segunda?: string | null;
  imagens: string[];
  impedimento: string | null;
}

/** O teste de envio. Fora de `cliente`, é o que vai para o número de teste, sem dados pessoais. */
export interface PreviaTeste {
  cliente: PreviaCliente | null;
  pronto: boolean;
  impedimentos: string[];
  avisos: string[];
  referencia: { mdvop: string | null; empreendimento: string | null; aceitoEm: string } | null;
  destinatario: string | null;
  proprioNumero: boolean;
  texto: string | null;
  segunda?: string | null;
  imagens: string[];
  link: string | null;
  modelo: string | null;
  /** Garante que sai exatamente o que foi mostrado. */
  assinatura: string;
}

export type EventoTelegram = 'NOVO_LEAD' | 'LEAD_ACEITO' | 'MENSAGEM_ENVIADA' | 'RESPOSTA_CLIENTE' | 'ERRO' | 'SESSAO_EXPIRADA' | 'ROBO_PARADO' | 'LEMBRETE';

export interface ConexaoTelegram {
  estado: EstadoConexao;
  ativo: boolean;
  configurado: boolean;
  chatId: string | null;
  nomeBot: string | null;
  eventos: EventoTelegram[];
  ultimaVerificacaoEm: string | null;
  detalhe: string;
}

export interface Conexoes {
  portal: ConexaoPortal;
  whatsapp: ConexaoWhatsapp;
  telegram: ConexaoTelegram;
}

export interface MensagemEnviada {
  id: string;
  telefone: string;
  clienteNome: string | null;
  conteudo: string;
  status: StatusMensagem;
  criadaEm: string;
  enviadaEm: string | null;
  erro: string | null;
}

// --------------------------------------------------------------------------- empreendimentos / books

export type StatusEmpreendimento = 'AGUARDANDO_PROCESSAMENTO' | 'PROCESSANDO' | 'AGUARDANDO_REVISAO' | 'APROVADO' | 'ERRO';

export interface Empreendimento {
  id: string;
  nome: string;
  cidade: string | null;
  estado: string | null;
  bairro: string | null;
  status: StatusEmpreendimento;
  resumoCurto: string | null;
  tipologias: number;
  itens: number;
  temBook: boolean;
  atualizadoEm: string;
}

export interface Tipologia {
  id: string;
  rotulo: string;
  areaPrivativaM2: number | null;
  quartos: number | null;
  suites: number | null;
  vagas: number | null;
  conferir: boolean;
  status: 'PENDENTE' | 'APROVADO' | 'REJEITADO';
}

export interface ItemComercial {
  id: string;
  categoria: string;
  valor: string;
  conferir: boolean;
  status: 'PENDENTE' | 'APROVADO' | 'REJEITADO';
}

export interface EmpreendimentoDetalhe extends Empreendimento {
  nomeComercial: string | null;
  endereco: string | null;
  descricao: string | null;
  resumoComercial: string | null;
  previsaoEntrega: string | null;
  linkOficial: string | null;
  /** Há imagem antiga guardada no servidor (antes do Cloudinary). */
  temImagem: boolean;
  /** Página oficial do empreendimento no site (vai em {link_empreendimento}). */
  linkSite: string | null;
  /** Texto escrito para o WhatsApp; tem prioridade em {informacoes}. */
  descricaoWhatsapp: string | null;
  /** Imagens comerciais (Cloudinary), na ordem cadastrada. */
  imagens: ImagemEmpreendimento[];
  cloudinaryConfigurado: boolean;
  revisadoPor: string | null;
  revisadoEm: string | null;
  book: { id: string; arquivo: string; paginas: number | null; processadoEm: string | null; tamanhoBytes: number | null } | null;
  tipologiasLista: Tipologia[];
  itensLista: ItemComercial[];
  pendencias: number;
}

export interface EdicaoEmpreendimento {
  nome?: string;
  nomeComercial?: string | null;
  cidade?: string | null;
  estado?: string | null;
  bairro?: string | null;
  endereco?: string | null;
  resumoCurto?: string | null;
  resumoComercial?: string | null;
  previsaoEntrega?: string | null;
  linkOficial?: string | null;
  linkSite?: string | null;
  descricaoWhatsapp?: string | null;
}

export interface ImagemEmpreendimento {
  id: string;
  url: string;
  ordem: number;
  /** Vai primeiro (cabeçalho do template da Meta). */
  principal: boolean;
  enviarWhatsapp: boolean;
  largura: number | null;
  altura: number | null;
  formato: string | null;
  bytes: number | null;
  noCloudinary: boolean;
}

export type SituacaoImagem = 'ASSOCIADA' | 'NOVA' | 'PENDENTE' | 'FORA_DO_PADRAO' | 'AUSENTE';

/** Um arquivo da pasta de empreendimentos do Cloudinary. */
export interface ImagemCloudinary {
  publicId: string;
  arquivo: string;
  url: string;
  /** 1 = principal, 2 = complementar. */
  numero: number | null;
  situacao: SituacaoImagem;
  empreendimento: { id: string; nome: string } | null;
  enviarWhatsapp: boolean | null;
  motivo: string | null;
  candidatos: { id: string; nome: string }[];
}

export interface SincronizacaoImagens {
  /** false = só uma consulta: nada foi gravado. */
  aplicada: boolean;
  pasta: string;
  itens: ImagemCloudinary[];
  resumo: Record<SituacaoImagem, number>;
}

export interface ProcessamentoBooks {
  emAndamento: boolean;
  etapa: string;
  total: number;
  concluidos: number;
  atual: string | null;
  erros: { arquivo: string; erro: string }[];
  iniciadoEm: string | null;
  concluidoEm: string | null;
}

// --------------------------------------------------------------------------- mensagens

export interface ModeloMensagem {
  id: string;
  nome: string;
  /** Primeira mensagem. */
  corpo: string;
  /** Segunda mensagem, enviada logo depois da primeira. null ou ausente = não há. */
  segundaMensagem?: string | null;
  /** RESERVA = com empreendimento, usada quando faltam imagens para a padrão. */
  escopo: 'PADRAO' | 'RESERVA' | 'GENERICA' | 'EMPREENDIMENTO';
  empreendimentoId: string | null;
  empreendimentoNome: string | null;
  /** RASCUNHO = só prévia/cópia manual · APROVADO = template aprovado pela Meta (envio automático). */
  statusMeta: StatusMeta;
  nomeTemplateMeta: string | null;
  ativo: boolean;
  /** Acompanha as imagens selecionadas do empreendimento. */
  comImagens: boolean;
  versao: number;
  /** Nova versão em edição de um modelo aprovado (a aprovada continua em uso até esta ser aprovada). */
  edicao: { corpo: string; segundaMensagem?: string | null; statusMeta: StatusMeta; nomeTemplateMeta: string | null; atualizadoEm: string } | null;
  atualizadoEm: string;
}

export type StatusMeta = 'RASCUNHO' | 'PENDENTE' | 'APROVADO' | 'REJEITADO';

export type ModeloEntrada = Pick<ModeloMensagem, 'nome' | 'corpo' | 'segundaMensagem' | 'escopo' | 'empreendimentoId' | 'statusMeta' | 'nomeTemplateMeta' | 'ativo' | 'comImagens'>;

export interface PreviaMensagem {
  texto: string;
  /** null = o cliente recebe só a primeira (o modelo não tem a segunda ou falta o link). */
  segunda?: string | null;
  variaveis: Record<string, string>;
  faltando: string[];
  /** O que falta para a segunda mensagem sair. */
  faltandoSegunda?: string[];
  /** Imagens que acompanham a mensagem (só do próprio empreendimento). */
  imagens?: string[];
  link?: string | null;
  /** Materiais do empreendimento que faltam (link do site, imagens…). */
  pendencias?: string[];
  modelo?: string | null;
}

// --------------------------------------------------------------------------- aceite automático e plantões

export type ModoAceite = 'ATIVADO_24H' | 'DESATIVADO' | 'PLANTOES';
export type EstadoAceite = 'CAPTANDO' | 'CONECTANDO' | 'SEM_CONEXAO' | 'AGUARDANDO_PLANTAO' | 'DESATIVADO' | 'PAUSADO_SUPORTE';

export interface Plantao {
  id: string;
  inicio: string;
  fim: string;
  /** AAAA-MM-DD e HH:MM no horário de Brasília. */
  data: string;
  horaInicio: string;
  horaFim: string;
  atravessaMeiaNoite: boolean;
  observacao: string | null;
  emAndamento: boolean;
}

export interface AceiteAutomatico {
  modo: ModoAceite;
  fuso: string;
  /** Estado real (pode diferir da escolha, ex.: sem conexão com o GO MD). */
  estado: EstadoAceite;
  mensagem: string;
  plantaoAtual: Plantao | null;
  proximosPlantoes: Plantao[];
  atualizadoEm: string;
}

export interface EntradaPlantao {
  data: string;
  horaInicio: string;
  horaFim: string;
  observacao?: string | null;
}

// --------------------------------------------------------------------------- corretores (admin)

export interface CorretorResumo {
  id: string;
  nome: string;
  email: string | null;
  telefone: string | null;
  status: 'ATIVO' | 'PAUSADO' | 'INATIVO';
  situacao: SituacaoAtendimento;
  leadsHoje: number;
  leadsMes: number;
  ultimoHeartbeatEm: string | null;
  errosAbertos: number;
  criadoEm: string;
}

export interface NovoCorretor {
  nome: string;
  email: string;
  telefone?: string;
}

// --------------------------------------------------------------------------- atividades / logs / notificações

export type Gravidade = 'INFO' | 'SUCESSO' | 'AVISO' | 'ERRO';

export interface Atividade {
  id: string;
  corretorId: string | null;
  tipo: string;
  titulo: string;
  descricao: string | null;
  gravidade: Gravidade;
  origem: 'ROBO' | 'USUARIO' | 'SISTEMA';
  usuario: string | null;
  tecnico: boolean;
  ocorridoEm: string;
}

export interface FiltroAtividades {
  corretorId?: string;
  tipo?: string;
  gravidade?: Gravidade;
  inicio?: string;
  fim?: string;
  tecnico?: boolean;
  limite?: number;
}

export interface LogTecnico {
  id: string;
  origem: 'OCORRENCIA' | 'AUDITORIA' | 'HEARTBEAT';
  nivel: 'DEBUG' | 'INFO' | 'AVISO' | 'ERRO' | 'CRITICO';
  categoria: string;
  mensagem: string;
  detalhes: string | null;
  corretorNome: string | null;
  quantidade: number;
  ocorridoEm: string;
}

export interface Notificacao {
  id: string;
  titulo: string;
  mensagem: string;
  gravidade: Gravidade;
  lida: boolean;
  criadaEm: string;
  link: string | null;
}

export interface EstadoMonitoramento {
  corretorId: string;
  corretorNome: string;
  estadoRobo: EstadoAutomacao;
  detalhe: string;
  instancia: string | null;
  ultimoHeartbeatEm: string | null;
  iniciadoEm: string | null;
  /** Servidor + navegador do robô. */
  memoriaMb: number | null;
  memoriaLimiteMb?: number | null;
  reinicios: number;
  ultimoErro: string | null;
  heartbeats: { em: string; ok: boolean }[];
}

export interface InfoSistema {
  versao: string;
  ambiente: string;
  instancia: string;
  iniciadoEm: string;
  bancoConectado: boolean;
  acoesReaisPortal: boolean;
  envioRealWhatsapp: boolean;
  armazenamentoBooks: string;
  fusoPadrao: string;
}

export interface UsuarioAdmin {
  id: string;
  nome: string;
  email: string;
  papel: Papel;
  ativo: boolean;
  corretorNome: string | null;
  ultimoAcessoEm: string | null;
}
