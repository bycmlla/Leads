import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, CheckCircle2, ExternalLink, ImageUp, Loader2, Plus, RefreshCw, Save, Star, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro, useAuth } from '@/auth/AuthContext';
import { BotaoCopiar } from '@/components/common/Acoes';
import { ConversaWhatsapp } from '@/components/common/BolhaWhatsapp';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { SeloEmpreendimento } from '@/components/common/Selos';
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
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { formatarDataHora, numero } from '@/lib/format';
import type { EdicaoEmpreendimento, EmpreendimentoDetalhe as Detalhe, ImagemEmpreendimento } from '@/types';

const CAMPOS: { chave: keyof EdicaoEmpreendimento; rotulo: string; longo?: boolean }[] = [
  { chave: 'nome', rotulo: 'Nome' },
  { chave: 'nomeComercial', rotulo: 'Nome comercial' },
  { chave: 'bairro', rotulo: 'Bairro' },
  { chave: 'cidade', rotulo: 'Cidade' },
  { chave: 'estado', rotulo: 'UF' },
  { chave: 'endereco', rotulo: 'Endereço' },
  { chave: 'previsaoEntrega', rotulo: 'Previsão de entrega' },
  { chave: 'linkOficial', rotulo: 'Link para o cliente (vai na mensagem)' },
  { chave: 'resumoCurto', rotulo: 'Resumo curto (se você editar, vira o texto de {informacoes} na mensagem)', longo: true },
  { chave: 'resumoComercial', rotulo: 'Resumo comercial', longo: true },
];

const rotuloStatusItem = (s: 'PENDENTE' | 'APROVADO' | 'REJEITADO') => (s === 'APROVADO' ? 'Aprovada' : s === 'REJEITADO' ? 'Rejeitada' : 'Pendente');
const tomStatusItem = (s: 'PENDENTE' | 'APROVADO' | 'REJEITADO') => (s === 'APROVADO' ? 'sucesso' : s === 'REJEITADO' ? 'perigo' : 'neutro') as 'sucesso' | 'perigo' | 'neutro';

function Edicao({ e }: { e: Detalhe }) {
  const qc = useQueryClient();
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => {
    setF(Object.fromEntries(CAMPOS.map((c) => [c.chave, (e[c.chave as keyof Detalhe] as string | null) ?? ''])));
  }, [e]);
  const salvar = useMutation({
    mutationFn: () => api.editarEmpreendimento(e.id, Object.fromEntries(CAMPOS.map((c) => [c.chave, c.chave === 'nome' ? f.nome.trim() : f[c.chave]?.trim() || null])) as EdicaoEmpreendimento),
    onSuccess: (d) => {
      qc.setQueryData(['empreendimento', e.id], d);
      qc.invalidateQueries({ queryKey: ['empreendimentos'] });
      qc.invalidateQueries({ queryKey: ['empreendimento', e.id, 'previa'] });
      toast.success('Informações salvas');
    },
    onError: (x) => toast.error(mensagemErro(x)),
  });
  return (
    <SecaoCard titulo="Informações do empreendimento">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(ev) => {
          ev.preventDefault();
          salvar.mutate();
        }}
      >
        {CAMPOS.map((c) => (
          <div key={c.chave} className={c.longo ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}>
            <Label htmlFor={`e-${c.chave}`}>{c.rotulo}</Label>
            {c.longo ? (
              <Textarea id={`e-${c.chave}`} rows={3} value={f[c.chave] ?? ''} onChange={(ev) => setF({ ...f, [c.chave]: ev.target.value })} />
            ) : (
              <Input id={`e-${c.chave}`} value={f[c.chave] ?? ''} onChange={(ev) => setF({ ...f, [c.chave]: ev.target.value })} />
            )}
          </div>
        ))}
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" disabled={salvar.isPending || !f.nome?.trim()}>
            {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar alterações
          </Button>
        </div>
      </form>
    </SecaoCard>
  );
}

/** Uma imagem por empreendimento: cabeçalho da mensagem quando o template aprovado pela Meta tiver imagem. */
function Imagem({ e }: { e: Detalhe }) {
  const qc = useQueryClient();
  const campo = useRef<HTMLInputElement>(null);
  const chave = ['empreendimento', e.id, 'imagem'];
  const q = useQuery({ queryKey: chave, queryFn: () => api.urlImagem(e.id), enabled: e.temImagem, staleTime: Infinity, gcTime: 0 });
  const url = q.data;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const mudar = useMutation({
    mutationFn: (f: File | null) => (f ? api.salvarImagem(e.id, f) : api.removerImagem(e.id)),
    onSuccess: (d, f) => {
      qc.setQueryData(['empreendimento', e.id], d);
      if (f) void qc.invalidateQueries({ queryKey: chave });
      else qc.removeQueries({ queryKey: chave });
      toast.success(f ? 'Imagem salva' : 'Imagem removida');
    },
    onError: (x) => toast.error(mensagemErro(x)),
  });
  return (
    <SecaoCard titulo="Imagem antiga (guardada no servidor)" descricao="Usada só enquanto não houver imagens no Cloudinary. Prefira cadastrar as imagens em Materiais para o WhatsApp.">
      {e.temImagem && url && <img src={url} alt={`Imagem de divulgação: ${e.nome}`} className="mb-3 max-h-64 w-full rounded-lg border object-contain" />}
      {q.error && <p className="mb-3 text-sm text-danger">{mensagemErro(q.error)}</p>}
      {!e.temImagem && <p className="mb-3 rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">Nenhuma imagem cadastrada. A mensagem segue só com texto.</p>}
      <input
        ref={campo}
        type="file"
        accept="image/jpeg,image/png"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(ev) => {
          const f = ev.target.files?.[0];
          ev.target.value = '';
          if (!f) return;
          if (f.size > 5 * 1024 * 1024) toast.error('A imagem deve ter até 5 MB.');
          else mudar.mutate(f);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={mudar.isPending} onClick={() => campo.current?.click()}>
          {mudar.isPending ? <Loader2 className="animate-spin" /> : <ImageUp />} {e.temImagem ? 'Trocar imagem' : 'Escolher imagem'}
        </Button>
        {e.temImagem && (
          <Button type="button" variant="ghost" size="sm" disabled={mudar.isPending} onClick={() => mudar.mutate(null)}>
            <Trash2 /> Remover
          </Button>
        )}
      </div>
    </SecaoCard>
  );
}

/** Materiais que acompanham a mensagem: link do site, descrição e imagens (Cloudinary). */
function Materiais({ e }: { e: Detalhe }) {
  const qc = useQueryClient();
  const campo = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ linkSite: '', descricaoWhatsapp: '' });
  const [urlNova, setUrlNova] = useState('');
  useEffect(() => setF({ linkSite: e.linkSite ?? '', descricaoWhatsapp: e.descricaoWhatsapp ?? '' }), [e]);
  const atualizarDetalhe = (imagens: ImagemEmpreendimento[]) => {
    qc.setQueryData<Detalhe>(['empreendimento', e.id], (d) => (d ? { ...d, imagens } : d));
    qc.invalidateQueries({ queryKey: ['empreendimento', e.id, 'previa'] });
  };
  const aoErrar = (x: unknown) => toast.error(mensagemErro(x));
  const salvar = useMutation({
    mutationFn: () => api.editarEmpreendimento(e.id, { linkSite: f.linkSite.trim() || null, descricaoWhatsapp: f.descricaoWhatsapp.trim() || null }),
    onSuccess: (d) => {
      qc.setQueryData(['empreendimento', e.id], d);
      qc.invalidateQueries({ queryKey: ['empreendimento', e.id, 'previa'] });
      toast.success('Materiais salvos');
    },
    onError: aoErrar,
  });
  const enviar = useMutation({
    mutationFn: (arq: File) => api.enviarImagemEmpreendimento(e.id, arq),
    onSuccess: (l) => {
      atualizarDetalhe(l);
      toast.success('Imagem enviada');
    },
    onError: aoErrar,
  });
  const porUrl = useMutation({
    mutationFn: () => api.registrarImagemUrl(e.id, urlNova.trim()),
    onSuccess: (l) => {
      atualizarDetalhe(l);
      setUrlNova('');
      toast.success('Imagem adicionada');
    },
    onError: aoErrar,
  });
  const mudar = useMutation({
    mutationFn: (a: { id: string; dados?: { enviarWhatsapp?: boolean; principal?: true }; ordem?: string[]; remover?: boolean }) =>
      a.ordem ? api.reordenarImagens(e.id, a.ordem) : a.remover ? api.removerImagemEmpreendimento(e.id, a.id) : api.atualizarImagemEmpreendimento(e.id, a.id, a.dados ?? {}),
    onSuccess: atualizarDetalhe,
    onError: aoErrar,
  });
  const imgs = e.imagens;
  const mover = (i: number, d: -1 | 1) => {
    const ids = imgs.map((x) => x.id);
    [ids[i], ids[i + d]] = [ids[i + d]!, ids[i]!];
    mudar.mutate({ id: imgs[i]!.id, ordem: ids });
  };
  const ocupado = enviar.isPending || porUrl.isPending || mudar.isPending;
  const linkInvalido = !!f.linkSite.trim() && !/^https:\/\//i.test(f.linkSite.trim());

  return (
    <SecaoCard titulo="Materiais para o WhatsApp" descricao="Só materiais deste empreendimento vão na mensagem. Sem link, o cliente recebe só a primeira mensagem. Sem imagens, vai a mensagem de reserva.">
      <form
        className="grid gap-4"
        onSubmit={(ev) => {
          ev.preventDefault();
          salvar.mutate();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="e-linkSite">Link do empreendimento no site ({'{link_empreendimento}'})</Label>
          <Input id="e-linkSite" value={f.linkSite} onChange={(ev) => setF({ ...f, linkSite: ev.target.value })} placeholder="https://mdioneimoveis.com.br/#empreendimento/…" aria-invalid={linkInvalido} />
          {linkInvalido && <p className="text-xs text-danger">O link deve começar com https://</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="e-descricaoWhatsapp">Descrição para o WhatsApp ({'{descricao_whatsapp}'}; tem prioridade em {'{informacoes}'})</Label>
          <Textarea id="e-descricaoWhatsapp" rows={3} maxLength={700} value={f.descricaoWhatsapp} onChange={(ev) => setF({ ...f, descricaoWhatsapp: ev.target.value })} />
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="outline" disabled={salvar.isPending || linkInvalido}>
            {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar link e descrição
          </Button>
        </div>
      </form>

      <div className="mt-5 border-t pt-4">
        <p className="mb-1 text-sm font-medium">Imagens ({imgs.length})</p>
        <p className="mb-3 text-xs text-muted-foreground">A principal vai no topo da mensagem (cabeçalho do modelo aprovado pela Meta). JPG ou PNG de até 5 MB, guardadas no Cloudinary.</p>
        {!imgs.length ? (
          <p className="mb-3 rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">Nenhuma imagem cadastrada.</p>
        ) : (
          <ul className="mb-3 space-y-2">
            {imgs.map((img, i) => (
              <li key={img.id} className="flex items-center gap-3 rounded-lg border p-2">
                <img src={img.url} alt={`Imagem ${i + 1} de ${e.nome}`} loading="lazy" className="size-16 shrink-0 rounded-md border object-cover" />
                <div className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    {img.principal && <Pill tom="sucesso">Principal</Pill>}
                    {!img.enviarWhatsapp && <Pill tom="neutro">Não enviar</Pill>}
                    {img.largura && img.altura ? (
                      <span className="text-xs text-muted-foreground">
                        {img.largura}×{img.altura}
                        {img.bytes ? ` · ${(img.bytes / 1024).toFixed(0)} KB` : ''}
                      </span>
                    ) : null}
                  </span>
                  <label className="flex items-center gap-2 text-xs">
                    <Switch checked={img.enviarWhatsapp} disabled={ocupado} onCheckedChange={(v) => mudar.mutate({ id: img.id, dados: { enviarWhatsapp: v } })} /> Enviar no WhatsApp
                  </label>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {!img.principal && (
                    <Button type="button" size="icon" variant="ghost" title="Definir como principal" aria-label="Definir como principal" disabled={ocupado} onClick={() => mudar.mutate({ id: img.id, dados: { principal: true } })}>
                      <Star />
                    </Button>
                  )}
                  <Button type="button" size="icon" variant="ghost" title="Subir" aria-label="Subir" disabled={ocupado || i === 0} onClick={() => mover(i, -1)}>
                    <ArrowUp />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" title="Descer" aria-label="Descer" disabled={ocupado || i === imgs.length - 1} onClick={() => mover(i, 1)}>
                    <ArrowDown />
                  </Button>
                  <Button type="button" size="icon" variant="ghost" title="Remover" aria-label="Remover" disabled={ocupado} onClick={() => mudar.mutate({ id: img.id, remover: true })}>
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={campo}
          type="file"
          accept="image/jpeg,image/png"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(ev) => {
            const arq = ev.target.files?.[0];
            ev.target.value = '';
            if (!arq) return;
            if (arq.size > 5 * 1024 * 1024) toast.error('A imagem deve ter até 5 MB.');
            else enviar.mutate(arq);
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={ocupado || !e.cloudinaryConfigurado} onClick={() => campo.current?.click()}>
            {enviar.isPending ? <Loader2 className="animate-spin" /> : <ImageUp />} Enviar imagem
          </Button>
          <form
            className="flex min-w-60 flex-1 gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (urlNova.trim()) porUrl.mutate();
            }}
          >
            <Input value={urlNova} onChange={(ev) => setUrlNova(ev.target.value)} placeholder="ou cole o endereço da imagem no Cloudinary" aria-label="Endereço da imagem no Cloudinary" className="h-8" />
            <Button type="submit" size="sm" variant="outline" disabled={ocupado || !urlNova.trim()}>
              <Plus /> Adicionar
            </Button>
          </form>
        </div>
        {!e.cloudinaryConfigurado && <p className="mt-2 text-xs text-muted-foreground">O envio de arquivos fica disponível quando o Cloudinary for configurado no servidor. Até lá, dá para adicionar imagens que já estão no Cloudinary pelo endereço.</p>}
      </div>
    </SecaoCard>
  );
}

function Previa({ id }: { id: string }) {
  const { corretorSelecionado } = useAuth();
  const q = useQuery({ queryKey: ['empreendimento', id, 'previa', corretorSelecionado], queryFn: () => api.previaEmpreendimento(id, corretorSelecionado ?? undefined) });
  return (
    <SecaoCard titulo="Mensagem personalizada" descricao="Prévia com o modelo padrão do corretor selecionado e um cliente fictício." acoes={q.data && <BotaoCopiar texto={[q.data.texto, q.data.segunda].filter(Boolean).join('\n\n')} />}>
      {q.error ? (
        <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
      ) : !q.data ? (
        <LinhasCarregando linhas={4} />
      ) : (
        <>
          <ConversaWhatsapp texto={q.data.texto} imagens={q.data.imagens} segunda={q.data.segunda ? { texto: q.data.segunda } : null} nomeContato="Cliente (exemplo)" />
          {q.data.pendencias?.length ? (
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-warning-soft p-2.5 text-xs">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
              Materiais pendentes: {q.data.pendencias.join(', ')}. A prévia acima é o que o cliente recebe até eles serem cadastrados.
            </p>
          ) : null}
          {q.data.faltando.length > 0 && (
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-warning-soft p-2.5 text-xs">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
              Sem informação aprovada para: {q.data.faltando.map((v) => `{${v}}`).join(', ')}. Esses trechos ficam fora da mensagem.
            </p>
          )}
        </>
      )}
    </SecaoCard>
  );
}

export function EmpreendimentoDetalhe() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const [confirmar, setConfirmar] = useState(false);
  const q = useQuery({ queryKey: ['empreendimento', id], queryFn: () => api.empreendimento(id), enabled: !!id });
  const aprovar = useMutation({
    mutationFn: () => api.aprovarEmpreendimento(id),
    onSuccess: (d) => {
      qc.setQueryData(['empreendimento', id], d);
      qc.invalidateQueries({ queryKey: ['empreendimentos'] });
      qc.invalidateQueries({ queryKey: ['empreendimento', id, 'previa'] });
      toast.success('Empreendimento aprovado. As informações já podem ser usadas nas mensagens.');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const reprocessar = useMutation({
    mutationFn: () => api.reprocessarEmpreendimento(id),
    onSuccess: (p) => {
      qc.setQueryData(['books-progresso'], p);
      toast.info('Reprocessamento iniciado. Acompanhe o progresso em Empreendimentos.');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const abrirBook = useMutation({
    mutationFn: async () => {
      const url = await api.urlBook(id);
      if (!url) throw new Error('O arquivo do book não está disponível.');
      window.open(url, '_blank', 'noopener');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });

  if (q.error) return <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />;
  const e = q.data;
  if (!e) return <LinhasCarregando />;

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-2 text-muted-foreground">
        <Link to="/admin/empreendimentos">
          <ArrowLeft /> Empreendimentos
        </Link>
      </Button>
      <PageHeader
        titulo={
          <span className="flex flex-wrap items-center gap-2">
            {e.nome} <SeloEmpreendimento status={e.status} />
          </span>
        }
        descricao={e.revisadoEm ? `Revisado por ${e.revisadoPor ?? '—'} em ${formatarDataHora(e.revisadoEm)}` : 'Ainda não revisado'}
        acoes={
          <>
            {e.temBook && (
              <Button variant="outline" onClick={() => abrirBook.mutate()} disabled={abrirBook.isPending}>
                {abrirBook.isPending ? <Loader2 className="animate-spin" /> : <ExternalLink />} Ver book
              </Button>
            )}
            {e.temBook && (
              <Button variant="outline" onClick={() => reprocessar.mutate()} disabled={reprocessar.isPending || e.status === 'PROCESSANDO'}>
                {reprocessar.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Reprocessar
              </Button>
            )}
            {e.status !== 'APROVADO' && (
              <Button onClick={() => setConfirmar(true)} disabled={aprovar.isPending || e.status === 'PROCESSANDO'}>
                {aprovar.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Aprovar
              </Button>
            )}
          </>
        }
      />
      {e.status !== 'APROVADO' && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p>
            Enquanto não for aprovado, nenhuma informação deste empreendimento entra nas mensagens automáticas.
            {e.pendencias > 0 && ` ${e.pendencias} informação(ões) marcada(s) para conferir.`}
          </p>
        </div>
      )}
      <Tabs defaultValue="dados">
        <TabsList className="mb-4">
          <TabsTrigger value="dados">Dados</TabsTrigger>
          <TabsTrigger value="tipologias">Tipologias ({e.tipologiasLista.length})</TabsTrigger>
          <TabsTrigger value="itens">Informações ({e.itensLista.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="dados">
          <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
            <div className="space-y-4">
              <Edicao e={e} />
              <Materiais e={e} />
              {e.temImagem && <Imagem e={e} />}
              {e.book && (
                <SecaoCard titulo="Book">
                  <dl className="grid gap-3 text-sm sm:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="text-muted-foreground">Arquivo</dt>
                      <dd className="truncate font-medium">{e.book.arquivo}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Páginas</dt>
                      <dd className="font-medium">{e.book.paginas ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Tamanho</dt>
                      <dd className="font-medium">{e.book.tamanhoBytes ? `${(e.book.tamanhoBytes / 1024 / 1024).toFixed(1)} MB` : '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Processado em</dt>
                      <dd className="font-medium">{formatarDataHora(e.book.processadoEm)}</dd>
                    </div>
                  </dl>
                </SecaoCard>
              )}
            </div>
            <Previa id={e.id} />
          </div>
        </TabsContent>
        <TabsContent value="tipologias">
          <SecaoCard>
            {!e.tipologiasLista.length ? (
              <Vazio titulo="Nenhuma tipologia extraída" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Tipologia</TableHead>
                    <TableHead className="text-right">Área (m²)</TableHead>
                    <TableHead className="text-right">Quartos</TableHead>
                    <TableHead className="text-right">Suítes</TableHead>
                    <TableHead className="text-right">Vagas</TableHead>
                    <TableHead>Situação</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {e.tipologiasLista.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium">{t.rotulo}</TableCell>
                      <TableCell className="text-right tabular">{t.areaPrivativaM2 != null ? numero(t.areaPrivativaM2) : '—'}</TableCell>
                      <TableCell className="text-right tabular">{t.quartos ?? '—'}</TableCell>
                      <TableCell className="text-right tabular">{t.suites ?? '—'}</TableCell>
                      <TableCell className="text-right tabular">{t.vagas ?? '—'}</TableCell>
                      <TableCell>
                        <span className="flex gap-1">
                          <Pill tom={tomStatusItem(t.status)}>{rotuloStatusItem(t.status)}</Pill>
                          {t.conferir && <Pill tom="aviso">Conferir</Pill>}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SecaoCard>
        </TabsContent>
        <TabsContent value="itens">
          <SecaoCard>
            {!e.itensLista.length ? (
              <Vazio titulo="Nenhuma informação extraída" />
            ) : (
              <ul className="divide-y">
                {e.itensLista.map((i) => (
                  <li key={i.id} className="flex items-start justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{i.categoria}</p>
                      <p className="text-sm">{i.valor}</p>
                    </div>
                    <span className="flex shrink-0 gap-1">
                      {i.conferir && <Pill tom="aviso">Conferir</Pill>}
                      <Pill tom={tomStatusItem(i.status)}>{rotuloStatusItem(i.status)}</Pill>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SecaoCard>
        </TabsContent>
      </Tabs>

      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Aprovar {e.nome}?</AlertDialogTitle>
            <AlertDialogDescription>
              As informações e tipologias pendentes passam a ser usadas nas mensagens automáticas enviadas aos clientes. Confira os dados antes de aprovar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => aprovar.mutate()}>Aprovar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
