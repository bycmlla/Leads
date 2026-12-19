import { ClientesPagina } from '@/components/leads/ClientesPagina';
import { useCorretorEscopo } from '@/hooks/useEscopo';

export function Clientes() {
  const { corretorId } = useCorretorEscopo();
  return <ClientesPagina corretorId={corretorId} />;
}
