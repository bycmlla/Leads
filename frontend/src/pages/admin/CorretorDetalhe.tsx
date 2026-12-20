import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarCheck, Eye, Inbox, KeyRound, Loader2, MessageCircleMore, Save, UserCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro, useAuth } from '@/auth/AuthContext';
import { EditorMensagens } from '@/components/admin/EditorMensagens';
import { BotaoPausarRetomar, PainelAutomacoes } from '@/components/admin/PainelAutomacoes';
import { PainelConexoes } from '@/components/admin/PainelConexoes';
import { PainelHorarios } from '@/components/admin/PainelHorarios';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { valorPeriodoInicial } from '@/components/common/FiltroPeriodo';
import { GraficoEvolucao } from '@/components/common/Graficos';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { StatCard } from '@/components/common/StatCard';
import { StatusAtendimento } from '@/components/common/StatusAtendimento';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatarDataHora, formatarTelefone, numero, telefoneE164, tempoRelativo } from '@/lib/format';
import { SenhaGerada } from './Corretores';

function Resultados({ corretorId }: { corretorId: string }) {
  const periodo = valorPeriodoInicial('mes');
  const dash = useQuery({ queryKey: ['dashboard', corretorId, periodo.inicio, periodo.fim], queryFn: () => api.dashboard(periodo, corretorId) });
  const ind = dash.data?.indicadores;
  return (
    <div className="space-y-4">
      <StatusAtendimento corretorId={corretorId} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard titulo="Recebidos hoje" valor={numero(ind?.leadsHoje ?? 0)} icone={Inbox} carregando={dash.isLoading} destaque />
        <StatCard titulo="Aceitos hoje" valor={numero(ind?.aceitosHoje ?? 0)} icone={UserCheck} carregando={dash.isLoading} />
        <StatCard titulo="Mensagens no mês" valor={numero(ind?.mensagensEnviadas ?? 0)} icone={MessageCircleMore} carregando={dash.isLoading} />
        <StatCard titulo="Leads no mês" valor={numero(ind?.leadsMes ?? 0)} icone={CalendarCheck} carregando={dash.isLoading} />
      </div>
      <SecaoCard titulo="Leads no mês atual">{dash.data ? <GraficoEvolucao serie={dash.data.serie} /> : <LinhasCarregando linhas={4} />}</SecaoCard>
    </div>
  );
}

function ErrosHeartbeat({ corretorId, nome }: { corretorId: string; nome: string }) {
  const mon = useQuery({ queryKey: ['monitoramento'], queryFn: () => api.monitoramento(), refetchInterval: 20_000 });
  const logs = useQuery({ queryKey: ['logs', corretorId], queryFn: () => api.logsTecnicos({ corretorId }) });
  const m = mon.data?.find((x) => x.corretorId === corretorId);
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <SecaoCard titulo="Funcionamento do robô">
        {!m ? (
          <LinhasCarregando linhas={3} />
        ) : (
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Último heartbeat</dt>
              <dd className="font-medium">{tempoRelativo(m.ultimoHeartbeatEm)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Instância</dt>
              <dd className="font-mono text-xs">{m.instancia ?? '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Em execução desde</dt>
              <dd className="font-medium">{formatarDataHora(m.iniciadoEm)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Reinícios automáticos</dt>
              <dd className="font-medium">{m.reinicios}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Memória</dt>
              <dd className="font-medium">{m.memoriaMb ? `${m.memoriaMb} MB${m.memoriaLimiteMb ? ` de ${m.memoriaLimiteMb} MB` : ''}` : '—'}</dd>
            </div>
            <p className="rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">{m.detalhe}</p>
          </dl>
        )}
      </SecaoCard>
      <SecaoCard className="lg:col-span-2" titulo={`Erros e ocorrências — ${nome}`}>
        {logs.isLoading ? (
          <LinhasCarregando />
        ) : !logs.data?.length ? (
          <Vazio titulo="Nenhum erro registrado" />
        ) : (
          <ul className="divide-y">
            {logs.data.slice(0, 15).map((l) => (
              <li key={l.id} className="flex items-start gap-3 py-2.5">
                <Pill tom={l.nivel === 'ERRO' || l.nivel === 'CRITICO' ? 'perigo' : l.nivel === 'AVISO' ? 'aviso' : 'info'}>{l.nivel}</Pill>
                <div className="min-w-0">
                  <p className="text-sm">{l.mensagem}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatarDataHora(l.ocorridoEm)} · {l.categoria}
                    {l.quantidade > 1 ? ` · ${l.quantidade}×` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SecaoCard>
    </div>
  );
}

function Dados({ corretorId }: { corretorId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['corretores'], queryFn: () => api.corretores() });
  const c = q.data?.find((x) => x.id === corretorId);
  const [f, setF] = useState({ nome: '', email: '', telefone: '', status: 'ATIVO' as 'ATIVO' | 'PAUSADO' | 'INATIVO' });
  const [senha, setSenha] = useState<string | null>(null);
  useEffect(() => {
    if (c) setF({ nome: c.nome, email: c.email ?? '', telefone: c.telefone ? formatarTelefone(c.telefone) : '', status: c.status });
  }, [c]);
  const salvar = useMutation({
    mutationFn: () => api.atualizarCorretor(corretorId, { nome: f.nome, email: f.email, telefone: telefoneE164(f.telefone) ?? undefined, status: f.status }),
    onSuccess: () => (qc.invalidateQueries({ queryKey: ['corretores'] }), toast.success('Dados salvos')),
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const redefinir = useMutation({ mutationFn: () => api.redefinirSenhaCorretor(corretorId), onSuccess: (r) => setSenha(r.senhaTemporaria), onError: (e) => toast.error(mensagemErro(e)) });
  if (!c) return <LinhasCarregando />;
  return (
    <SecaoCard titulo="Dados do corretor">
      <form className="grid max-w-2xl gap-4 sm:grid-cols-2" onSubmit={(e) => (e.preventDefault(), salvar.mutate())}>
        <div className="space-y-1.5">
          <Label htmlFor="d-nome">Nome</Label>
          <Input id="d-nome" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="d-email">E-mail de acesso</Label>
          <Input id="d-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="d-tel">Telefone</Label>
          <Input id="d-tel" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label>Situação do cadastro</Label>
          <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v as typeof f.status })}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ATIVO">Ativo</SelectItem>
              <SelectItem value="PAUSADO">Pausado</SelectItem>
              <SelectItem value="INATIVO">Inativo (sem acesso)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap justify-between gap-2 sm:col-span-2">
          <Button type="button" variant="outline" onClick={() => redefinir.mutate()} disabled={redefinir.isPending}>
            {redefinir.isPending ? <Loader2 className="animate-spin" /> : <KeyRound />} Redefinir senha de acesso
          </Button>
          <Button type="submit" disabled={salvar.isPending}>
            {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar
          </Button>
        </div>
      </form>
      <SenhaGerada senha={senha} aoFechar={() => setSenha(null)} titulo="Senha temporária gerada" />
    </SecaoCard>
  );
}

export function CorretorDetalhe() {
  const { id } = useParams();
  const { selecionarCorretor } = useAuth();
  const q = useQuery({ queryKey: ['corretores'], queryFn: () => api.corretores() });
  const c = q.data?.find((x) => x.id === id);
  useEffect(() => {
    if (id) selecionarCorretor(id);
  }, [id, selecionarCorretor]);
  if (q.error) return <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />;
  if (!c || !id) return <LinhasCarregando />;
  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2 text-muted-foreground">
        <Link to="/admin/corretores">
          <ArrowLeft /> Corretores
        </Link>
      </Button>
      <PageHeader
        titulo={c.nome}
        descricao={`${c.email ?? ''} · cadastrado ${tempoRelativo(c.criadoEm)}`}
        acoes={
          <>
            <Button asChild variant="outline" size="lg" className="h-11">
              <Link to={`/ver-como/${id}`}>
                <Eye /> Visualizar como corretor
              </Link>
            </Button>
            <BotaoPausarRetomar corretorId={id} />
          </>
        }
      />
      <Tabs defaultValue="resultados">
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <TabsList className="mb-4">
            <TabsTrigger value="resultados">Resultados</TabsTrigger>
            <TabsTrigger value="automacoes">Automações</TabsTrigger>
            <TabsTrigger value="horarios">Horários</TabsTrigger>
            <TabsTrigger value="conexoes">Conexões</TabsTrigger>
            <TabsTrigger value="mensagens">Mensagens</TabsTrigger>
            <TabsTrigger value="erros">Erros e heartbeat</TabsTrigger>
            <TabsTrigger value="dados">Dados</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="resultados">
          <Resultados corretorId={id} />
        </TabsContent>
        <TabsContent value="automacoes">
          <PainelAutomacoes corretorId={id} />
        </TabsContent>
        <TabsContent value="horarios">
          <PainelHorarios corretorId={id} />
        </TabsContent>
        <TabsContent value="conexoes">
          <PainelConexoes corretorId={id} />
        </TabsContent>
        <TabsContent value="mensagens">
          <EditorMensagens corretorId={id} />
        </TabsContent>
        <TabsContent value="erros">
          <ErrosHeartbeat corretorId={id} nome={c.nome} />
        </TabsContent>
        <TabsContent value="dados">
          <Dados corretorId={id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
