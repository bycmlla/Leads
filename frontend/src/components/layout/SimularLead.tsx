import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, Loader2, Sparkles, X } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { demoApi } from '@/api';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const ETAPAS = [
  'Identificação da oportunidade',
  'Aceite do lead',
  'Captura das informações',
  'Cadastro do cliente',
  'Identificação do empreendimento',
  'Preparação da mensagem',
  'Envio simulado da mensagem',
  'Atualização dos indicadores',
  'Atualização do histórico',
  'Notificação na tela',
];

/** Exclusivo do modo demonstração: percorre o fluxo completo com intervalos curtos. */
export function SimularLead() {
  const qc = useQueryClient();
  const [etapa, setEtapa] = useState(0);
  const [aberto, setAberto] = useState(false);
  const simular = useMutation({
    mutationFn: () => {
      setEtapa(0);
      setAberto(true);
      return demoApi.simularNovoLead((n) => {
        setEtapa(n);
        void qc.invalidateQueries();
      });
    },
    onSuccess: () => toast.success('Simulação concluída', { description: 'O novo cliente já aparece no painel da corretora.' }),
  });
  return (
    <>
      <Button onClick={() => simular.mutate()} disabled={simular.isPending} className="shadow-sm">
        {simular.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
        <span className="hidden sm:inline">Simular novo lead</span>
      </Button>
      {aberto &&
        createPortal(
        <div className="fixed right-4 bottom-20 z-50 lg:bottom-4 w-[min(92vw,340px)] animate-fade-up rounded-xl border bg-card p-4 shadow-[var(--shadow-elevated)]" role="status" aria-live="polite">
          <div className="mb-3 flex items-center justify-between">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Sparkles className="size-4 text-primary" /> Simulação de novo lead
            </p>
            {!simular.isPending && (
              <button type="button" onClick={() => setAberto(false)} className="rounded p-1 text-muted-foreground hover:bg-muted" aria-label="Fechar">
                <X className="size-4" />
              </button>
            )}
          </div>
          <ol className="space-y-1.5">
            {ETAPAS.map((t, i) => {
              const n = i + 1;
              const feito = etapa >= n;
              const atual = simular.isPending && etapa + 1 === n;
              return (
                <li key={t} className={cn('flex items-center gap-2 text-sm transition-colors', feito ? 'text-foreground' : 'text-muted-foreground')}>
                  {feito ? <CheckCircle2 className="size-4 text-success" /> : atual ? <Loader2 className="size-4 animate-spin text-primary" /> : <Circle className="size-4" />}
                  {n}. {t}
                </li>
              );
            })}
          </ol>
          <p className="mt-3 text-xs text-muted-foreground">Ambiente de demonstração: nenhuma mensagem real é enviada.</p>
        </div>,
          document.body,
        )}
    </>
  );
}
