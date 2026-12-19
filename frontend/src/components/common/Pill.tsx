import { AlertTriangle, CheckCircle2, Circle, Info, Loader2, PauseCircle, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { Tom } from '@/lib/rotulos';

const ESTILO: Record<Tom, string> = {
  neutro: 'bg-muted text-muted-foreground border-transparent',
  roxo: 'bg-accent text-accent-foreground border-transparent',
  sucesso: 'bg-success-soft text-success border-transparent',
  aviso: 'bg-warning-soft text-warning border-transparent',
  perigo: 'bg-danger-soft text-danger border-transparent',
  info: 'bg-info-soft text-info border-transparent',
};

const ICONE: Record<Tom, typeof Circle> = {
  neutro: Circle,
  roxo: Circle,
  sucesso: CheckCircle2,
  aviso: AlertTriangle,
  perigo: XCircle,
  info: Info,
};

/** Selo de status: sempre ícone + rótulo (nunca só cor). */
export function Pill({ tom, children, icone, girando, className }: { tom: Tom; children: ReactNode; icone?: typeof Circle | 'pausa' | false; girando?: boolean; className?: string }) {
  const I = girando ? Loader2 : icone === 'pausa' ? PauseCircle : icone === false ? null : (icone ?? ICONE[tom]);
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium', ESTILO[tom], className)}>
      {I && <I className={cn('size-3.5 shrink-0', girando && 'animate-spin', (tom === 'roxo' || tom === 'neutro') && I === Circle && 'size-2 fill-current')} aria-hidden />}
      {children}
    </span>
  );
}

/** Ponto de status animado (ex.: "em funcionamento"). */
export function PontoStatus({ tom, pulsar }: { tom: Tom; pulsar?: boolean }) {
  const cor = { neutro: 'bg-muted-foreground', roxo: 'bg-primary', sucesso: 'bg-success', aviso: 'bg-warning', perigo: 'bg-danger', info: 'bg-info' }[tom];
  return (
    <span className="relative inline-flex size-2.5">
      {pulsar && <span className={cn('absolute inline-flex size-full animate-ping rounded-full opacity-60', cor)} />}
      <span className={cn('relative inline-flex size-2.5 rounded-full', cor)} />
    </span>
  );
}
