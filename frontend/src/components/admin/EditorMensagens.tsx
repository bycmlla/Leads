import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, FileText, Info, Loader2, Plus, Save, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ConversaWhatsapp } from '@/components/common/BolhaWhatsapp';
import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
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
import type { ModeloEntrada, ModeloMensagem } from '@/types';

const NOVO: ModeloEntrada = { nome: 'Novo modelo', corpo: '{saudacao}, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. ', escopo: 'EMPREENDIMENTO', empreendimentoId: null, statusMeta: 'RASCUNHO', nomeTemplateMeta: null, ativo: true };
const ESCOPO = { PADRAO: 'Mensagem padrão', GENERICA: 'Genérica (sem empreendimento)', EMPREENDIMENTO: 'Por empreendimento' };
const SEM = '__sem';

function SeloMeta({ s }: { s: ModeloMensagem['statusMeta'] }) {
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
  const [previa, setPrevia] = useState<{ texto: string; faltando: string[] } | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!q.data?.length || selId) return;
    const m = q.data.find((x) => x.escopo === 'PADRAO') ?? q.data[0]!;
    selecionar(m);
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!teste.empreendimentoId && emps.data?.length) setTeste((t) => ({ ...t, empreendimentoId: emps.data![0]!.id }));
  }, [emps.data, teste.empreendimentoId]);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .previaModelo(corretorId, form.corpo, { empreendimentoId: form.escopo === 'GENERICA' ? null : form.escopo === 'EMPREENDIMENTO' && form.empreendimentoId ? form.empreendimentoId : teste.empreendimentoId || null, nomeCliente: teste.nomeCliente })
        .then(setPrevia)
        .catch(() => setPrevia(null));
    }, 250);
    return () => clearTimeout(t);
  }, [form.corpo, form.escopo, form.empreendimentoId, teste, corretorId]);

  function selecionar(m: ModeloMensagem | null) {
    setSelId(m?.id ?? 'novo');
    setForm(m ? { nome: m.nome, corpo: m.corpo, escopo: m.escopo, empreendimentoId: m.empreendimentoId, statusMeta: m.statusMeta, nomeTemplateMeta: m.nomeTemplateMeta, ativo: m.ativo } : NOVO);
  }

  const salvar = useMutation({
    mutationFn: () => api.salvarModelo(corretorId, form, selId && selId !== 'novo' ? selId : undefined),
    onSuccess: (m) => {
      qc.invalidateQueries({ queryKey: ['modelos', corretorId] });
      setSelId(m.id);
      toast.success('Modelo salvo');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const padrao = useMutation({
    mutationFn: (id: string) => api.definirModeloPadrao(corretorId, id),
    onSuccess: (lista) => {
      qc.setQueryData(['modelos', corretorId], lista);
      setForm((f) => ({ ...f, escopo: 'PADRAO' }));
      toast.success('Definido como mensagem padrão');
    },
    onError: (e) => toast.error(mensagemErro(e)),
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
                  <span className="truncate">{m.nome}</span>
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {m.escopo === 'EMPREENDIMENTO' ? m.empreendimentoNome : ESCOPO[m.escopo]} · {m.statusMeta === 'APROVADO' ? 'aprovado pela Meta' : 'somente prévia'}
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
          descricao={atual ? `Atualizado ${tempoRelativo(atual.atualizadoEm)}` : undefined}
          acoes={atual && <SeloMeta s={atual.statusMeta} />}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="m-nome">Nome do modelo</Label>
                <Input id="m-nome" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Uso</Label>
                <Select value={form.escopo} onValueChange={(v) => setForm({ ...form, escopo: v as ModeloEntrada['escopo'], empreendimentoId: v === 'EMPREENDIMENTO' ? form.empreendimentoId : null })}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(ESCOPO).map(([k, r]) => (
                      <SelectItem key={k} value={k}>
                        {r}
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
              <Textarea id="m-corpo" ref={area} rows={7} value={form.corpo} onChange={(e) => setForm({ ...form, corpo: e.target.value })} className="font-[450] leading-relaxed" />
              <p className="text-right text-xs text-muted-foreground">{form.corpo.length} caracteres</p>
            </div>

            <div className="rounded-lg border bg-muted/40 p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Envio automático (Meta)</Label>
                  <Select value={form.statusMeta} onValueChange={(v) => setForm({ ...form, statusMeta: v as ModeloEntrada['statusMeta'] })}>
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
                  <Input id="m-meta" className="bg-card font-mono text-sm" value={form.nomeTemplateMeta ?? ''} onChange={(e) => setForm({ ...form, nomeTemplateMeta: e.target.value || null })} placeholder="lead_boas_vindas_empreendimento" />
                </div>
              </div>
              <p className="mt-3 flex gap-2 text-xs text-muted-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  Só modelos <strong className="font-semibold">aprovados pela Meta</strong> são enviados automaticamente pela API oficial. Modelos em "somente prévia" ficam disponíveis para visualizar, copiar e abrir no WhatsApp manualmente.
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch checked={form.ativo} onCheckedChange={(v) => setForm({ ...form, ativo: v })} /> Modelo ativo
              </label>
              <div className="flex gap-2">
                {atual && atual.escopo !== 'PADRAO' && (
                  <Button variant="outline" onClick={() => padrao.mutate(atual.id)} disabled={padrao.isPending}>
                    <Star /> Definir como padrão
                  </Button>
                )}
                <Button onClick={() => salvar.mutate()} disabled={salvar.isPending || invalido}>
                  {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar modelo
                </Button>
              </div>
            </div>
          </div>
        </SecaoCard>

        <SecaoCard titulo="Prévia" descricao="Preenchida com dados aprovados do banco">
          <div className="mb-3 space-y-2">
            {form.escopo !== 'EMPREENDIMENTO' && form.escopo !== 'GENERICA' && (
              <Select value={teste.empreendimentoId} onValueChange={(v) => setTeste((t) => ({ ...t, empreendimentoId: v }))}>
                <SelectTrigger className="w-full" aria-label="Empreendimento de teste">
                  <SelectValue placeholder="Empreendimento de teste" />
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
            <Input value={teste.nomeCliente} onChange={(e) => setTeste((t) => ({ ...t, nomeCliente: e.target.value }))} aria-label="Nome do cliente de teste" placeholder="Nome do cliente de teste" />
          </div>
          <ConversaWhatsapp texto={previa?.texto ?? ''} nomeContato={teste.nomeCliente || 'Cliente'} />
          {previa?.faltando.length ? (
            <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
              Sem dado aprovado para: {previa.faltando.join(', ')}. Em envio automático, a mensagem genérica é usada nesses casos.
            </p>
          ) : null}
        </SecaoCard>
      </div>
    </div>
  );
}
