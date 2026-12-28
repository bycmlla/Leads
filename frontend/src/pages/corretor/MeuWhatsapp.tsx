import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { PageHeader } from '@/components/common/PageHeader';
import { ConectarWhatsapp } from '@/components/whatsapp/ConectarWhatsapp';
import { useWhatsapp } from '@/components/whatsapp/IndicadorWhatsapp';
import { TesteEnvio } from '@/components/whatsapp/TesteEnvio';
import { useCorretorEscopo } from '@/hooks/useEscopo';

export function MeuWhatsapp() {
  const { corretorId } = useCorretorEscopo();
  const q = useWhatsapp(corretorId);
  return (
    <div>
      <PageHeader titulo="Meu WhatsApp" descricao="Conexão usada no primeiro contato com cada novo lead. Depois dele, a conversa é toda sua, no celular." />
      {q.data && !q.isError ? (
        <div className="grid items-start gap-4 xl:grid-cols-[1.5fr_1fr]">
          <ConectarWhatsapp key={corretorId} s={q.data} corretorId={corretorId} />
          <TesteEnvio s={q.data} corretorId={corretorId} />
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
