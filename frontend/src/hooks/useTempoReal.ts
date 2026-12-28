import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { api, type EventoTempoReal } from '@/api';
import { useAuth } from '@/auth/AuthContext';

const CHAVES: Record<EventoTempoReal['tipo'], string[][]> = {
  lead: [['leads'], ['lead'], ['dashboard'], ['atendimentos'], ['atividades'], ['corretores'], ['notificacoes'], ['mensagens-whatsapp'], ['whatsapp-conexao'], ['whatsapp-previa']],
  automacao: [['automacoes'], ['operacao'], ['monitoramento'], ['atividades'], ['horarios'], ['corretores']],
  atividade: [['atividades'], ['logs']],
  notificacao: [['notificacoes'], ['dashboard'], ['leads']],
  conexao: [['conexoes'], ['operacao'], ['automacoes'], ['whatsapp-conexao'], ['whatsapp-corretoras'], ['whatsapp-previa']],
  empreendimento: [['empreendimentos'], ['empreendimento'], ['opcoes-empreendimentos'], ['whatsapp-previa']],
  books: [['books-progresso'], ['empreendimentos']],
};

/**
 * Atualização automática do painel: SSE (backend real) ou BroadcastChannel (demonstração).
 * Invalida só as consultas afetadas; mostra aviso discreto quando chega um cliente novo.
 */
export function useTempoReal() {
  const qc = useQueryClient();
  const { usuario } = useAuth();
  useEffect(() => {
    if (!usuario) return;
    return api.assinar((ev) => {
      if (usuario.papel === 'CORRETOR' && ev.corretorId && ev.corretorId !== usuario.corretorId) return;
      for (const chave of CHAVES[ev.tipo] ?? []) void qc.invalidateQueries({ queryKey: chave });
      const ehCorretora = usuario.papel === 'CORRETOR';
      if (ev.etapaSimulacao === 4 && ehCorretora) toast.success('Novo cliente recebido', { description: ev.mensagem });
      else if (ev.etapaSimulacao === 7 && ehCorretora) toast('Mensagem de boas-vindas enviada', { description: ev.mensagem });
      else if (!ev.etapaSimulacao && ev.titulo) toast(ev.titulo, { description: ev.mensagem });
    });
  }, [qc, usuario]);
}
