import type { EstadoAutomacao, EstadoConexao, Etapa, Gravidade, SituacaoAtendimento, StatusEmpreendimento, StatusMensagem } from '@/types';

export type Tom = 'neutro' | 'roxo' | 'sucesso' | 'aviso' | 'perigo' | 'info';

export const ETAPAS: Etapa[] = ['NOVO', 'AGUARDANDO_CONTATO', 'CONTATADO', 'EM_ATENDIMENTO', 'VISITA_AGENDADA', 'EM_NEGOCIACAO', 'VENDA_REALIZADA', 'SEM_INTERESSE', 'PERDIDO'];

export const ETAPA: Record<Etapa, { rotulo: string; tom: Tom }> = {
  NOVO: { rotulo: 'Novo lead', tom: 'roxo' },
  AGUARDANDO_CONTATO: { rotulo: 'Aguardando contato', tom: 'aviso' },
  CONTATADO: { rotulo: 'Contatado', tom: 'info' },
  EM_ATENDIMENTO: { rotulo: 'Em atendimento', tom: 'info' },
  VISITA_AGENDADA: { rotulo: 'Visita agendada', tom: 'roxo' },
  EM_NEGOCIACAO: { rotulo: 'Em negociação', tom: 'roxo' },
  VENDA_REALIZADA: { rotulo: 'Venda realizada', tom: 'sucesso' },
  SEM_INTERESSE: { rotulo: 'Sem interesse', tom: 'neutro' },
  PERDIDO: { rotulo: 'Perdido', tom: 'perigo' },
};

export const STATUS_MENSAGEM: Record<StatusMensagem, { rotulo: string; tom: Tom }> = {
  SEM_MENSAGEM: { rotulo: 'Sem mensagem', tom: 'neutro' },
  PREPARADA: { rotulo: 'Preparada (não enviada)', tom: 'aviso' },
  ENFILEIRADA: { rotulo: 'Na fila de envio', tom: 'info' },
  ENVIADA: { rotulo: 'Enviada', tom: 'info' },
  ENTREGUE: { rotulo: 'Entregue', tom: 'sucesso' },
  LIDA: { rotulo: 'Lida', tom: 'sucesso' },
  FALHOU: { rotulo: 'Falhou', tom: 'perigo' },
  CANCELADA: { rotulo: 'Cancelada', tom: 'neutro' },
};

export const ENVIADAS: StatusMensagem[] = ['ENVIADA', 'ENTREGUE', 'LIDA'];

export const ESTADO_AUTOMACAO: Record<EstadoAutomacao, { rotulo: string; tom: Tom }> = {
  ATIVO: { rotulo: 'Ativo', tom: 'sucesso' },
  PAUSADO: { rotulo: 'Pausado', tom: 'aviso' },
  INICIANDO: { rotulo: 'Iniciando', tom: 'info' },
  AGUARDANDO_CONFIGURACAO: { rotulo: 'Aguardando configuração', tom: 'aviso' },
  RECONECTANDO: { rotulo: 'Reconectando', tom: 'info' },
  DESCONECTADO: { rotulo: 'Desconectado', tom: 'perigo' },
  ERRO: { rotulo: 'Erro', tom: 'perigo' },
  INDISPONIVEL: { rotulo: 'Indisponível', tom: 'neutro' },
  DESLIGADO: { rotulo: 'Desligado', tom: 'neutro' },
};

export const ESTADO_CONEXAO: Record<EstadoConexao, { rotulo: string; tom: Tom }> = {
  CONECTADO: { rotulo: 'Conectado', tom: 'sucesso' },
  DESCONECTADO: { rotulo: 'Desconectado', tom: 'perigo' },
  CONECTANDO: { rotulo: 'Conectando', tom: 'info' },
  ERRO: { rotulo: 'Erro', tom: 'perigo' },
  NAO_CONFIGURADO: { rotulo: 'Não configurado', tom: 'neutro' },
};

export const SITUACAO: Record<SituacaoAtendimento, { rotulo: string; descricao: string; tom: Tom }> = {
  FUNCIONANDO: { rotulo: 'Atendimento automático em funcionamento', descricao: 'Seus novos leads estão sendo recebidos e atendidos automaticamente.', tom: 'sucesso' },
  PAUSADO: { rotulo: 'Atendimento automático pausado', descricao: 'O atendimento automático está pausado no momento. A equipe CodeIn acompanha a operação.', tom: 'aviso' },
  INDISPONIVEL: { rotulo: 'Atendimento temporariamente indisponível', descricao: 'Estamos restabelecendo o atendimento automático. Nenhuma ação é necessária da sua parte.', tom: 'perigo' },
};

export const STATUS_EMPREENDIMENTO: Record<StatusEmpreendimento, { rotulo: string; tom: Tom }> = {
  AGUARDANDO_PROCESSAMENTO: { rotulo: 'Aguardando processamento', tom: 'neutro' },
  PROCESSANDO: { rotulo: 'Processando', tom: 'info' },
  AGUARDANDO_REVISAO: { rotulo: 'Aguardando revisão', tom: 'aviso' },
  APROVADO: { rotulo: 'Aprovado', tom: 'sucesso' },
  ERRO: { rotulo: 'Erro', tom: 'perigo' },
};

export const GRAVIDADE: Record<Gravidade, { rotulo: string; tom: Tom }> = {
  INFO: { rotulo: 'Informação', tom: 'info' },
  SUCESSO: { rotulo: 'Sucesso', tom: 'sucesso' },
  AVISO: { rotulo: 'Aviso', tom: 'aviso' },
  ERRO: { rotulo: 'Erro', tom: 'perigo' },
};

export const DIAS_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
