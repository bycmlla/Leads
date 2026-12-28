import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { PageHeader } from '@/components/common/PageHeader';
import { ConectarWhatsapp } from '@/components/whatsapp/ConectarWhatsapp';
import { useWhatsapp } from '@/components/whatsapp/IndicadorWhatsapp';
import { useCorretorEscopo } from '@/hooks/useEscopo';

export function MeuWhatsapp() {
  const { corretorId } = useCorretorEscopo();
  const q = useWhatsapp(corretorId);
  return (
    <div>
      <PageHeader titulo="Meu WhatsApp" descricao="Conexão usada no primeiro contato com cada novo lead. Depois dele, a conversa é toda sua, no celular." />
      {q.data && !q.isError ? (
        <div className="max-w-4xl">
          <ConectarWhatsapp key={corretorId} s={q.data} corretorId={corretorId} />
        </div>
      ) : q.error ? (
        <div className="card-surface">
          <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
        </div>
      ) : (
        <LinhasCarregando linhas={6} />
      )}
    </div>
  );
}
