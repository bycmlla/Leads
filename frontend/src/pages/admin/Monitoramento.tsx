import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowRight, Cpu, HeartPulse, RotateCcw } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '@/api';
import { useAgora } from '@/components/common/Relogio';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { SeloAutomacao } from '@/components/common/Selos';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatarDataHora, formatarHora, tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { EstadoMonitoramento } from '@/types';

/** Barras de heartbeat: uma por batimento recente; vermelho = batimento com falha. */
function Batimentos({ itens }: { itens: EstadoMonitoramento['heartbeats'] }) {
  if (!itens.length) return <p className="text-xs text-muted-foreground">Nenhum heartbeat registrado.</p>;
  return (
    <div className="flex h-8 items-end gap-0.5" role="img" aria-label={`${itens.filter((h) => h.ok).length} de ${itens.length} heartbeats recentes sem falha`}>
      {itens.map((h, i) => (
        <Tooltip key={`${h.em}-${i}`}>
          <TooltipTrigger asChild>
            <span className={cn('block w-1.5 flex-1 rounded-sm', h.ok ? 'h-full bg-success/70' : 'h-1/2 bg-danger')} />
          </TooltipTrigger>
          <TooltipContent>
            {formatarHora(h.em)} · {h.ok ? 'ok' : 'falha'}
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

export function Monitoramento() {
  const agora = useAgora(15_000);
  const q = useQuery({ queryKey: ['monitoramento'], queryFn: () => api.monitoramento(), refetchInterval: 15_000 });
  const sis = useQuery({ queryKey: ['sistema'], queryFn: () => api.sistema() });

  return (
    <div>
      <PageHeader titulo="Monitoramento" descricao="Estado em tempo real dos robôs de cada corretor. Atualiza automaticamente a cada 15 segundos." />
      {sis.data && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card-surface flex items-center gap-3 p-4">
            <Cpu className="size-5 text-primary" aria-hidden />
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Instância do servidor</p>
              <p className="truncate font-mono text-sm">{sis.data.instancia}</p>
            </div>
          </div>
          <div className="card-surface flex items-center gap-3 p-4">
            <Activity className="size-5 text-primary" aria-hidden />
            <div>
              <p className="text-xs text-muted-foreground">Servidor ativo desde</p>
              <p className="text-sm font-medium">{formatarDataHora(sis.data.iniciadoEm)}</p>
            </div>
          </div>
          <div className="card-surface flex items-center gap-3 p-4">
            <HeartPulse className={cn('size-5', sis.data.bancoConectado ? 'text-success' : 'text-danger')} aria-hidden />
            <div>
              <p className="text-xs text-muted-foreground">Banco de dados</p>
              <p className="text-sm font-medium">{sis.data.bancoConectado ? 'Conectado' : 'Sem conexão'}</p>
            </div>
          </div>
          <div className="card-surface flex items-center gap-3 p-4">
            <RotateCcw className="size-5 text-primary" aria-hidden />
            <div>
              <p className="text-xs text-muted-foreground">Ações reais no portal</p>
              <p className="text-sm font-medium">{sis.data.acoesReaisPortal ? 'Liberadas' : 'Bloqueadas (somente leitura)'}</p>
            </div>
          </div>
        </div>
      )}
      {q.error ? (
        <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
      ) : q.isLoading ? (
        <LinhasCarregando />
      ) : !q.data?.length ? (
        <Vazio titulo="Nenhum corretor cadastrado" descricao="Cadastre um corretor para acompanhar seus robôs." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {q.data.map((m) => {
            const atraso = m.ultimoHeartbeatEm ? (agora.getTime() - new Date(m.ultimoHeartbeatEm).getTime()) / 1000 : null;
            const atrasado = m.estadoRobo === 'ATIVO' && (atraso === null || atraso > 120);
            return (
              <SecaoCard
                key={m.corretorId}
                titulo={m.corretorNome}
                descricao={m.detalhe}
                acoes={<SeloAutomacao estado={m.estadoRobo} />}
              >
                <Batimentos itens={m.heartbeats} />
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">Último heartbeat</dt>
                    <dd className={cn('font-medium', atrasado && 'text-danger')}>{tempoRelativo(m.ultimoHeartbeatEm, agora.getTime())}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Em execução desde</dt>
                    <dd className="font-medium">{m.iniciadoEm ? formatarDataHora(m.iniciadoEm) : '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Reinícios automáticos</dt>
                    <dd className="font-medium tabular">{m.reinicios}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Memória</dt>
                    <dd className="font-medium tabular">{m.memoriaMb ? `${m.memoriaMb} MB${m.memoriaLimiteMb ? ` de ${m.memoriaLimiteMb} MB` : ''}` : '—'}</dd>
                  </div>
                </dl>
                {atrasado && <p className="mt-3 rounded-lg bg-danger-soft p-2.5 text-xs">O robô está marcado como ativo, mas não envia sinal de vida há mais de 2 minutos.</p>}
                {m.ultimoErro && <p className="mt-3 rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">Último erro: {m.ultimoErro}</p>}
                <div className="mt-3 flex justify-end">
                  <Button asChild variant="ghost" size="sm">
                    <Link to={`/admin/corretores/${m.corretorId}`}>
                      Gerenciar <ArrowRight />
                    </Link>
                  </Button>
                </div>
              </SecaoCard>
            );
          })}
        </div>
      )}
    </div>
  );
}
