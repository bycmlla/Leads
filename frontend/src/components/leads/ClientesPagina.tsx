import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Kanban, Loader2, Search, Table2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { FiltroPeriodo, type ValorPeriodo } from '@/components/common/FiltroPeriodo';
import { PageHeader } from '@/components/common/PageHeader';
import { motivoDescarte } from '@/components/common/Selos';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { baixarCsv } from '@/lib/csv';
import { ETAPA, ETAPAS, STATUS_MENSAGEM } from '@/lib/rotulos';
import { formatarData, formatarHora, formatarTelefone } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Etapa, FiltroLeads } from '@/types';
import { KanbanLeads } from './KanbanLeads';
import { NovoCliente } from './NovoCliente';
import { PainelLead } from './PainelLead';
import { TabelaLeads } from './TabelaLeads';

const TODOS = '__todos';

export function ClientesPagina({ corretorId, titulo = 'Clientes', descricao = 'Todos os clientes recebidos pelo atendimento automático e cadastrados por você.' }: { corretorId?: string; titulo?: string; descricao?: string }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [visao, setVisao] = useState<'tabela' | 'kanban'>(() => (localStorage.getItem('dione-visao-clientes') as 'tabela' | 'kanban') || 'tabela');
  const [busca, setBusca] = useState('');
  const [buscaAplicada, setBuscaAplicada] = useState('');
  const [empreendimentoId, setEmp] = useState<string>(TODOS);
  const [etapa, setEtapa] = useState<string>(TODOS);
  const [periodo, setPeriodo] = useState<ValorPeriodo | null>(null);
  const [pagina, setPagina] = useState(1);
  const [ordem, setOrdem] = useState<Pick<FiltroLeads, 'ordenar' | 'direcao'>>({ ordenar: 'recebidoEm', direcao: 'desc' });
  const leadAberto = params.get('lead');

  useEffect(() => {
    const t = setTimeout(() => {
      setBuscaAplicada(busca);
      setPagina(1);
    }, 300);
    return () => clearTimeout(t);
  }, [busca]);

  const filtro: FiltroLeads = {
    corretorId,
    busca: buscaAplicada || undefined,
    empreendimentoId: empreendimentoId === TODOS ? undefined : empreendimentoId,
    etapa: etapa === TODOS ? undefined : (etapa as FiltroLeads['etapa']),
    inicio: periodo?.inicio,
    fim: periodo?.fim,
    pagina: visao === 'kanban' ? 1 : pagina,
    porPagina: visao === 'kanban' ? 500 : 12,
    ...ordem,
  };
  const q = useQuery({ queryKey: ['leads', filtro], queryFn: () => api.leads(filtro), placeholderData: keepPreviousData });
  const emps = useQuery({ queryKey: ['opcoes-empreendimentos'], queryFn: () => api.opcoesEmpreendimentos() });

  const mover = useMutation({
    mutationFn: ({ id, etapa: e }: { id: string; etapa: Etapa }) => api.atualizarLead(id, { etapa: e }),
    onMutate: async ({ id, etapa: e }) => {
      qc.setQueryData(['leads', filtro], (old: typeof q.data) => old && { ...old, itens: old.itens.map((l) => (l.id === id ? { ...l, etapa: e } : l)) });
    },
    onSuccess: (_d, v) => toast.success(`Movido para "${ETAPA[v.etapa].rotulo}"`),
    onError: (e) => toast.error(mensagemErro(e)),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });

  const exportar = useMutation({
    mutationFn: () => api.leads({ ...filtro, pagina: 1, porPagina: 5000 }),
    onSuccess: (r) => {
      baixarCsv(
        `clientes-${new Date().toISOString().slice(0, 10)}.csv`,
        ['Nome', 'Telefone', 'E-mail', 'Empreendimento', 'Origem', 'Identificador', 'Data de recebimento', 'Hora de recebimento', 'Hora de aceite', 'Situação', 'Motivo do descarte', 'Mensagem', 'Próximo retorno', 'Observações'],
        r.itens.map((l) => [l.nome, formatarTelefone(l.telefone), l.email, l.empreendimentoNome, l.origem, l.mdvop, formatarData(l.recebidoEm), formatarHora(l.recebidoEm), l.aceitoEm ? formatarHora(l.aceitoEm) : '', l.descarte ? 'Descartado' : ETAPA[l.etapa].rotulo, l.descarte ? motivoDescarte(l.descarte) : '', STATUS_MENSAGEM[l.statusMensagem].rotulo, l.proximoRetornoEm ? `${formatarData(l.proximoRetornoEm)} ${formatarHora(l.proximoRetornoEm)}` : '', l.observacoes]),
      );
      toast.success(`${r.itens.length} cliente(s) exportado(s)`);
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });

  const totalPaginas = Math.max(1, Math.ceil((q.data?.total ?? 0) / 12));
  const filtrosAtivos = useMemo(() => [buscaAplicada, empreendimentoId !== TODOS, etapa !== TODOS, periodo].filter(Boolean).length, [buscaAplicada, empreendimentoId, etapa, periodo]);
  const abrir = (id: string) => setParams((p) => (p.set('lead', id), p));

  return (
    <div>
      <PageHeader
        titulo={titulo}
        descricao={descricao}
        acoes={
          <>
            <Button variant="outline" onClick={() => exportar.mutate()} disabled={exportar.isPending}>
              {exportar.isPending ? <Loader2 className="animate-spin" /> : <Download />} Exportar CSV
            </Button>
            <NovoCliente corretorId={corretorId} />
          </>
        }
      />

      <div className="card-surface mb-4 space-y-3 p-3 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou telefone" className="h-10 pl-9" aria-label="Buscar clientes" />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Select value={empreendimentoId} onValueChange={(v) => (setEmp(v), setPagina(1))}>
              <SelectTrigger className="h-10 w-full sm:w-52" aria-label="Empreendimento">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todos os empreendimentos</SelectItem>
                {(emps.data ?? []).map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={etapa} onValueChange={(v) => (setEtapa(v), setPagina(1))}>
              <SelectTrigger className="h-10 w-full sm:w-44" aria-label="Situação">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todas as situações</SelectItem>
                {ETAPAS.map((e) => (
                  <SelectItem key={e} value={e}>
                    {ETAPA[e].rotulo}
                  </SelectItem>
                ))}
                <SelectItem value="DESCARTADO">Descartado</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex rounded-lg border bg-muted/60 p-0.5" role="group" aria-label="Visualização">
            {(['tabela', 'kanban'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => (setVisao(v), localStorage.setItem('dione-visao-clientes', v))}
                aria-pressed={visao === v}
                className={cn('inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium', visao === v ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground')}
              >
                {v === 'tabela' ? <Table2 className="size-4" /> : <Kanban className="size-4" />}
                {v === 'tabela' ? 'Tabela' : 'Kanban'}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="overflow-x-auto">
            <FiltroPeriodo valor={periodo} aoMudar={(v) => (setPeriodo(v), setPagina(1))} />
          </div>
          {filtrosAtivos > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setBusca('');
                setEmp(TODOS);
                setEtapa(TODOS);
                setPeriodo(null);
                setPagina(1);
              }}
            >
              <X /> Limpar filtros
            </Button>
          )}
          <span className="ml-auto text-sm text-muted-foreground">{q.data ? `${q.data.total} cliente(s)` : ''}</span>
        </div>
      </div>

      {q.isLoading ? (
        <div className="card-surface p-4">
          <LinhasCarregando linhas={8} />
        </div>
      ) : q.error ? (
        <div className="card-surface">
          <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
        </div>
      ) : !q.data?.itens.length ? (
        <div className="card-surface">
          <Vazio titulo="Nenhum cliente encontrado" descricao={filtrosAtivos ? 'Tente ajustar os filtros da busca.' : 'Os novos clientes aparecerão aqui automaticamente.'} />
        </div>
      ) : visao === 'kanban' ? (
        <KanbanLeads leads={q.data.itens} aoAbrir={abrir} aoMover={(id, e) => mover.mutate({ id, etapa: e })} />
      ) : (
        <div className={cn('card-surface px-4 transition-opacity', q.isFetching && 'opacity-70')}>
          <TabelaLeads leads={q.data.itens} aoAbrir={abrir} ordem={ordem} aoOrdenar={(o) => (setOrdem(o), setPagina(1))} />
          <div className="flex items-center justify-between border-t py-3 text-sm">
            <span className="text-muted-foreground">
              Página {pagina} de {totalPaginas}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>
                <ChevronLeft /> Anterior
              </Button>
              <Button variant="outline" size="sm" disabled={pagina >= totalPaginas} onClick={() => setPagina((p) => p + 1)}>
                Próxima <ChevronRight />
              </Button>
            </div>
          </div>
        </div>
      )}
      <PainelLead leadId={leadAberto} aoFechar={() => setParams((p) => (p.delete('lead'), p))} />
    </div>
  );
}
