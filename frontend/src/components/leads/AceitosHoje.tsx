import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, UserCheck, UserX } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { LinhasCarregando } from '@/components/common/Estados';
import { SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { Button } from '@/components/ui/button';
import { dataLocal, formatarData, formatarHora } from '@/lib/format';
import { somarDias } from '@/lib/periodos';
import { cn } from '@/lib/utils';
import type { LeadAceito } from '@/types';

/** Aceites dos 7 dias anteriores a hoje. A busca é pela chegada do lead, que pode ser bem antes do aceite: olha 30 dias. */
function useAceitosAnteriores(corretorId?: string): LeadAceito[] {
  const hoje = dataLocal();
  const { data } = useQuery({
    queryKey: ['leads', 'aceitos-anteriores', corretorId, hoje],
    queryFn: () => api.leads({ corretorId, inicio: somarDias(hoje, -30), fim: hoje, porPagina: 500 }),
  });
  const desde = somarDias(hoje, -7);
  return (data?.itens ?? [])
    .filter((l) => l.aceitoEm && dataLocal(l.aceitoEm) >= desde && dataLocal(l.aceitoEm) < hoje)
    .map((l) => ({ id: l.id, leadId: l.id, nome: l.nome, empreendimento: l.empreendimentoNome, em: l.aceitoEm!, descarte: l.descarte }))
    .sort((a, b) => b.em.localeCompare(a.em));
}

/** Busca de novo os aceites (de hoje e dos dias anteriores) sem recarregar a página. */
function BotaoAtualizarLista() {
  const qc = useQueryClient();
  const [buscando, setBuscando] = useState(false);
  const atualizar = async () => {
    setBuscando(true);
    try {
      await Promise.all([['dashboard'], ['leads', 'aceitos-anteriores']].map((queryKey) => qc.refetchQueries({ queryKey, type: 'active' }, { throwOnError: true })));
      toast.success('Lista de leads atualizada');
    } catch {
      toast.error('Não foi possível atualizar a lista', { description: 'Tente novamente em instantes.' });
    } finally {
      setBuscando(false);
    }
  };
  return (
    <Button variant="outline" size="sm" disabled={buscando} aria-label="Atualizar a lista de leads" onClick={() => void atualizar()}>
      <RefreshCw className={cn(buscando && 'animate-spin')} aria-hidden />
      {buscando ? 'Atualizando…' : 'Atualizar'}
    </Button>
  );
}

/** "5 leads aceitos automaticamente hoje" com horário e nome, e abaixo os dos dias anteriores; clicar abre a ficha. */
export function AceitosHoje({ itens, corretorId, aoAbrir, atualizavel }: { itens?: LeadAceito[]; corretorId?: string; aoAbrir: (leadId: string) => void; atualizavel?: boolean }) {
  const n = itens?.length ?? 0;
  const anteriores = useAceitosAnteriores(corretorId);
  return (
    <SecaoCard
      titulo={!itens ? 'Leads aceitos automaticamente hoje' : n === 0 ? 'Nenhum lead aceito automaticamente hoje' : `${n} ${n === 1 ? 'lead aceito' : 'leads aceitos'} automaticamente hoje`}
      acoes={atualizavel && <BotaoAtualizarLista />}
    >
      {!itens ? (
        <LinhasCarregando linhas={2} />
      ) : !n ? (
        <p className="text-sm text-muted-foreground">Assim que o robô aceitar um lead no portal, o horário e o nome aparecem aqui.</p>
      ) : (
        <Lista itens={itens} aoAbrir={aoAbrir} aoVivo />
      )}
      {anteriores.length > 0 && (
        <div className="mt-4 border-t pt-4">
          <h3 className="mb-1 text-sm font-semibold">
            {anteriores.length} {anteriores.length === 1 ? 'aceito' : 'aceitos'} nos 7 dias anteriores
          </h3>
          <Lista itens={anteriores} aoAbrir={aoAbrir} comData />
        </div>
      )}
    </SecaoCard>
  );
}

function Lista({ itens, aoAbrir, comData, aoVivo }: { itens: LeadAceito[]; aoAbrir: (leadId: string) => void; comData?: boolean; aoVivo?: boolean }) {
  return (
    <ul className="max-h-72 divide-y overflow-y-auto scroll-thin" aria-live={aoVivo ? 'polite' : undefined}>
      {itens.map((x) => {
        const conteudo = (
          <>
            {x.descarte ? <UserX className="size-4 shrink-0 text-danger" aria-hidden /> : <UserCheck className="size-4 shrink-0 text-success" aria-hidden />}
            <span className="tabular shrink-0 font-medium">
              {comData && `${formatarData(x.em).slice(0, 5)} `}
              {formatarHora(x.em)}
            </span>
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
              <span className="max-w-full truncate">
                {x.nome ?? 'Buscando o nome no portal…'}
                {x.empreendimento && <span className="text-muted-foreground"> · {x.empreendimento}</span>}
              </span>
              {x.descarte && <span className="font-medium text-danger">{x.descarte.motivo ? `Lead descartado por: ${x.descarte.motivo}` : 'Lead descartado (motivo não informado no portal)'}</span>}
            </span>
            {/* No celular a mensagem em vermelho, abaixo do nome, já diz tudo. */}
            {x.descarte && (
              <span className="hidden shrink-0 items-center gap-2 sm:flex">
                {x.descarte.em && <span className="tabular hidden text-xs text-muted-foreground lg:inline">{`${formatarData(x.descarte.em).slice(0, 5)} ${formatarHora(x.descarte.em)}`}</span>}
                <Pill tom="perigo">Descartado</Pill>
              </span>
            )}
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
  );
}
