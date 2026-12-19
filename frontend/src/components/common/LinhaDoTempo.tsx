import { AlertTriangle, Bot, CheckCircle2, Info, UserRound, XCircle } from 'lucide-react';
import { formatarDataHora, tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Atividade } from '@/types';

const ICONE = { INFO: Info, SUCESSO: CheckCircle2, AVISO: AlertTriangle, ERRO: XCircle };
const COR = { INFO: 'bg-info-soft text-info', SUCESSO: 'bg-success-soft text-success', AVISO: 'bg-warning-soft text-warning', ERRO: 'bg-danger-soft text-danger' };

export function LinhaDoTempo({ itens, compacta }: { itens: Atividade[]; compacta?: boolean }) {
  return (
    <ol className="space-y-1">
      {itens.map((a) => {
        const I = ICONE[a.gravidade];
        return (
          <li key={a.id} className="flex gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-muted/60">
            <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', COR[a.gravidade])}>
              <I className="size-4" aria-label={a.gravidade} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-sm font-medium text-foreground">{a.titulo}</p>
                <time className="tabular text-xs text-muted-foreground" dateTime={a.ocorridoEm} title={formatarDataHora(a.ocorridoEm)}>
                  {compacta ? tempoRelativo(a.ocorridoEm) : formatarDataHora(a.ocorridoEm)}
                </time>
              </div>
              {a.descricao && <p className="truncate text-sm text-muted-foreground">{a.descricao}</p>}
              {!compacta && (
                <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground/80">
                  {a.origem === 'USUARIO' ? <UserRound className="size-3" /> : <Bot className="size-3" />}
                  {a.origem === 'USUARIO' ? (a.usuario ?? 'Usuário') : a.origem === 'ROBO' ? 'Robô' : 'Sistema'}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
