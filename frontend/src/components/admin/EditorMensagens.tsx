import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Copy, FileText, ImageIcon, Info, Loader2, Plus, RefreshCw, Save, Star, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ConversaComMidias } from '@/components/common/BolhaWhatsapp';
import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { VARIAVEIS } from '@/lib/variaveis';
import type { ModeloEntrada, ModeloMensagem, PreviaMensagem, StatusMeta } from '@/types';

const NOVO: ModeloEntrada = {
  nome: 'Novo modelo',
  corpo: '{saudacao}, {primeiro_nome}! Tudo bem? Aqui é a assistente virtual da {nome_corretor}. ',
  escopo: 'EMPREENDIMENTO',
  empreendimentoId: null,
  statusMeta: 'RASCUNHO',
  nomeTemplateMeta: null,
  ativo: true,
  comImagens: false,
};
const ESCOPO: Record<ModeloEntrada['escopo'], string> = {
  PADRAO: 'Mensagem padrão',
  RESERVA: 'Reserva (empreendimento sem link ou imagens)',
  GENERICA: 'Genérica (sem empreendimento)',
  EMPREENDIMENTO: 'Por empreendimento',
};
const STATUS: Record<StatusMeta, string> = { RASCUNHO: 'somente prévia', PENDENTE: 'em análise na Meta', APROVADO: 'aprovado pela Meta', REJEITADO: 'rejeitado pela Meta' };
const SEM = '__sem';

function SeloMeta({ s }: { s: StatusMeta }) {
  return s === 'APROVADO' ? (
    <Pill tom="sucesso" icone={BadgeCheck}>
      Aprovado pela Meta
    </Pill>
  ) : s === 'PENDENTE' ? (
    <Pill tom="info">Em análise na Meta</Pill>
  ) : s === 'REJEITADO' ? (
    <Pill tom="perigo">Rejeitado pela Meta</Pill>
  ) : (
    <Pill tom="neutro" icone={FileText}>
      Somente prévia
    </Pill>
  );
}

export function EditorMensagens({ corretorId }: { corretorId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['modelos', corretorId], queryFn: () => api.modelos(corretorId) });
  const emps = useQuery({ queryKey: ['opcoes-empreendimentos'], queryFn: () => api.opcoesEmpreendimentos() });
  const [selId, setSelId] = useState<string | null>(null);
  const [form, setForm] = useState<ModeloEntrada>(NOVO);
  const [teste, setTeste] = useState({ empreendimentoId: '' as string, nomeCliente: 'Mariana Souza' });
  const [previa, setPrevia] = useState<PreviaMensagem | null>(null);
  const [excluir, setExcluir] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!q.data?.length || selId) return;
    const m = q.data.find((x) => x.escopo === 'PADRAO') ?? q.data[0]!;
    selecionar(m);
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!teste.empreendimentoId && emps.data?.length) setTeste((t) => ({ ...t, empreendimentoId: emps.data![0]!.id }));
  }, [emps.data, teste.empreendimentoId]);

  const empPrevia = form.escopo === 'GENERICA' ? null : form.escopo === 'EMPREENDIMENTO' && form.empreendimentoId ? form.empreendimentoId : teste.empreendimentoId || null;
  useEffect(() => {
    const t = setTimeout(() => {
      api
        .previaModelo(corretorId, form.corpo, { empreendimentoId: empPrevia, nomeCliente: teste.nomeCliente, comImagens: form.comImagens })
        .then(setPrevia)
        .catch(() => setPrevia(null));
    }, 250);
    return () => clearTimeout(t);
  }, [form.corpo, form.comImagens, empPrevia, teste.nomeCliente, corretorId]);

  function selecionar(m: ModeloMensagem | null) {
    setSelId(m?.id ?? 'novo');
    setForm(
      m
        ? {
            nome: m.nome,
            corpo: m.edicao?.corpo ?? m.corpo,
            escopo: m.escopo,
            empreendimentoId: m.empreendimentoId,
            statusMeta: m.edicao?.statusMeta ?? m.statusMeta,
            nomeTemplateMeta: m.edicao?.nomeTemplateMeta ?? m.nomeTemplateMeta,
            ativo: m.ativo,
            comImagens: m.comImagens,
          }
        : NOVO,
    );
  }

  const invalidar = () => qc.invalidateQueries({ queryKey: ['modelos', corretorId] });
  const aoErrar = (e: unknown) => toast.error(mensagemErro(e));

  const salvar = useMutation({
    mutationFn: () => api.salvarModelo(corretorId, form, selId && selId !== 'novo' ? selId : undefined),
    onSuccess: (m) => {
      invalidar();
      selecionar(m);
      toast.success(m.edicao ? 'Nova versão salva. A versão aprovada continua sendo enviada até esta ser aprovada.' : 'Modelo salvo');
    },
    onError: aoErrar,
  });
  const padrao = useMutation({
    mutationFn: (id: string) => api.definirModeloPadrao(corretorId, id),
    onSuccess: (lista) => {
      qc.setQueryData(['modelos', corretorId], lista);
      setForm((f) => ({ ...f, escopo: 'PADRAO', empreendimentoId: null }));
      toast.success('Definido como mensagem padrão');
    },
    onError: aoErrar,
  });
  const duplicar = useMutation({
    mutationFn: (id: string) => api.duplicarModelo(corretorId, id),
    onSuccess: (m) => {
      invalidar();
      selecionar(m);
      toast.success('Cópia criada (inativa, como rascunho)');
    },
    onError: aoErrar,
  });
  const remover = useMutation({
    mutationFn: (id: string) => api.excluirModelo(corretorId, id),
    onSuccess: (lista) => {
      qc.setQueryData(['modelos', corretorId], lista);
      selecionar(lista.find((x) => x.escopo === 'PADRAO') ?? lista[0] ?? null);
      toast.success('Modelo excluído');
    },
    onError: aoErrar,
  });
  const descartar = useMutation({
    mutationFn: (id: string) => api.descartarEdicaoModelo(corretorId, id),
    onSuccess: (m) => {
      invalidar();
      selecionar(m);
      toast.success('Nova versão descartada; segue a versão aprovada');
    },
    onError: aoErrar,
  });
  const sincronizar = useMutation({
    mutationFn: (id: string) => api.sincronizarModeloMeta(corretorId, id),
    onSuccess: (r) => {
      invalidar();
      selecionar(r.modelo);
      toast.success(`Situação na Meta: ${STATUS[r.statusMeta as StatusMeta] ?? r.statusMeta}`);
    },
    onError: aoErrar,
  });

  function inserir(v: string) {
    const el = area.current;
    const token = `{${v}}`;
    if (!el) return setForm((f) => ({ ...f, corpo: f.corpo + token }));
    const ini = el.selectionStart;
    const fim = el.selectionEnd;
    const corpo = form.corpo.slice(0, ini) + token + form.corpo.slice(fim);
    setForm((f) => ({ ...f, corpo }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(ini + token.length, ini + token.length);
    });
  }

  if (q.isLoading) return <LinhasCarregando linhas={6} />;
  if (q.error) return <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />;
  const lista = q.data ?? [];
  const atual = lista.find((m) => m.id === selId);
  const invalido = !form.nome.trim() || !form.corpo.trim() || (form.escopo === 'EMPREENDIMENTO' && !form.empreendimentoId) || (form.statusMeta === 'APROVADO' && !form.nomeTemplateMeta?.trim());
  const aprovadaEmUso = atual && atual.statusMeta === 'APROVADO' && (atual.edicao || form.corpo !== atual.corpo);
  const ocupado = salvar.isPending || padrao.isPending || duplicar.isPending || remover.isPending || descartar.isPending || sincronizar.isPending;

  return (
    <div className="grid gap-4 xl:grid-cols-[300px_1fr]">
      <SecaoCard
        titulo="Modelos"
        acoes={
          <Button size="sm" variant="outline" onClick={() => selecionar(null)}>
            <Plus /> Novo
          </Button>
        }
      >
        <ul className="-mx-2 space-y-1">
          {lista.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => selecionar(m)} className={cn('w-full rounded-lg px-3 py-2.5 text-left transition-colors', selId === m.id ? 'bg-accent' : 'hover:bg-muted')}>
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {m.escopo === 'PADRAO' && <Star className="size-3.5 fill-primary text-primary" aria-label="Padrão" />}
                  {m.comImagens && <ImageIcon className="size-3.5 text-muted-foreground" aria-label="Com imagens" />}
                  <span className="truncate">{m.nome}</span>
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {m.escopo === 'EMPREENDIMENTO' ? m.empreendimentoNome : ESCOPO[m.escopo]} · {STATUS[m.statusMeta]}
                  {m.edicao && ' · nova versão em edição'}
                  {!m.ativo && ' · inativo'}
                </span>
              </button>
            </li>
          ))}
          {selId === 'novo' && <li className="rounded-lg bg-accent px-3 py-2.5 text-sm font-medium">Novo modelo (não salvo)</li>}
        </ul>
      </SecaoCard>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <SecaoCard
          titulo={selId === 'novo' ? 'Novo modelo' : 'Editar modelo'}
          descricao={atual ? `Versão ${atual.versao} · atualizado ${tempoRelativo(atual.atualizadoEm)}` : undefined}
          acoes={atual && <SeloMeta s={atual.statusMeta} />}
        >
          <div className="space-y-4">
            {atual && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => duplicar.mutate(atual.id)} disabled={ocupado}>
                  <Copy /> Duplicar
                </Button>
                {atual.escopo !== 'PADRAO' && (
                  <Button size="sm" variant="outline" onClick={() => padrao.mutate(atual.id)} disabled={ocupado}>
                    <Star /> Definir como padrão
                  </Button>
                )}
                {atual.edicao && (
                  <Button size="sm" variant="outline" onClick={() => descartar.mutate(atual.id)} disabled={ocupado}>
                    <Undo2 /> Descartar nova versão
                  </Button>
                )}
                {(atual.edicao?.nomeTemplateMeta ?? atual.nomeTemplateMeta) && (
                  <Button size="sm" variant="outline" onClick={() => sincronizar.mutate(atual.id)} disabled={ocupado}>
                    {sincronizar.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Consultar a Meta
                  </Button>
                )}
                {atual.escopo !== 'PADRAO' && (
                  <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => setExcluir(true)} disabled={ocupado}>
                    <Trash2 /> Excluir
                  </Button>
                )}
              </div>
            )}

            {aprovadaEmUso && (
              <div className="rounded-lg border border-success/30 bg-success-soft/40 p-3">
                <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-success">
                  <BadgeCheck className="size-3.5" /> Versão aprovada em uso (v{atual.versao})
                </p>
                <p className="whitespace-pre-wrap text-xs text-muted-foreground">{atual.corpo}</p>
                <p className="mt-2 text-xs text-muted-foreground">Ao salvar, o texto abaixo vira uma nova versão. A versão aprovada continua sendo enviada até a nova ser aprovada pela Meta.</p>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="m-nome">Nome do modelo</Label>
                <Input id="m-nome" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Uso</Label>
                <Select
                  value={form.escopo}
                  disabled={atual?.escopo === 'PADRAO'}
                  onValueChange={(v) => {
                    const escopo = v as ModeloEntrada['escopo'];
                    setForm({ ...form, escopo, empreendimentoId: escopo === 'EMPREENDIMENTO' ? form.empreendimentoId : null, comImagens: escopo === 'GENERICA' ? false : form.comImagens });
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(ESCOPO) as ModeloEntrada['escopo'][])
                      .filter((k) => k !== 'PADRAO' || form.escopo === 'PADRAO')
                      .map((k) => (
                        <SelectItem key={k} value={k}>
                          {ESCOPO[k]}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              {form.escopo === 'EMPREENDIMENTO' && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Empreendimento</Label>
                  <Select value={form.empreendimentoId ?? SEM} onValueChange={(v) => setForm({ ...form, empreendimentoId: v === SEM ? null : v })}>
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Selecione" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SEM} disabled>
                        Selecione o empreendimento
                      </SelectItem>
                      {(emps.data ?? []).map((e) => (
                        <SelectItem key={e.id} value={e.id}>
                          {e.nome}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="m-corpo">Texto da mensagem</Label>
              <div className="flex flex-wrap gap-1.5" aria-label="Variáveis disponíveis">
                {VARIAVEIS.map((v) => (
                  <Tooltip key={v.chave}>
                    <TooltipTrigger asChild>
                      <button type="button" onClick={() => inserir(v.chave)} className="rounded-md border border-primary/20 bg-accent px-2 py-0.5 font-mono text-xs text-accent-foreground transition-colors hover:border-primary/50 hover:bg-primary hover:text-white">
                        {`{${v.chave}}`}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {v.descricao} — ex.: {v.exemplo}
                    </TooltipContent>
                  </Tooltip>
                ))}
              </div>
              <Textarea id="m-corpo" ref={area} rows={9} value={form.corpo} onChange={(e) => setForm({ ...form, corpo: e.target.value })} className="font-[450] leading-relaxed" />
              <p className="text-right text-xs text-muted-foreground">{form.corpo.length} caracteres</p>
            </div>

            <label className={cn('flex items-start gap-3 rounded-lg border p-3 text-sm', form.escopo === 'GENERICA' && 'opacity-60')}>
              <Switch checked={form.comImagens} disabled={form.escopo === 'GENERICA'} onCheckedChange={(v) => setForm({ ...form, comImagens: v })} className="mt-0.5" />
              <span>
                <span className="font-medium">Acompanha imagens do empreendimento</span>
                <span className="block text-xs text-muted-foreground">Envia só as imagens selecionadas do próprio empreendimento. Se ele não tiver imagens, a mensagem de reserva é usada.</span>
              </span>
            </label>

            <div className="rounded-lg border bg-muted/40 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Situação na Meta</Label>
                  <Select value={form.statusMeta} onValueChange={(v) => setForm({ ...form, statusMeta: v as StatusMeta })}>
                    <SelectTrigger className="w-full bg-card">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="RASCUNHO">Somente prévia (copiar / wa.me)</SelectItem>
                      <SelectItem value="PENDENTE">Enviado para análise da Meta</SelectItem>
                      <SelectItem value="APROVADO">Aprovado pela Meta</SelectItem>
                      <SelectItem value="REJEITADO">Rejeitado pela Meta</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="m-meta">Nome do template na Meta</Label>
                  <Input id="m-meta" className="bg-card font-mono text-sm" value={form.nomeTemplateMeta ?? ''} onChange={(e) => setForm({ ...form, nomeTemplateMeta: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') || null })} placeholder="lead_boas_vindas" />
                </div>
              </div>
              <p className="mt-3 flex gap-2 text-xs text-muted-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Só modelos <strong className="font-semibold">aprovados pela Meta</strong> são enviados automaticamente pela API oficial do WhatsApp. Os demais ficam disponíveis para visualizar e copiar.
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch checked={form.ativo} onCheckedChange={(v) => setForm({ ...form, ativo: v })} /> Modelo ativo
              </label>
              <Button onClick={() => salvar.mutate()} disabled={ocupado || invalido}>
                {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} {aprovadaEmUso ? 'Salvar nova versão' : 'Salvar modelo'}
              </Button>
            </div>
          </div>
        </SecaoCard>

        <SecaoCard titulo="Prévia" descricao="Como o cliente vai receber">
          <div className="mb-3 space-y-2">
            {form.escopo !== 'EMPREENDIMENTO' && form.escopo !== 'GENERICA' && (
              <Select value={teste.empreendimentoId} onValueChange={(v) => setTeste((t) => ({ ...t, empreendimentoId: v }))}>
                <SelectTrigger className="w-full" aria-label="Empreendimento da prévia">
                  <SelectValue placeholder="Empreendimento da prévia" />
                </SelectTrigger>
                <SelectContent>
                  {(emps.data ?? []).map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.nome}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Input value={teste.nomeCliente} onChange={(e) => setTeste((t) => ({ ...t, nomeCliente: e.target.value }))} aria-label="Nome do cliente da prévia" placeholder="Nome do cliente" />
          </div>
          <ConversaComMidias texto={previa?.texto ?? ''} imagens={previa?.imagens} link={previa?.link} nomeContato={teste.nomeCliente || 'Cliente'} />
          {previa?.pendencias?.length ? (
            <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
              Materiais pendentes deste empreendimento: {previa.pendencias.join(', ')}. No envio automático, a mensagem de reserva é usada e a pendência fica registrada.
            </p>
          ) : null}
          {previa?.faltando.length ? (
            <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
              Sem informação confirmada para: {previa.faltando.join(', ')}. No envio automático, outro modelo é usado nesses casos.
            </p>
          ) : null}
        </SecaoCard>
      </div>

      <AlertDialog open={excluir} onOpenChange={setExcluir}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir “{atual?.nome}”?</AlertDialogTitle>
            <AlertDialogDescription>O modelo deixa de ser usado nas mensagens automáticas. As mensagens já enviadas com ele continuam no histórico.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => atual && remover.mutate(atual.id)}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

