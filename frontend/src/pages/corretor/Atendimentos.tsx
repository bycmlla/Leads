import { useQuery } from '@tanstack/react-query';
import { AlarmClock, CalendarClock, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '@/api';
import { BotaoWhatsapp } from '@/components/common/Acoes';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { LinhaDoTempo } from '@/components/common/LinhaDoTempo';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { SeloEtapa } from '@/components/common/Selos';
import { PainelLead } from '@/components/leads/PainelLead';
import { Button } from '@/components/ui/button';
import { useCorretorEscopo } from '@/hooks/useEscopo';
import { dataLocal, formatarData, formatarHora } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Lead } from '@/types';

type Grupo = 'atrasados' | 'hoje' | 'proximos';

export function Atendimentos() {
  const { corretorId } = useCorretorEscopo();
  const [params, setParams] = useSearchParams();
  const [filtro, setFiltro] = useState<'todos' | 'ROBO' | 'USUARIO'>('todos');
  const q = useQuery({ queryKey: ['atendimentos', corretorId], queryFn: () => api.atendimentos(corretorId), refetchInterval: 60_000 });
  const grupos = useMemo(() => {
    const hoje = dataLocal();
    const g: Record<Grupo, Lead[]> = { atrasados: [], hoje: [], proximos: [] };
    for (const l of q.data?.retornos ?? []) {
      const d = dataLocal(l.proximoRetornoEm!);
      if (l.proximoRetornoEm! < new Date().toISOString() && d <= hoje) (d < hoje ? g.atrasados : g.hoje).push(l);
      else if (d === hoje) g.hoje.push(l);
      else g.proximos.push(l);
    }
    return g;
  }, [q.data]);
  const abrir = (id: string) => setParams((p) => (p.set('lead', id), p));
  const atividades = (q.data?.atividades ?? []).filter((a) => filtro === 'todos' || (filtro === 'ROBO' ? a.origem !== 'USUARIO' : a.origem === 'USUARIO'));

  return (
    <div>
      <PageHeader titulo="Atendimentos" descricao="Seus retornos agendados e tudo o que aconteceu com os seus clientes." />
      {q.error ? (
        <div className="card-surface">
          <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <SecaoCard className="lg:col-span-2" titulo="Retornos agendados" descricao="Clientes com próximo contato marcado">
            {q.isLoading ? (
              <LinhasCarregando />
            ) : !q.data?.retornos.length ? (
              <Vazio icone={CalendarClock} titulo="Nenhum retorno agendado" descricao="Abra um cliente e defina o próximo retorno para ele aparecer aqui." />
            ) : (
              <div className="space-y-5">
                {(
                  [
                    ['atrasados', 'Atrasados', 'perigo'],
                    ['hoje', 'Hoje', 'roxo'],
                    ['proximos', 'Próximos dias', 'neutro'],
                  ] as const
                ).map(([chave, titulo, tom]) =>
                  grupos[chave].length ? (
                    <div key={chave}>
                      <div className="mb-2 flex items-center gap-2">
                        <Pill tom={tom} icone={chave === 'atrasados' ? AlarmClock : false}>
                          {titulo}
                        </Pill>
                        <span className="text-xs text-muted-foreground">{grupos[chave].length}</span>
                      </div>
                      <ul className="space-y-2">
                        {grupos[chave].map((l) => (
                          <li key={l.id} className={cn('flex items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-accent/40', chave === 'atrasados' && 'border-danger/20')}>
                            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => abrir(l.id)}>
                              <p className="truncate text-sm font-medium">{l.nome}</p>
                              <p className="truncate text-xs text-muted-foreground">
                                {formatarData(l.proximoRetornoEm)} às {formatarHora(l.proximoRetornoEm)} · {l.empreendimentoNome ?? '—'}
                              </p>
                              <div className="mt-1.5">
                                <SeloEtapa etapa={l.etapa} />
                              </div>
                            </button>
                            <BotaoWhatsapp telefone={l.telefone} />
                            <Button variant="ghost" size="icon-sm" onClick={() => abrir(l.id)} aria-label="Abrir cliente">
                              <ChevronRight />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </div>
            )}
          </SecaoCard>
          <SecaoCard
            className="lg:col-span-3"
            titulo="Histórico de atendimentos"
            acoes={
              <div className="flex rounded-lg border bg-muted/60 p-0.5 text-xs" role="group" aria-label="Filtrar histórico">
                {(
                  [
                    ['todos', 'Tudo'],
                    ['ROBO', 'Automático'],
                    ['USUARIO', 'Meus registros'],
                  ] as const
                ).map(([v, r]) => (
                  <button key={v} type="button" aria-pressed={filtro === v} onClick={() => setFiltro(v)} className={cn('rounded-md px-2.5 py-1 font-medium', filtro === v ? 'bg-card shadow-sm' : 'text-muted-foreground')}>
                    {r}
                  </button>
                ))}
              </div>
            }
          >
            {q.isLoading ? <LinhasCarregando linhas={8} /> : atividades.length ? <LinhaDoTempo itens={atividades} /> : <Vazio titulo="Nenhum registro" />}
          </SecaoCard>
        </div>
      )}
      <PainelLead leadId={params.get('lead')} aoFechar={() => setParams((p) => (p.delete('lead'), p))} />
    </div>
  );
}
