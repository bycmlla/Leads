import { useParams } from 'react-router';
import { useAuth } from '@/auth/AuthContext';

/**
 * Corretor cujos dados a tela mostra:
 *  • corretora logada → o próprio (a API ignora/valida o parâmetro);
 *  • administrador em "Visualizar como corretor" → o corretor da URL;
 *  • administrador nas telas administrativas → o corretor selecionado no cabeçalho.
 */
export function useCorretorEscopo(): { corretorId: string | undefined; visualizando: boolean; pronto: boolean } {
  const { usuario, corretorSelecionado } = useAuth();
  const params = useParams();
  if (usuario?.papel === 'CORRETOR') return { corretorId: usuario.corretorId ?? undefined, visualizando: false, pronto: true };
  if (params.corretorId) return { corretorId: params.corretorId, visualizando: true, pronto: true };
  return { corretorId: corretorSelecionado ?? undefined, visualizando: false, pronto: !!corretorSelecionado };
}
