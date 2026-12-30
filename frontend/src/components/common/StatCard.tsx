import type { LucideIcon } from 'lucide-react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export function StatCard({
  titulo,
  valor,
  icone: Icone,
  detalhe,
  variacao,
  carregando,
  destaque,
  compacto,
}: {
  titulo: string;
  valor: string | number;
  icone: LucideIcon;
  detalhe?: string;
  /** variação percentual vs período anterior */
  variacao?: number | null;
  carregando?: boolean;
  destaque?: boolean;
  /** cartão baixo: ícone ao lado do número */
  compacto?: boolean;
}) {
  if (compacto) {
    return (
      <div className={cn('card-surface flex items-center gap-2.5 border-t-2 border-t-gold/55 px-3 py-2 animate-fade-up', destaque && 'border-primary/15 border-t-primary bg-gradient-to-br from-card to-champagne/70')}>
        <span className={cn('grid size-8 shrink-0 place-items-center rounded-lg', destaque ? 'bg-primary text-gold-light' : 'bg-champagne/70 text-gold-dark')}>
          <Icone className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-xs leading-tight text-muted-foreground">{titulo}</p>
          <div className="mt-0.5 flex h-6 items-baseline gap-1.5">
            {carregando ? <Skeleton className="h-5 w-10 self-center" /> : <p className="text-xl font-medium leading-6 tracking-tight text-navy">{valor}</p>}
            {detalhe && <span className="truncate text-[11px] text-muted-foreground">{detalhe}</span>}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={cn('card-surface relative overflow-hidden border-t-2 border-t-gold/55 p-4 animate-fade-up sm:p-5', destaque && 'border-primary/15 border-t-primary bg-gradient-to-br from-card to-champagne/70')}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted-foreground">{titulo}</p>
        <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg', destaque ? 'bg-primary text-gold-light' : 'bg-champagne/70 text-gold-dark')}>
          <Icone className="size-[18px]" aria-hidden />
        </span>
      </div>
      {carregando ? (
        <Skeleton className="mt-2 h-8 w-20" />
      ) : (
        <p className="mt-1 text-[30px] font-medium leading-tight tracking-tight text-navy">{valor}</p>
      )}
      <div className="mt-1 flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
        {variacao !== undefined && variacao !== null && !carregando && (
          <span className={cn('inline-flex items-center gap-0.5 font-medium', variacao >= 0 ? 'text-success' : 'text-danger')}>
            {variacao >= 0 ? <ArrowUpRight className="size-3.5" aria-hidden /> : <ArrowDownRight className="size-3.5" aria-hidden />}
            {Math.abs(variacao)}%
          </span>
        )}
        {detalhe && <span className="truncate">{detalhe}</span>}
      </div>
    </div>
  );
}
