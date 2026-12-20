import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarPlus, Clock3, Loader2, Moon, Pencil, Power, PowerOff, Trash2, X, Zap } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ErroCarregar } from '@/components/common/Estados';
import { SecaoCard } from '@/components/common/PageHeader';
import { PontoStatus } from '@/components/common/Pill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { AceiteAutomatico as Aceite, EntradaPlantao, EstadoAceite, ModoAceite, Plantao } from '@/types';

const MODOS: { modo: ModoAceite; titulo: string; descricao: string; icone: typeof Power }[] = [
  { modo: 'ATIVADO_24H', titulo: 'Ativado 24h', descricao: 'Aceita os leads a qualquer hora, todos os dias.', icone: Zap },
  { modo: 'PLANTOES', titulo: 'Apenas nos plantões', descricao: 'Liga sozinho no início de cada plantão e desliga no fim.', icone: CalendarClock },
  { modo: 'DESATIVADO', titulo: 'Desativado', descricao: 'Os leads não são aceitos automaticamente.', icone: PowerOff },
];

const TOM: Record<EstadoAceite, 'sucesso' | 'aviso' | 'perigo' | 'neutro' | 'info'> = {
  CAPTANDO: 'sucesso',
  CONECTANDO: 'info',
  SEM_CONEXAO: 'aviso',
  AGUARDANDO_PLANTAO: 'info',
  DESATIVADO: 'neutro',
  PAUSADO_SUPORTE: 'aviso',
};
const TITULO: Record<EstadoAceite, string> = {
  CAPTANDO: 'Captando leads agora',
  CONECTANDO: 'Conectando…',
  SEM_CONEXAO: 'Ativado, aguardando conexão',
  AGUARDANDO_PLANTAO: 'Aguardando plantão',
  DESATIVADO: 'Desativado',
  PAUSADO_SUPORTE: 'Pausado',
};

const hojeBrasilia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dataCurta = (dia: string) => new Date(`${dia}T12:00:00-03:00`).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit' });
const VAZIO: EntradaPlantao = { data: '', horaInicio: '08:00', horaFim: '18:00', observacao: '' };

/**
 * Card da corretora: escolha do aceite automático (24h, desativado ou plantões) e o estado REAL da automação.
 * Nada técnico aparece aqui; o backend cuida das dependências (monitoramento do portal e presença Online).
 */
export function AceiteAutomatico({ corretorId }: { corretorId?: string }) {
  const qc = useQueryClient();
  const chave = ['aceite', corretorId];
  const q = useQuery({ queryKey: chave, queryFn: () => api.aceite(corretorId), refetchInterval: 30_000 });
  const atualizar = (a: Aceite) => {
    qc.setQueryData(chave, a);
    void qc.invalidateQueries({ queryKey: ['operacao', corretorId] });
  };
  const modo = useMutation({
    mutationFn: (m: ModoAceite) => api.definirModoAceite(m, corretorId),
    onSuccess: (a) => {
      atualizar(a);
      toast.success(a.modo === 'DESATIVADO' ? 'Aceite automático desativado' : a.modo === 'PLANTOES' ? 'Aceite automático apenas nos plantões' : 'Aceite automático ativado 24 horas');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });

  if (q.isLoading) return <Skeleton className="h-56 w-full rounded-xl" />;
  if (q.error || !q.data) return <div className="card-surface"><ErroCarregar erro={q.error} aoTentar={() => q.refetch()} /></div>;
  const a = q.data;
  const pendente = modo.isPending ? modo.variables : null;

  return (
    <SecaoCard titulo="Aceite automático de leads" descricao="Escolha quando os novos leads do GO MD devem ser aceitos para você.">
      <div role="radiogroup" aria-label="Modo do aceite automático" className="grid gap-3 sm:grid-cols-3">
        {MODOS.map(({ modo: m, titulo, descricao, icone: I }) => {
          const ativo = (pendente ?? a.modo) === m;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={ativo}
              disabled={modo.isPending}
              onClick={() => !ativo && modo.mutate(m)}
              className={cn(
                'flex min-h-24 items-start gap-3 rounded-xl border p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                ativo ? 'border-primary bg-accent shadow-[0_6px_18px_-10px_#650d2788]' : 'border-border bg-card hover:border-primary/40 hover:bg-muted/50',
              )}
            >
              <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', ativo ? 'bg-primary text-white' : 'bg-muted text-muted-foreground')}>
                {pendente === m ? <Loader2 className="size-4 animate-spin" /> : <I className="size-4" aria-hidden />}
              </span>
              <span>
                <span className="block font-semibold text-foreground">{titulo}</span>
                <span className="mt-0.5 block text-sm text-muted-foreground">{descricao}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div
        role="status"
        className={cn(
          'mt-4 flex items-start gap-3 rounded-xl border p-4',
          TOM[a.estado] === 'sucesso' && 'border-success/20 bg-success-soft/70',
          TOM[a.estado] === 'aviso' && 'border-warning/20 bg-warning-soft/70',
          (TOM[a.estado] === 'info' || TOM[a.estado] === 'neutro') && 'bg-muted/40',
        )}
      >
        <span className="mt-1.5">
          <PontoStatus tom={TOM[a.estado]} pulsar={a.estado === 'CAPTANDO'} />
        </span>
        <div className="min-w-0">
          <p className="font-semibold text-foreground">Agora: {TITULO[a.estado]}</p>
          <p className="text-sm text-muted-foreground">{a.mensagem}</p>
        </div>
      </div>

      {a.modo === 'PLANTOES' && <Plantoes aceite={a} corretorId={corretorId} aoAtualizar={atualizar} />}
    </SecaoCard>
  );
}

function Plantoes({ aceite, corretorId, aoAtualizar }: { aceite: Aceite; corretorId?: string; aoAtualizar: (a: Aceite) => void }) {
  const [form, setForm] = useState<EntradaPlantao>({ ...VAZIO, data: hojeBrasilia() });
  const [editando, setEditando] = useState<string | null>(null);
  const salvar = useMutation({
    mutationFn: () => (editando ? api.editarPlantao(editando, form, corretorId) : api.criarPlantao(form, corretorId)),
    onSuccess: (a) => {
      aoAtualizar(a);
      toast.success(editando ? 'Plantão alterado' : 'Plantão cadastrado');
      setEditando(null);
      setForm({ ...VAZIO, data: form.data });
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const remover = useMutation({
    mutationFn: (id: string) => api.removerPlantao(id, corretorId),
    onSuccess: (a) => {
      aoAtualizar(a);
      toast.success('Plantão excluído');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const viraDia = !!form.horaInicio && !!form.horaFim && form.horaFim <= form.horaInicio;

  function enviar(ev: FormEvent) {
    ev.preventDefault();
    salvar.mutate();
  }
  function editar(p: Plantao) {
    setEditando(p.id);
    setForm({ data: p.data, horaInicio: p.horaInicio, horaFim: p.horaFim, observacao: p.observacao ?? '' });
  }

  return (
    <div className="mt-5 space-y-4 border-t pt-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">Seus plantões</h3>
        <span className="text-xs text-muted-foreground">Horário de Brasília</span>
      </div>

      {aceite.plantaoAtual && (
        <div className="flex items-center gap-3 rounded-lg border border-success/25 bg-success-soft/60 px-4 py-3">
          <Clock3 className="size-4 shrink-0 text-success" aria-hidden />
          <p className="text-sm">
            <span className="font-semibold">Em andamento:</span> {dataCurta(aceite.plantaoAtual.data)}, {aceite.plantaoAtual.horaInicio} às {aceite.plantaoAtual.horaFim}
            {aceite.plantaoAtual.atravessaMeiaNoite && ' do dia seguinte'}
            {aceite.plantaoAtual.observacao && <span className="text-muted-foreground"> · {aceite.plantaoAtual.observacao}</span>}
          </p>
        </div>
      )}

      {aceite.proximosPlantoes.length ? (
        <ul className="divide-y rounded-lg border" aria-label="Próximos plantões">
          {aceite.proximosPlantoes.map((p) => (
            <li key={p.id} className={cn('flex flex-wrap items-center justify-between gap-2 px-4 py-2.5', editando === p.id && 'bg-accent')}>
              <span className="text-sm">
                <span className="font-medium capitalize">{dataCurta(p.data)}</span> · {p.horaInicio} às {p.horaFim}
                {p.atravessaMeiaNoite && (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Moon className="size-3" aria-hidden /> termina no dia seguinte
                  </span>
                )}
                {p.observacao && <span className="text-muted-foreground"> · {p.observacao}</span>}
              </span>
              <span className="flex gap-1">
                <Button size="icon" variant="ghost" aria-label="Editar plantão" onClick={() => editar(p)}>
                  <Pencil />
                </Button>
                <Button size="icon" variant="ghost" aria-label="Excluir plantão" disabled={remover.isPending} onClick={() => remover.mutate(p.id)}>
                  <Trash2 />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        !aceite.plantaoAtual && <p className="text-sm text-muted-foreground">Nenhum plantão cadastrado. Cadastre abaixo os dias e horários em que você quer receber leads.</p>
      )}

      <form onSubmit={enviar} className="rounded-lg border bg-muted/30 p-4">
        <p className="mb-3 text-sm font-medium">{editando ? 'Editar plantão' : 'Novo plantão'}</p>
        <div className="grid gap-3 sm:grid-cols-[1.2fr_1fr_1fr_1.6fr_auto] sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="p-data">Data</Label>
            <Input id="p-data" type="date" required min={hojeBrasilia()} value={form.data} onChange={(e) => setForm({ ...form, data: e.target.value })} className="bg-card" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-ini">Início</Label>
            <Input id="p-ini" type="time" required value={form.horaInicio} onChange={(e) => setForm({ ...form, horaInicio: e.target.value })} className="bg-card" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-fim">Fim</Label>
            <Input id="p-fim" type="time" required value={form.horaFim} onChange={(e) => setForm({ ...form, horaFim: e.target.value })} className="bg-card" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-obs">Observação (opcional)</Label>
            <Input id="p-obs" maxLength={200} value={form.observacao ?? ''} onChange={(e) => setForm({ ...form, observacao: e.target.value })} placeholder="Ex.: plantão no stand" className="bg-card" />
          </div>
          <div className="flex gap-2">
            {editando && (
              <Button type="button" variant="outline" size="icon" aria-label="Cancelar edição" onClick={() => (setEditando(null), setForm({ ...VAZIO, data: hojeBrasilia() }))}>
                <X />
              </Button>
            )}
            <Button type="submit" disabled={salvar.isPending}>
              {salvar.isPending ? <Loader2 className="animate-spin" /> : <CalendarPlus />} {editando ? 'Salvar' : 'Adicionar'}
            </Button>
          </div>
        </div>
        {viraDia && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Moon className="size-3.5" aria-hidden /> O plantão termina às {form.horaFim} do dia seguinte.
          </p>
        )}
      </form>
    </div>
  );
}
