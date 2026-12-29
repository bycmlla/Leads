import type {
  AceiteAutomatico, EntradaPlantao, ImagemEmpreendimento, ModoAceite,
  Atividade, AtualizacaoLead, ChaveAutomacao, Conexoes, ConexaoTelegram, ConfigWhatsapp, CorretorResumo, Dashboard, EdicaoEmpreendimento,
  Empreendimento, EmpreendimentoDetalhe, EstadoMonitoramento, EventoTelegram, FiltroAtividades, FiltroLeads, Horarios, InfoSistema,
  ItemDiagnostico, Lead, LeadDetalhe, LogTecnico, MensagemEnviada, ModeloEntrada, ModeloMensagem, ModoWhatsapp, Notificacao, NovoCorretor, NovoLead,
  Pagina, PainelAutomacoes, Papel, Periodo, PreviaMensagem, PreviaTeste, ProcessamentoBooks, ResultadoTeste, Sessao,
  SincronizacaoImagens, SituacaoWhatsapp, StatusOperacao, StatusTesteWhatsapp, Usuario, UsuarioAdmin, WhatsappCorretora,
} from '@/types';

/** Evento de atualização em tempo real (SSE no backend; BroadcastChannel no modo demonstração). */
export interface EventoTempoReal {
  tipo: 'lead' | 'automacao' | 'atividade' | 'notificacao' | 'conexao' | 'empreendimento' | 'books';
  corretorId: string | null;
  titulo?: string;
  mensagem?: string;
  /** Etapa da simulação de lead (modo demonstração). */
  etapaSimulacao?: number;
}

/**
 * Contrato único usado pelas telas. Duas implementações:
 *  • HttpApi — API REST real (backend);
 *  • DemoApi — dados fictícios isolados no navegador.
 * O backend valida permissões; o frontend apenas esconde o que o perfil não usa.
 */
export interface Api {
  readonly modo: 'demo' | 'real';
  // autenticação
  login(email: string, senha: string, papel?: Papel): Promise<Sessao>;
  me(): Promise<Usuario>;
  logout(): Promise<void>;
  atualizarPerfil(dados: { nome?: string; telefone?: string | null }): Promise<Usuario>;
  alterarSenha(atual: string, nova: string): Promise<void>;

  // operação e dashboard
  statusOperacao(corretorId?: string): Promise<StatusOperacao>;
  dashboard(periodo: Periodo, corretorId?: string): Promise<Dashboard>;

  // leads
  leads(filtro: FiltroLeads): Promise<Pagina<Lead>>;
  lead(id: string): Promise<LeadDetalhe>;
  criarLead(dados: NovoLead): Promise<Lead>;
  atualizarLead(id: string, dados: AtualizacaoLead): Promise<LeadDetalhe>;
  /** Envia a mensagem pronta para o celular do cliente, pelo WhatsApp conectado. */
  enviarMensagemLead(id: string): Promise<{ mensagem: string }>;
  /** A corretora confirma que enviou a mensagem pelo próprio WhatsApp. */
  confirmarEnvioMensagem(id: string): Promise<LeadDetalhe>;
  registrarInteracao(id: string, dados: { tipo: 'NOTA' | 'CONTATO' | 'RETORNO'; descricao: string }): Promise<LeadDetalhe>;
  atendimentos(corretorId?: string): Promise<{ retornos: Lead[]; atividades: Atividade[] }>;

  // empreendimentos e books
  opcoesEmpreendimentos(): Promise<{ id: string; nome: string }[]>;
  empreendimentos(busca?: string): Promise<Empreendimento[]>;
  empreendimento(id: string): Promise<EmpreendimentoDetalhe>;
  criarEmpreendimento(dados: EdicaoEmpreendimento & { nome: string }): Promise<Empreendimento>;
  editarEmpreendimento(id: string, dados: EdicaoEmpreendimento): Promise<EmpreendimentoDetalhe>;
  aprovarEmpreendimento(id: string): Promise<EmpreendimentoDetalhe>;
  enviarBooks(arquivos: File[], aoProgresso?: (pct: number) => void): Promise<{ recebidos: string[]; rejeitados: { arquivo: string; motivo: string }[] }>;
  processarBooks(arquivos?: string[]): Promise<ProcessamentoBooks>;
  reprocessarEmpreendimento(id: string): Promise<ProcessamentoBooks>;
  progressoBooks(): Promise<ProcessamentoBooks>;
  urlBook(id: string): Promise<string | null>;
  urlImagem(id: string): Promise<string | null>;
  salvarImagem(id: string, imagem: File): Promise<EmpreendimentoDetalhe>;
  removerImagem(id: string): Promise<EmpreendimentoDetalhe>;
  previaEmpreendimento(id: string, corretorId?: string): Promise<PreviaMensagem>;
  // materiais comerciais (imagens no Cloudinary)
  enviarImagemEmpreendimento(id: string, imagem: File): Promise<ImagemEmpreendimento[]>;
  registrarImagemUrl(id: string, url: string): Promise<ImagemEmpreendimento[]>;
  atualizarImagemEmpreendimento(id: string, imagemId: string, dados: { enviarWhatsapp?: boolean; principal?: true }): Promise<ImagemEmpreendimento[]>;
  reordenarImagens(id: string, ids: string[]): Promise<ImagemEmpreendimento[]>;
  removerImagemEmpreendimento(id: string, imagemId: string): Promise<ImagemEmpreendimento[]>;
  // pasta de imagens do Cloudinary
  imagensCloudinary(): Promise<SincronizacaoImagens>;
  sincronizarImagens(): Promise<SincronizacaoImagens>;
  associarImagem(publicId: string, empreendimentoId: string): Promise<SincronizacaoImagens>;

  // aceite automático e plantões (a corretora gerencia os próprios; o admin informa o corretorId)
  aceite(corretorId?: string): Promise<AceiteAutomatico>;
  definirModoAceite(modo: ModoAceite, corretorId?: string): Promise<AceiteAutomatico>;
  criarPlantao(dados: EntradaPlantao, corretorId?: string): Promise<AceiteAutomatico>;
  editarPlantao(id: string, dados: EntradaPlantao, corretorId?: string): Promise<AceiteAutomatico>;
  removerPlantao(id: string, corretorId?: string): Promise<AceiteAutomatico>;

  // corretores
  corretores(): Promise<CorretorResumo[]>;
  criarCorretor(dados: NovoCorretor): Promise<{ corretor: CorretorResumo; senhaInicial: string }>;
  atualizarCorretor(id: string, dados: Partial<NovoCorretor> & { status?: CorretorResumo['status'] }): Promise<CorretorResumo>;
  redefinirSenhaCorretor(id: string): Promise<{ senhaTemporaria: string }>;

  // automações
  automacoes(corretorId: string): Promise<PainelAutomacoes>;
  configurarAutomacao(corretorId: string, chave: ChaveAutomacao, habilitada: boolean): Promise<PainelAutomacoes>;
  comandoOperacao(corretorId: string, comando: 'start' | 'stop' | 'restart' | 'pause' | 'resume'): Promise<PainelAutomacoes>;
  testarAutomacao(corretorId: string, chave: ChaveAutomacao): Promise<ResultadoTeste>;
  diagnostico(corretorId: string): Promise<ItemDiagnostico[]>;

  // horários
  horarios(corretorId: string): Promise<Horarios>;
  salvarHorarios(corretorId: string, dados: Omit<Horarios, 'foraDoHorario' | 'proximaMudanca'>): Promise<Horarios>;

  // conexões
  conexoes(corretorId: string): Promise<Conexoes>;
  comandoPortal(corretorId: string, comando: 'conectar' | 'desconectar' | 'reconectar' | 'testar'): Promise<ResultadoTeste>;
  salvarCredenciaisPortal(corretorId: string, dados: { usuario: string; senha: string }): Promise<Conexoes>;
  salvarWhatsapp(corretorId: string, dados: ConfigWhatsapp): Promise<Conexoes>;
  comandoWhatsapp(corretorId: string, comando: 'testar' | 'desconectar' | 'reconectar'): Promise<ResultadoTeste>;
  mensagemTesteWhatsapp(corretorId: string, telefone: string): Promise<ResultadoTeste>;
  mensagensWhatsapp(corretorId: string): Promise<MensagemEnviada[]>;

  // WhatsApp da corretora (ela gerencia a própria conexão; o admin informa o corretorId)
  whatsapp(corretorId?: string): Promise<SituacaoWhatsapp>;
  parearWhatsapp(dados: { modo: 'qr' | 'codigo'; telefone?: string }, corretorId?: string): Promise<SituacaoWhatsapp>;
  cancelarPareamentoWhatsapp(corretorId?: string): Promise<SituacaoWhatsapp>;
  reconectarWhatsapp(corretorId?: string): Promise<SituacaoWhatsapp>;
  desconectarWhatsapp(corretorId?: string): Promise<SituacaoWhatsapp & { aviso: string | null }>;
  previaTesteWhatsapp(corretorId?: string): Promise<PreviaTeste>;
  enviarTesteWhatsapp(assinatura: string, corretorId?: string): Promise<{ ok: boolean; status: StatusTesteWhatsapp; mensagem: string }>;
  whatsappCorretoras(): Promise<WhatsappCorretora[]>;
  definirModoWhatsapp(corretorId: string, dados: { modo: ModoWhatsapp; consentimento?: boolean }): Promise<SituacaoWhatsapp>;
  definirLimiteWhatsapp(corretorId: string, limite: number): Promise<SituacaoWhatsapp>;

  salvarTelegram(corretorId: string, dados: { botToken?: string; chatId: string; ativo: boolean; eventos: EventoTelegram[] }): Promise<ConexaoTelegram>;
  comandoTelegram(corretorId: string, comando: 'testar' | 'notificacao-teste'): Promise<ResultadoTeste>;

  // mensagens
  modelos(corretorId: string): Promise<ModeloMensagem[]>;
  salvarModelo(corretorId: string, dados: ModeloEntrada, id?: string): Promise<ModeloMensagem>;
  definirModeloPadrao(corretorId: string, id: string): Promise<ModeloMensagem[]>;
  previaModelo(corretorId: string, corpo: string, contexto: { segundaMensagem?: string | null; empreendimentoId?: string | null; nomeCliente?: string; comImagens?: boolean }): Promise<PreviaMensagem>;
  duplicarModelo(corretorId: string, id: string): Promise<ModeloMensagem>;
  excluirModelo(corretorId: string, id: string): Promise<ModeloMensagem[]>;
  descartarEdicaoModelo(corretorId: string, id: string): Promise<ModeloMensagem>;
  sincronizarModeloMeta(corretorId: string, id: string): Promise<{ modelo: ModeloMensagem; statusMeta: string }>;

  // histórico, logs e monitoramento
  atividades(filtro: FiltroAtividades): Promise<Atividade[]>;
  logsTecnicos(filtro: { corretorId?: string; nivel?: string; busca?: string }): Promise<LogTecnico[]>;
  monitoramento(): Promise<EstadoMonitoramento[]>;
  sistema(): Promise<InfoSistema>;
  usuarios(): Promise<UsuarioAdmin[]>;
  criarAdmin(dados: { nome: string; email: string }): Promise<{ usuario: UsuarioAdmin; senhaInicial: string }>;
  alternarUsuario(id: string, ativo: boolean): Promise<UsuarioAdmin>;

  // notificações
  notificacoes(): Promise<Notificacao[]>;
  marcarNotificacoesLidas(ids?: string[]): Promise<void>;

  // tempo real
  assinar(aoEvento: (e: EventoTempoReal) => void): () => void;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly codigo?: string,
  ) {
    super(message);
  }
}

/** Backend fora do ar / sem rede. Nunca é substituído por dados fictícios. */
export class BackendOfflineError extends ApiError {
  constructor() {
    super('Não foi possível falar com o servidor. O backend está desconectado.', 0, 'BACKEND_OFFLINE');
  }
}
