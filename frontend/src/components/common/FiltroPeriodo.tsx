import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { type ChavePeriodo, PERIODOS, periodoDe } from '@/lib/periodos';
import { formatarData } from '@/lib/format';

export interface ValorPeriodo {
  chave: ChavePeriodo;
  inicio: string;
  fim: string;
}

export function valorPeriodoInicial(chave: ChavePeriodo = '7dias'): ValorPeriodo {
  return { chave, ...periodoDe(chave) };
}

/** Hoje · Ontem · Últimos 7 dias · Mês atual · Personalizado (uma linha, acima dos gráficos). */
export function FiltroPeriodo({ valor, aoMudar }: { valor: ValorPeriodo | null; aoMudar: (v: ValorPeriodo) => void }) {
  const [aberto, setAberto] = useState(false);
  const [ini, setIni] = useState(valor?.inicio || periodoDe('personalizado').inicio);
  const [fim, setFim] = useState(valor?.fim || periodoDe('personalizado').fim);
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg border bg-card p-1 shadow-[var(--shadow-card)]" role="group" aria-label="Período">
      {PERIODOS.filter((p) => p.chave !== 'personalizado').map((p) => (
        <button
          key={p.chave}
          type="button"
          onClick={() => aoMudar({ chave: p.chave, ...periodoDe(p.chave) })}
          className={cn('rounded-md px-3 py-1.5 text-sm font-medium transition-colors', valor?.chave === p.chave ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')}
          aria-pressed={valor?.chave === p.chave}
        >
          {p.rotulo}
        </button>
      ))}
      <Popover open={aberto} onOpenChange={setAberto}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors', valor?.chave === 'personalizado' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground')}
          >
            <CalendarDays className="size-4" aria-hidden />
            {valor?.chave === 'personalizado' ? `${formatarData(valor!.inicio + 'T15:00:00Z')} – ${formatarData(valor!.fim + 'T15:00:00Z')}` : 'Personalizado'}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (ini && fim && ini <= fim) {
                aoMudar({ chave: 'personalizado', inicio: ini, fim });
                setAberto(false);
              }
            }}
          >
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label htmlFor="p-ini">De</Label>
                <Input id="p-ini" type="date" value={ini} onChange={(e) => setIni(e.target.value)} max={fim} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="p-fim">Até</Label>
                <Input id="p-fim" type="date" value={fim} onChange={(e) => setFim(e.target.value)} min={ini} />
              </div>
            </div>
            <Button type="submit" className="w-full" disabled={!ini || !fim || ini > fim}>
              Aplicar período
            </Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}
