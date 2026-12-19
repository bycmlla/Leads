import { useQuery } from '@tanstack/react-query';
import { api } from '@/api';
import { Skeleton } from '@/components/ui/skeleton';
import { SITUACAO } from '@/lib/rotulos';
import { tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PontoStatus } from './Pill';

/** Indicador SOMENTE INFORMATIVO do atendimento automático (a corretora não altera nada aqui). */
export function StatusAtendimento({ corretorId }: { corretorId?: string }) {
  const q = useQuery({ queryKey: ['operacao', corretorId], queryFn: () => api.statusOperacao(corretorId), refetchInterval: 30_000 });
  if (q.isLoading) return <Skeleton className="h-[74px] w-full rounded-xl" />;
  if (!q.data) return null;
  const s = SITUACAO[q.data.situacao];
  return (
    <div
      className={cn(
        'flex items-center gap-4 rounded-xl border p-4',
        s.tom === 'sucesso' && 'border-success/20 bg-success-soft/70',
        s.tom === 'aviso' && 'border-warning/20 bg-warning-soft/70',
        s.tom === 'perigo' && 'border-danger/20 bg-danger-soft/70',
      )}
      role="status"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-card shadow-sm">
        <PontoStatus tom={s.tom} pulsar={q.data.situacao === 'FUNCIONANDO'} />
      </span>
      <div className="min-w-0">
        <p className="font-semibold text-foreground">{s.rotulo}</p>
        <p className="text-sm text-muted-foreground">{q.data.situacao === 'FUNCIONANDO' ? s.descricao : q.data.mensagem || s.descricao}</p>
      </div>
      {q.data.ultimaAtualizacao && <p className="ml-auto hidden shrink-0 text-xs text-muted-foreground sm:block">Atualizado {tempoRelativo(q.data.ultimaAtualizacao)}</p>}
    </div>
  );
}
