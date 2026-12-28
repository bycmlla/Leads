import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, ChevronRight, FileUp, Images, Loader2, Play, Plus, Search, UploadCloud, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { SeloEmpreendimento } from '@/components/common/Selos';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { STATUS_EMPREENDIMENTO } from '@/lib/rotulos';
import { tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { StatusEmpreendimento } from '@/types';

const MAX_MB = 80;

function Envio() {
  const qc = useQueryClient();
  const entrada = useRef<HTMLInputElement>(null);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [arrastando, setArrastando] = useState(false);
  const [progresso, setProgresso] = useState<number | null>(null);
  const [recebidos, setRecebidos] = useState<string[]>([]);

  const prog = useQuery({
    queryKey: ['books-progresso'],
    queryFn: () => api.progressoBooks(),
    refetchInterval: (q) => (q.state.data?.emAndamento ? 1500 : false),
  });
  const emAndamento = prog.data?.emAndamento ?? false;
  const anterior = useRef(emAndamento);
  useEffect(() => {
    if (anterior.current && !emAndamento) {
      qc.invalidateQueries({ queryKey: ['empreendimentos'] });
      const erros = prog.data?.erros.length ?? 0;
      if (erros) toast.warning(`Processamento concluído com ${erros} erro(s).`);
      else toast.success('Processamento concluído. Revise e aprove as informações extraídas.');
    }
    anterior.current = emAndamento;
  }, [emAndamento, prog.data, qc]);

  function adicionar(lista: FileList | null) {
    if (!lista) return;
    const novos: File[] = [];
    for (const f of Array.from(lista)) {
      if (!/\.pdf$/i.test(f.name)) {
        toast.error(`${f.name}: envie apenas arquivos PDF.`);
        continue;
      }
      if (f.size > MAX_MB * 1024 * 1024) {
        toast.error(`${f.name}: arquivo acima de ${MAX_MB} MB.`);
        continue;
      }
      novos.push(f);
    }
    setArquivos((a) => [...a, ...novos.filter((n) => !a.some((x) => x.name === n.name))]);
  }

  const enviar = useMutation({
    mutationFn: () => api.enviarBooks(arquivos, setProgresso),
    onSuccess: (r) => {
      setProgresso(null);
      setArquivos([]);
      setRecebidos(r.recebidos);
      r.rejeitados.forEach((x) => toast.error(`${x.arquivo}: ${x.motivo}`));
      if (r.recebidos.length) toast.success(`${r.recebidos.length} arquivo(s) recebido(s). Clique em "Processar" para extrair as informações.`);
    },
    onError: (e) => {
      setProgresso(null);
      toast.error(mensagemErro(e));
    },
  });
  const processar = useMutation({
    mutationFn: () => api.processarBooks(recebidos.length ? recebidos : undefined),
    onSuccess: (p) => {
      qc.setQueryData(['books-progresso'], p);
      setRecebidos([]);
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });

  const pct = prog.data && prog.data.total ? Math.round((prog.data.concluidos / prog.data.total) * 100) : 0;

  return (
    <SecaoCard titulo="Enviar books" descricao="Arraste um ou mais PDFs. As informações extraídas ficam “Aguardando revisão” e só entram nas mensagens após aprovação.">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setArrastando(true);
        }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => {
          e.preventDefault();
          setArrastando(false);
          adicionar(e.dataTransfer.files);
        }}
        className={cn('flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors', arrastando ? 'border-primary bg-primary/5' : 'border-border')}
      >
        <UploadCloud className="size-8 text-primary" aria-hidden />
        <p className="text-sm font-medium">Arraste os PDFs aqui</p>
        <p className="text-xs text-muted-foreground">ou</p>
        <Button variant="outline" size="sm" onClick={() => entrada.current?.click()}>
          <FileUp /> Selecionar arquivos
        </Button>
        <input
          ref={entrada}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          onChange={(e) => {
            adicionar(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {arquivos.length > 0 && (
        <ul className="mt-4 divide-y rounded-lg border">
          {arquivos.map((f) => (
            <li key={f.name} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="truncate">{f.name}</span>
              <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular">
                {(f.size / 1024 / 1024).toFixed(1)} MB
                <Button variant="ghost" size="icon-xs" aria-label={`Remover ${f.name}`} onClick={() => setArquivos((a) => a.filter((x) => x !== f))} disabled={enviar.isPending}>
                  <X />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {progresso !== null && (
        <div className="mt-3 space-y-1">
          <Progress value={progresso} />
          <p className="text-xs text-muted-foreground tabular">Enviando… {progresso}%</p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {arquivos.length > 0 && (
          <Button onClick={() => enviar.mutate()} disabled={enviar.isPending}>
            {enviar.isPending ? <Loader2 className="animate-spin" /> : <UploadCloud />} Enviar {arquivos.length} arquivo(s)
          </Button>
        )}
        <Button variant={arquivos.length ? 'outline' : 'default'} onClick={() => processar.mutate()} disabled={processar.isPending || emAndamento}>
          {processar.isPending || emAndamento ? <Loader2 className="animate-spin" /> : <Play />}
          {recebidos.length ? `Processar ${recebidos.length} enviado(s)` : 'Processar pendentes'}
        </Button>
      </div>

      {prog.data && (prog.data.emAndamento || prog.data.concluidoEm) && (
        <div className="mt-4 rounded-lg bg-muted/60 p-3" aria-live="polite">
          <div className="mb-1.5 flex items-center justify-between text-sm">
            <span className="font-medium">{prog.data.emAndamento ? prog.data.etapa : 'Último processamento'}</span>
            <span className="text-muted-foreground tabular">
              {prog.data.concluidos}/{prog.data.total}
            </span>
          </div>
          <Progress value={prog.data.emAndamento ? pct : 100} />
          <p className="mt-1.5 text-xs text-muted-foreground">
            {prog.data.emAndamento ? (prog.data.atual ? `Processando: ${prog.data.atual}` : 'Preparando…') : `Concluído ${tempoRelativo(prog.data.concluidoEm)}`}
          </p>
          {prog.data.erros.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-danger">
              {prog.data.erros.map((e) => (
                <li key={e.arquivo}>
                  {e.arquivo}: {e.erro}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </SecaoCard>
  );
}

function NovoEmpreendimento() {
  const qc = useQueryClient();
  const navegar = useNavigate();
  const [aberto, setAberto] = useState(false);
  const [f, setF] = useState({ nome: '', bairro: '', cidade: 'Salvador', estado: 'BA' });
  const criar = useMutation({
    mutationFn: () => api.criarEmpreendimento({ nome: f.nome.trim(), bairro: f.bairro || null, cidade: f.cidade || null, estado: f.estado || null }),
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ['empreendimentos'] });
      toast.success('Empreendimento criado');
      setAberto(false);
      navegar(`/admin/empreendimentos/${e.id}`);
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  return (
    <>
      <Button size="lg" className="h-11" onClick={() => setAberto(true)}>
        <Plus /> Novo empreendimento
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo empreendimento</DialogTitle>
            <DialogDescription>Cadastro manual. Ele fica aguardando revisão até ser aprovado.</DialogDescription>
          </DialogHeader>
          <form
            id="form-emp"
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              criar.mutate();
            }}
          >
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ne-nome">Nome</Label>
              <Input id="ne-nome" required minLength={2} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ne-bairro">Bairro</Label>
              <Input id="ne-bairro" value={f.bairro} onChange={(e) => setF({ ...f, bairro: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ne-cidade">Cidade</Label>
              <Input id="ne-cidade" value={f.cidade} onChange={(e) => setF({ ...f, cidade: e.target.value })} />
            </div>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(false)}>
              Cancelar
            </Button>
            <Button type="submit" form="form-emp" disabled={criar.isPending || f.nome.trim().length < 2}>
              {criar.isPending && <Loader2 className="animate-spin" />} Criar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function Empreendimentos() {
  const [busca, setBusca] = useState('');
  const [status, setStatus] = useState<StatusEmpreendimento | 'TODOS'>('TODOS');
  const q = useQuery({ queryKey: ['empreendimentos'], queryFn: () => api.empreendimentos() });
  const lista = useMemo(() => {
    const t = busca.trim().toLocaleLowerCase('pt-BR');
    return (q.data ?? []).filter((e) => (status === 'TODOS' || e.status === status) && (!t || `${e.nome} ${e.bairro ?? ''} ${e.cidade ?? ''}`.toLocaleLowerCase('pt-BR').includes(t)));
  }, [q.data, busca, status]);
  const contagem = useMemo(() => {
    const c: Partial<Record<StatusEmpreendimento, number>> = {};
    for (const e of q.data ?? []) c[e.status] = (c[e.status] ?? 0) + 1;
    return c;
  }, [q.data]);

  return (
    <div>
      <PageHeader titulo="Empreendimentos e books" descricao="Informações comerciais extraídas dos books. Só informações aprovadas são usadas nas mensagens automáticas." acoes={
          <>
            <Button asChild variant="outline" size="lg" className="h-11">
              <Link to="/admin/empreendimentos/imagens">
                <Images /> Imagens do Cloudinary
              </Link>
            </Button>
            <NovoEmpreendimento />
          </>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <SecaoCard
          titulo={`${q.data?.length ?? 0} empreendimentos`}
          descricao={Object.entries(contagem)
            .map(([k, v]) => `${v} ${STATUS_EMPREENDIMENTO[k as StatusEmpreendimento].rotulo.toLowerCase()}`)
            .join(' · ')}
        >
          <div className="mb-3 flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input className="pl-9" placeholder="Buscar por nome ou bairro" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar empreendimento" />
            </div>
            <Select value={status} onValueChange={(v) => setStatus(v as typeof status)}>
              <SelectTrigger className="sm:w-56" aria-label="Filtrar por status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="TODOS">Todos os status</SelectItem>
                {Object.entries(STATUS_EMPREENDIMENTO).map(([k, v]) => (
                  <SelectItem key={k} value={k}>
                    {v.rotulo}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {q.error ? (
            <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
          ) : q.isLoading ? (
            <LinhasCarregando />
          ) : !lista.length ? (
            <Vazio titulo="Nenhum empreendimento encontrado" icone={Building2} />
          ) : (
            <ul className="divide-y">
              {lista.map((e) => (
                <li key={e.id}>
                  <Link to={`/admin/empreendimentos/${e.id}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-accent/60">
                    <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <Building2 className="size-5" aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{e.nome}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[e.bairro, e.cidade].filter(Boolean).join(', ') || 'Localização não informada'} · {e.tipologias} {e.tipologias === 1 ? 'tipologia' : 'tipologias'} · {e.itens} {e.itens === 1 ? 'informação' : 'informações'}
                        {!e.temBook && ' · sem book'}
                      </p>
                    </div>
                    <span className="hidden sm:block">
                      <SeloEmpreendimento status={e.status} />
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SecaoCard>
        <div className="min-w-0 xl:sticky xl:top-20 xl:self-start">
          <Envio />
        </div>
      </div>
    </div>
  );
}
