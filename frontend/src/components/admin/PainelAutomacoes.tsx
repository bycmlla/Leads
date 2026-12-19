import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, FlaskConical, Loader2, Lock, Pause, Play, RotateCw, Stethoscope } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { Pill, PontoStatus } from '@/components/common/Pill';
import { SeloAutomacao } from '@/components/common/Selos';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { formatarDataHora, tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Automacao, ChaveAutomacao, ItemDiagnostico, PainelAutomacoes as Painel } from '@/types';

type Comando = 'start' | 'stop' | 'restart' | 'pause' | 'resume';

export function useAutomacoes(corretorId: string) {
  return useQuery({ queryKey: ['automacoes', corretorId], queryFn: () => api.automacoes(corretorId), refetchInterval: 15_000 });
}

export function useComandoOperacao(corretorId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: Comando) => api.comandoOperacao(corretorId, c),
    onSuccess: (p, c) => {
      qc.setQueryData(['automacoes', corretorId], p);
      qc.invalidateQueries({ queryKey: ['operacao'] });
      qc.invalidateQueries({ queryKey: ['corretores'] });
      toast.success({ start: 'Operação iniciada', resume: 'Operação retomada', restart: 'Automações reiniciadas', stop: 'Todas as automações foram pausadas', pause: 'Todas as automações foram pausadas' }[c]);
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/** Botão em destaque: pausar ou retomar toda a operação do corretor. */
export function BotaoPausarRetomar({ corretorId }: { corretorId: string }) {
  const q = useAutomacoes(corretorId);
  const cmd = useComandoOperacao(corretorId);
  const [confirmar, setConfirmar] = useState(false);
  if (!q.data) return null;
  const ativa = q.data.operacaoAtiva;
  return (
    <>
      <Button size="lg" variant={ativa ? 'outline' : 'default'} className={cn('h-11', ativa && 'border-warning/40 text-warning hover:bg-warning-soft hover:text-warning')} disabled={cmd.isPending} onClick={() => (ativa ? setConfirmar(true) : cmd.mutate('resume'))}>
        {cmd.isPending ? <Loader2 className="animate-spin" /> : ativa ? <Pause /> : <Play />}
        {ativa ? 'Pausar operação' : 'Retomar operação'}
      </Button>
      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Pausar toda a operação?</AlertDialogTitle>
            <AlertDialogDescription>O robô para de monitorar o portal e nenhuma mensagem automática será enviada até a operação ser retomada. A corretora verá "Atendimento automático pausado".</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => cmd.mutate('stop')}>Pausar operação</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function CartaoAutomacao({ a, corretorId, operacaoAtiva }: { a: Automacao; corretorId: string; operacaoAtiva: boolean }) {
  const qc = useQueryClient();
  const alternar = useMutation({
    mutationFn: (v: boolean) => api.configurarAutomacao(corretorId, a.chave, v),
    onMutate: (v) => {
      qc.setQueryData(['automacoes', corretorId], (p: Painel | undefined) => p && { ...p, automacoes: p.automacoes.map((x) => (x.chave === a.chave ? { ...x, habilitada: v, estado: v ? 'INICIANDO' : 'DESLIGADO' } : x)) });
    },
    onSuccess: (p, v) => {
      qc.setQueryData(['automacoes', corretorId], p);
      toast.success(`${a.nome} ${v ? 'ativada' : 'desligada'}`);
    },
    onError: (e) => {
      toast.error(mensagemErro(e));
      qc.invalidateQueries({ queryKey: ['automacoes', corretorId] });
    },
  });
  const testar = useMutation({
    mutationFn: () => api.testarAutomacao(corretorId, a.chave),
    onSuccess: (r) => (r.ok ? toast.success(r.mensagem, { description: r.detalhes?.join(' · ') }) : toast.warning(r.mensagem, { description: r.detalhes?.join(' · ') })),
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const funcionando = a.estado === 'ATIVO';
  return (
    <article className={cn('card-surface flex flex-col p-5 transition-colors', !a.implementada && 'bg-muted/40')}>
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-foreground">{a.nome}</h3>
            {!a.implementada && (
              <Pill tom="neutro" icone={Lock}>
                Bloqueada
              </Pill>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{a.descricao}</p>
        </div>
        <Switch
          checked={a.habilitada}
          disabled={!a.implementada || alternar.isPending}
          onCheckedChange={(v) => alternar.mutate(v)}
          aria-label={`${a.habilitada ? 'Desligar' : 'Ligar'} ${a.nome}`}
          className="mt-0.5"
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Estado real:</span>
        <SeloAutomacao estado={a.estado} />
        {a.habilitada && !funcionando && operacaoAtiva && a.estado !== 'INICIANDO' && <span className="text-xs text-warning">habilitada, mas não está funcionando</span>}
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">{a.motivoBloqueio ?? a.detalheEstado}</p>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t pt-3 text-xs">
        <div>
          <dt className="text-muted-foreground">Última execução</dt>
          <dd className="font-medium" title={formatarDataHora(a.ultimaExecucaoEm)}>
            {tempoRelativo(a.ultimaExecucaoEm)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Último sucesso</dt>
          <dd className="font-medium" title={formatarDataHora(a.ultimoSucessoEm)}>
            {tempoRelativo(a.ultimoSucessoEm)}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-muted-foreground">Último erro</dt>
          <dd className={cn('font-medium', a.ultimoErro ? 'text-danger' : 'text-muted-foreground')}>{a.ultimoErro ? `${a.ultimoErro} (${tempoRelativo(a.ultimoErroEm)})` : 'Nenhum'}</dd>
        </div>
      </dl>
      {a.testavel && a.implementada && (
        <div className="mt-4 flex justify-end">
          <Button variant="outline" size="sm" onClick={() => testar.mutate()} disabled={testar.isPending}>
            {testar.isPending ? <Loader2 className="animate-spin" /> : <FlaskConical />} Testar
          </Button>
        </div>
      )}
    </article>
  );
}

export function PainelAutomacoes({ corretorId }: { corretorId: string }) {
  const q = useAutomacoes(corretorId);
  const cmd = useComandoOperacao(corretorId);
  const [diag, setDiag] = useState<ItemDiagnostico[] | null>(null);
  const diagnosticar = useMutation({ mutationFn: () => api.diagnostico(corretorId), onSuccess: setDiag, onError: (e) => toast.error(mensagemErro(e)) });

  if (q.isLoading) return <LinhasCarregando linhas={6} />;
  if (q.error || !q.data)
    return (
      <div className="card-surface">
        <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
      </div>
    );
  const p = q.data;
  const ativas = p.automacoes.filter((a) => a.estado === 'ATIVO').length;
  const habilitadas = p.automacoes.filter((a) => a.habilitada).length;
  const ocupado = cmd.isPending;

  return (
    <div className="space-y-5">
      <div className="card-surface flex flex-col gap-4 p-5 lg:flex-row lg:items-center">
        <div className="flex flex-1 items-center gap-4">
          <span className={cn('grid size-12 place-items-center rounded-xl', p.operacaoAtiva ? 'bg-success-soft' : 'bg-warning-soft')}>
            <PontoStatus tom={p.operacaoAtiva ? (p.foraDoHorario ? 'aviso' : 'sucesso') : 'aviso'} pulsar={p.operacaoAtiva && !p.foraDoHorario} />
          </span>
          <div>
            <p className="font-semibold">{p.operacaoAtiva ? (p.foraDoHorario ? 'Operação ligada — fora do horário programado' : 'Operação em andamento') : 'Operação pausada'}</p>
            <p className="text-sm text-muted-foreground">
              {ativas} de {habilitadas} automação(ões) habilitada(s) funcionando · último heartbeat {tempoRelativo(p.ultimoHeartbeatEm)}
              {p.instancia ? ` · instância ${p.instancia}` : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!p.operacaoAtiva ? (
            <Button onClick={() => cmd.mutate('start')} disabled={ocupado}>
              {ocupado ? <Loader2 className="animate-spin" /> : <Play />} Iniciar operação
            </Button>
          ) : (
            <Button variant="outline" onClick={() => cmd.mutate('stop')} disabled={ocupado}>
              <Pause /> Pausar todas
            </Button>
          )}
          {!p.operacaoAtiva && (
            <Button variant="outline" onClick={() => cmd.mutate('resume')} disabled={ocupado}>
              <Activity /> Retomar operação
            </Button>
          )}
          <Button variant="outline" onClick={() => cmd.mutate('restart')} disabled={ocupado}>
            <RotateCw /> Reiniciar automações
          </Button>
          <Button variant="secondary" onClick={() => diagnosticar.mutate()} disabled={diagnosticar.isPending}>
            {diagnosticar.isPending ? <Loader2 className="animate-spin" /> : <Stethoscope />} Executar diagnóstico
          </Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {p.automacoes.map((a) => (
          <CartaoAutomacao key={a.chave as ChaveAutomacao} a={a} corretorId={corretorId} operacaoAtiva={p.operacaoAtiva} />
        ))}
      </div>

      <Dialog open={!!diag} onOpenChange={(a) => !a && setDiag(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Diagnóstico da operação</DialogTitle>
            <DialogDescription>Verificação em tempo real dos componentes necessários.</DialogDescription>
          </DialogHeader>
          <ul className="divide-y">
            {diag?.map((d) => (
              <li key={d.nome} className="flex items-start gap-3 py-2.5">
                <Pill tom={d.nivel === 'OK' ? 'sucesso' : d.nivel === 'AVISO' ? 'aviso' : 'perigo'}>{d.nivel === 'OK' ? 'OK' : d.nivel === 'AVISO' ? 'Atenção' : 'Erro'}</Pill>
                <div>
                  <p className="text-sm font-medium">{d.nome}</p>
                  <p className="text-sm text-muted-foreground">{d.detalhe}</p>
                </div>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
