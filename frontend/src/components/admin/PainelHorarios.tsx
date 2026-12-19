import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, Loader2, Palmtree, Plus, Save, Timer, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { DIAS_SEMANA } from '@/lib/rotulos';
import { formatarDataHora, fuso } from '@/lib/format';
import type { Horarios } from '@/types';

type Edicao = Omit<Horarios, 'foraDoHorario' | 'proximaMudanca'>;

function isoParaLocal(iso: string | null) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: fuso(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso)).replace(' ', 'T');
}
const localParaIso = (v: string) => (v ? new Date(`${v}:00-03:00`).toISOString() : null);

export function PainelHorarios({ corretorId }: { corretorId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['horarios', corretorId], queryFn: () => api.horarios(corretorId) });
  const [h, setH] = useState<Edicao | null>(null);
  useEffect(() => {
    if (q.data) {
      const { foraDoHorario: _f, proximaMudanca: _p, ...resto } = q.data;
      setH(structuredClone(resto));
    }
  }, [q.data]);
  const salvar = useMutation({
    mutationFn: (d: Edicao) => api.salvarHorarios(corretorId, d),
    onSuccess: (r) => {
      qc.setQueryData(['horarios', corretorId], r);
      qc.invalidateQueries({ queryKey: ['automacoes', corretorId] });
      qc.invalidateQueries({ queryKey: ['operacao'] });
      toast.success('Horários salvos');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });

  if (q.isLoading || !h) return q.error ? <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} /> : <LinhasCarregando linhas={7} />;
  const invalido = h.dias.some((d) => d.ativo && d.janelas.some((j) => !j.inicio || !j.fim || j.fim <= j.inicio));
  const setDia = (dia: number, fn: (d: Edicao['dias'][number]) => void) =>
    setH((x) => {
      const c = structuredClone(x!);
      fn(c.dias.find((d) => d.dia === dia)!);
      return c;
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {q.data!.foraDoHorario ? (
          <Pill tom="aviso" icone={Clock}>
            Fora do horário programado agora
          </Pill>
        ) : (
          <Pill tom="sucesso" icone={Clock}>
            Dentro do horário programado
          </Pill>
        )}
        <span className="text-xs text-muted-foreground">Fuso horário: {h.fusoHorario}</span>
      </div>

      <SecaoCard
        titulo="Dias e horários de funcionamento"
        descricao="As automações só rodam dentro destas janelas. Adicione mais de uma janela para criar intervalos (ex.: 08:00–12:00 e 14:00–19:00)."
        acoes={
          <label className="flex items-center gap-2 text-sm font-medium">
            <Switch checked={h.funcionamento24h} onCheckedChange={(v) => setH({ ...h, funcionamento24h: v })} /> Funcionar 24 horas
          </label>
        }
      >
        <ul className={h.funcionamento24h ? 'pointer-events-none divide-y opacity-50' : 'divide-y'} aria-disabled={h.funcionamento24h}>
          {[1, 2, 3, 4, 5, 6, 0].map((dia) => {
            const d = h.dias.find((x) => x.dia === dia)!;
            return (
              <li key={dia} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start">
                <label className="flex w-36 shrink-0 items-center gap-3 pt-1.5 text-sm font-medium">
                  <Switch checked={d.ativo} onCheckedChange={(v) => setDia(dia, (x) => (x.ativo = v))} aria-label={`Funcionar ${DIAS_SEMANA[dia]}`} />
                  {DIAS_SEMANA[dia]}
                </label>
                {d.ativo ? (
                  <div className="flex flex-1 flex-col gap-2">
                    {d.janelas.map((j, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input type="time" className="w-28" value={j.inicio} onChange={(e) => setDia(dia, (x) => (x.janelas[i]!.inicio = e.target.value))} aria-label="Início" />
                        <span className="text-sm text-muted-foreground">até</span>
                        <Input type="time" className="w-28" value={j.fim} onChange={(e) => setDia(dia, (x) => (x.janelas[i]!.fim = e.target.value))} aria-label="Fim" aria-invalid={j.fim <= j.inicio} />
                        {d.janelas.length > 1 && (
                          <Button variant="ghost" size="icon-sm" onClick={() => setDia(dia, (x) => x.janelas.splice(i, 1))} aria-label="Remover intervalo">
                            <Trash2 />
                          </Button>
                        )}
                      </div>
                    ))}
                    {d.janelas.length < 4 && (
                      <Button variant="ghost" size="xs" className="self-start" onClick={() => setDia(dia, (x) => x.janelas.push({ inicio: '14:00', fim: '18:00' }))}>
                        <Plus /> Adicionar intervalo
                      </Button>
                    )}
                  </div>
                ) : (
                  <p className="pt-1.5 text-sm text-muted-foreground">Sem funcionamento</p>
                )}
              </li>
            );
          })}
        </ul>
      </SecaoCard>

      <div className="grid gap-4 md:grid-cols-2">
        <SecaoCard titulo="Pausa temporária" descricao="Pausa as automações até a data informada e retoma automaticamente.">
          <div className="space-y-1.5">
            <Label htmlFor="pausa">
              <Timer className="mr-1 inline size-4" /> Pausar até (retomada agendada)
            </Label>
            <div className="flex gap-2">
              <Input id="pausa" type="datetime-local" value={isoParaLocal(h.pausadoAte)} onChange={(e) => setH({ ...h, pausadoAte: localParaIso(e.target.value) })} />
              {h.pausadoAte && (
                <Button variant="ghost" onClick={() => setH({ ...h, pausadoAte: null })}>
                  Limpar
                </Button>
              )}
            </div>
            {h.pausadoAte && <p className="text-xs text-muted-foreground">Retomada automática em {formatarDataHora(h.pausadoAte)}.</p>}
          </div>
        </SecaoCard>
        <SecaoCard titulo="Férias" descricao="Nenhuma automação roda no período de férias.">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="f-ini">
                <Palmtree className="mr-1 inline size-4" /> Início
              </Label>
              <Input id="f-ini" type="date" value={h.feriasInicio ?? ''} onChange={(e) => setH({ ...h, feriasInicio: e.target.value || null })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="f-fim">Fim</Label>
              <Input id="f-fim" type="date" value={h.feriasFim ?? ''} min={h.feriasInicio ?? undefined} onChange={(e) => setH({ ...h, feriasFim: e.target.value || null })} />
            </div>
          </div>
        </SecaoCard>
      </div>
      <div className="flex justify-end">
        <Button onClick={() => salvar.mutate(h)} disabled={salvar.isPending || invalido || (!!h.feriasInicio !== !!h.feriasFim)}>
          {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar horários
        </Button>
      </div>
    </div>
  );
}
