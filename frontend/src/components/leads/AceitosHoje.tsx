import { UserCheck } from 'lucide-react';
import { LinhasCarregando } from '@/components/common/Estados';
import { SecaoCard } from '@/components/common/PageHeader';
import { formatarHora } from '@/lib/format';
import type { LeadAceito } from '@/types';

/** "5 leads aceitos automaticamente hoje" com horário e nome; clicar abre a ficha. */
export function AceitosHoje({ itens, aoAbrir }: { itens?: LeadAceito[]; aoAbrir: (leadId: string) => void }) {
  const n = itens?.length ?? 0;
  return (
    <SecaoCard titulo={!itens ? 'Leads aceitos automaticamente hoje' : n === 0 ? 'Nenhum lead aceito automaticamente hoje' : `${n} ${n === 1 ? 'lead aceito' : 'leads aceitos'} automaticamente hoje`}>
      {!itens ? (
        <LinhasCarregando linhas={2} />
      ) : !n ? (
        <p className="text-sm text-muted-foreground">Assim que o robô aceitar um lead no portal, o horário e o nome aparecem aqui.</p>
      ) : (
        <ul className="max-h-72 divide-y overflow-y-auto scroll-thin" aria-live="polite">
          {itens.map((x) => {
            const conteudo = (
              <>
                <UserCheck className="size-4 shrink-0 text-success" aria-hidden />
                <span className="tabular shrink-0 font-medium">{formatarHora(x.em)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {x.nome ?? 'Buscando o nome no portal…'}
                  {x.empreendimento && <span className="text-muted-foreground"> · {x.empreendimento}</span>}
                </span>
              </>
            );
            return (
              <li key={x.id}>
                {x.leadId ? (
                  <button type="button" onClick={() => aoAbrir(x.leadId!)} className="flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left text-sm hover:bg-accent/40">
                    {conteudo}
                  </button>
                ) : (
                  <div className="flex items-center gap-3 px-2 py-2.5 text-sm">{conteudo}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SecaoCard>
  );
}
