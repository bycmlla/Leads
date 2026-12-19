import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { api } from '@/api';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';

export function Notificacoes() {
  const qc = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ['notificacoes'], queryFn: () => api.notificacoes(), refetchInterval: 60_000 });
  const naoLidas = data.filter((n) => !n.lida).length;
  const marcar = useMutation({ mutationFn: () => api.marcarNotificacoesLidas(), onSuccess: () => qc.invalidateQueries({ queryKey: ['notificacoes'] }) });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notificações${naoLidas ? ` (${naoLidas} não lidas)` : ''}`}>
          <Bell className="size-5" />
          {naoLidas > 0 && <span className="absolute right-1.5 top-1.5 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-white">{naoLidas > 9 ? '9+' : naoLidas}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,380px)] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold">Notificações</p>
          {naoLidas > 0 && (
            <Button variant="ghost" size="xs" onClick={() => marcar.mutate()}>
              <CheckCheck /> Marcar como lidas
            </Button>
          )}
        </div>
        <ul className="max-h-96 overflow-y-auto scroll-thin">
          {data.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted-foreground">Nenhuma notificação por enquanto.</li>}
          {data.map((n) => (
            <li key={n.id} className={cn('flex gap-3 border-b px-4 py-3 last:border-0', !n.lida && 'bg-accent/40')}>
              <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.lida ? 'bg-transparent' : n.gravidade === 'ERRO' ? 'bg-danger' : n.gravidade === 'AVISO' ? 'bg-warning' : 'bg-primary')} aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{n.titulo}</p>
                <p className="truncate text-sm text-muted-foreground">{n.mensagem}</p>
                <p className="mt-0.5 text-xs text-muted-foreground/80">{tempoRelativo(n.criadaEm)}</p>
              </div>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
