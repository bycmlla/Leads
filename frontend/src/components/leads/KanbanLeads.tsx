import { useState } from 'react';
import { BotaoWhatsapp } from '@/components/common/Acoes';
import { SeloMensagem } from '@/components/common/Selos';
import { ETAPA, ETAPAS } from '@/lib/rotulos';
import { formatarHora, formatarTelefone, tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Etapa, Lead } from '@/types';

/** Kanban das etapas de atendimento. Arraste o cartão para mudar a etapa. */
export function KanbanLeads({ leads, aoAbrir, aoMover }: { leads: Lead[]; aoAbrir: (id: string) => void; aoMover: (id: string, etapa: Etapa) => void }) {
  const [sobre, setSobre] = useState<Etapa | null>(null);
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-3 scroll-thin sm:mx-0 sm:px-0">
      <div className="flex min-w-max gap-3">
        {ETAPAS.map((etapa) => {
          const cards = leads.filter((l) => l.etapa === etapa);
          return (
            <section
              key={etapa}
              aria-label={ETAPA[etapa].rotulo}
              onDragOver={(e) => {
                e.preventDefault();
                setSobre(etapa);
              }}
              onDragLeave={() => setSobre((s) => (s === etapa ? null : s))}
              onDrop={(e) => {
                e.preventDefault();
                setSobre(null);
                const id = e.dataTransfer.getData('text/lead');
                if (id) aoMover(id, etapa);
              }}
              className={cn('flex w-72 shrink-0 flex-col rounded-xl border bg-muted/50 transition-colors', sobre === etapa && 'border-primary/50 bg-accent/60')}
            >
              <header className="flex items-center justify-between px-3 py-2.5">
                <p className="text-sm font-semibold">{ETAPA[etapa].rotulo}</p>
                <span className="tabular rounded-full bg-card px-2 py-0.5 text-xs font-medium text-muted-foreground">{cards.length}</span>
              </header>
              <div className="flex max-h-[62vh] flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2 scroll-thin">
                {cards.map((l) => (
                  <article
                    key={l.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/lead', l.id)}
                    onClick={() => aoAbrir(l.id)}
                    className="cursor-pointer rounded-lg border bg-card p-3 shadow-[var(--shadow-card)] transition-all hover:-translate-y-0.5 hover:border-primary/30 active:cursor-grabbing"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-sm font-medium">{l.nome ?? 'Sem nome'}</p>
                      <span className="tabular shrink-0 text-xs text-muted-foreground">{formatarHora(l.recebidoEm)}</span>
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{l.empreendimentoNome ?? 'Empreendimento não identificado'}</p>
                    <p className="tabular mt-1 text-xs text-muted-foreground">{formatarTelefone(l.telefone)}</p>
                    <div className="mt-2 flex items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
                      <SeloMensagem status={l.statusMensagem} />
                      <BotaoWhatsapp telefone={l.telefone} />
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground/80">Recebido {tempoRelativo(l.recebidoEm)}</p>
                  </article>
                ))}
                {cards.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted-foreground">Nenhum cliente nesta etapa</p>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
