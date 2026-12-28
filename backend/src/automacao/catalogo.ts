/**
 * Catálogo das automações. "implementada" diz se a ação REAL pode ser ligada neste servidor:
 * integrações não implementadas/validadas ficam bloqueadas (o painel mostra o motivo e o backend
 * recusa a ativação). Nada aqui é simulado.
 */
import { AMBIENTE } from '../servidor/ambiente';

export const CHAVES_AUTOMACAO = [
  'monitoramento_portal',
  'manter_online',
  'aceite_automatico',
  'captura_dados',
  'armazenamento',
  'identificacao_empreendimento',
  'geracao_mensagens',
  'envio_whatsapp',
  'registro_portal',
  'notificacoes_telegram',
  'lembretes',
] as const;

export type ChaveAutomacao = (typeof CHAVES_AUTOMACAO)[number];

export type EstadoAutomacao = 'ATIVO' | 'PAUSADO' | 'INICIANDO' | 'AGUARDANDO_CONFIGURACAO' | 'RECONECTANDO' | 'DESCONECTADO' | 'ERRO' | 'INDISPONIVEL' | 'DESLIGADO';

export interface DefinicaoAutomacao {
  chave: ChaveAutomacao;
  nome: string;
  descricao: string;
  testavel: boolean;
  /** Automações das quais esta depende para funcionar. */
  depende: ChaveAutomacao[];
}

export const AUTOMACOES: DefinicaoAutomacao[] = [
  { chave: 'monitoramento_portal', nome: 'Monitoramento do Portal GO', descricao: 'Mantém uma sessão do Portal GO aberta no servidor e acompanha as oportunidades da corretora (somente leitura).', testavel: true, depende: [] },
  { chave: 'manter_online', nome: 'Manter status Online', descricao: 'Deixa o próprio portal manter a corretora "Online" para participar da roleta de leads.', testavel: false, depende: ['monitoramento_portal'] },
  { chave: 'aceite_automatico', nome: 'Aceite automático de leads', descricao: 'Aceita a oportunidade assim que o portal oferece o lead para a corretora. Ao ligar, liga também o status Online.', testavel: false, depende: ['monitoramento_portal', 'manter_online'] },
  { chave: 'captura_dados', nome: 'Captura dos dados do cliente', descricao: 'Lê nome, telefone, e-mail e empreendimento na lista de oportunidades e na ficha do cliente.', testavel: true, depende: ['monitoramento_portal'] },
  { chave: 'armazenamento', nome: 'Armazenamento no banco de dados', descricao: 'Guarda cada cliente e cada acontecimento no PostgreSQL, sem duplicar.', testavel: true, depende: [] },
  { chave: 'identificacao_empreendimento', nome: 'Identificação do empreendimento', descricao: 'Reconhece o empreendimento de interesse e usa somente as informações aprovadas dos books.', testavel: true, depende: [] },
  { chave: 'geracao_mensagens', nome: 'Geração de mensagens personalizadas', descricao: 'Monta a mensagem de boas-vindas a partir do modelo e dos dados aprovados do banco.', testavel: true, depende: [] },
  { chave: 'envio_whatsapp', nome: 'Envio automático pelo WhatsApp', descricao: 'Envia o primeiro contato pelo WhatsApp conectado da corretora ou pela API oficial (com template aprovado). Só vale em modo produção. No envio assistido (Conexões) esta automação não é usada.', testavel: true, depende: ['geracao_mensagens'] },
  { chave: 'registro_portal', nome: 'Registro no GO CRM', descricao: 'Depois do aceite, muda a ficha para "Lead em tentativa de contato". Depois do envio pelo WhatsApp, registra a anotação "Tentativa de contato". Nunca mexe em fases mais avançadas.', testavel: false, depende: ['monitoramento_portal', 'envio_whatsapp'] },
  { chave: 'notificacoes_telegram', nome: 'Notificações pelo Telegram', descricao: 'Avisa a corretora e a equipe no Telegram sobre novos clientes e problemas.', testavel: true, depende: [] },
  { chave: 'lembretes', nome: 'Lembretes de acompanhamento', descricao: 'Avisa no painel (e no Telegram, se ativo) quando chega a hora de um retorno agendado.', testavel: false, depende: [] },
];

export const definicao = (chave: ChaveAutomacao) => AUTOMACOES.find((a) => a.chave === chave)!;
export const ehChave = (v: unknown): v is ChaveAutomacao => typeof v === 'string' && (CHAVES_AUTOMACAO as readonly string[]).includes(v);

/** Bloqueios de ativação REAL neste servidor (travas de ambiente). null = pode ser ligada. */
export function motivoBloqueio(chave: ChaveAutomacao): string | null {
  switch (chave) {
    case 'manter_online':
      return AMBIENTE.portalAcoesReais
        ? null
        : 'Bloqueada por segurança: ficar Online exige que o servidor envie escritas ao Portal GO. Só pode ser liberada no servidor (PORTAL_ACOES_REAIS=true) após autorização formal da Moura Dubeux.';
    case 'aceite_automatico':
      return AMBIENTE.portalAcoesReais
        ? null
        : 'Bloqueada por segurança: o fluxo de aceite está preparado no código, mas ainda não foi validado com um lead real. A ativação real exige PORTAL_ACOES_REAIS=true no servidor e autorização formal.';
    case 'registro_portal':
      return AMBIENTE.portalAcoesReais ? null : 'Bloqueada por segurança: mudar a fase e registrar anotações grava no Portal GO. Exige PORTAL_ACOES_REAIS=true no servidor.';
    case 'envio_whatsapp':
      return AMBIENTE.whatsappEnvioReal || AMBIENTE.whatsappSimulador
        ? null
        : 'Envio real desligado no servidor (WHATSAPP_ENVIO_REAL=false). As mensagens ficam preparadas para a corretora copiar ou abrir no WhatsApp; nada é marcado como enviado sem confirmação.';
    default:
      return null;
  }
}

/** Aviso exibido mesmo quando liberada (ação real ainda não validada em produção). */
export function avisoNaoValidado(chave: ChaveAutomacao): string | null {
  if (chave === 'aceite_automatico' && AMBIENTE.portalAcoesReais) return 'Liberada no servidor, mas ainda não validada com um lead real. Acompanhe os primeiros aceites.';
  if (chave === 'registro_portal' && AMBIENTE.portalAcoesReais) return 'Liberada no servidor, mas ainda não validada em uma ficha real. Confira as primeiras no GO CRM.';
  if (chave === 'manter_online' && AMBIENTE.portalAcoesReais) return 'Liberada no servidor: o próprio portal responde ao Health-Check. Comportamento da roleta ainda em validação.';
  return null;
}
