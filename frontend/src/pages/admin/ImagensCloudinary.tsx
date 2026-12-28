import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Images, Loader2, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Tom } from '@/lib/rotulos';
import type { ImagemCloudinary, SincronizacaoImagens, SituacaoImagem } from '@/types';

const SITUACAO: Record<SituacaoImagem, { rotulo: string; tom: Tom }> = {
  PENDENTE: { rotulo: 'Precisa de decisão', tom: 'aviso' },
  NOVA: { rotulo: 'Pronta para associar', tom: 'info' },
  ASSOCIADA: { rotulo: 'Associada', tom: 'sucesso' },
  AUSENTE: { rotulo: 'Fora da pasta', tom: 'perigo' },
  FORA_DO_PADRAO: { rotulo: 'Fora do padrão', tom: 'neutro' },
};
const ORDEM: SituacaoImagem[] = ['PENDENTE', 'NOVA', 'ASSOCIADA', 'AUSENTE', 'FORA_DO_PADRAO'];
const miniatura = (url: string) => url.replace('/image/upload/', '/image/upload/c_fill,w_160,h_120,q_auto/');

export function ImagensCloudinary() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['imagens-cloudinary'], queryFn: () => api.imagensCloudinary(), staleTime: 60_000 });
  const opcoes = useQuery({ queryKey: ['opcoes-empreendimentos'], queryFn: () => api.opcoesEmpreendimentos() });
  const guardar = (r: SincronizacaoImagens) => {
    qc.setQueryData(['imagens-cloudinary'], r);
    void qc.invalidateQueries({ queryKey: ['empreendimento'] });
  };
  const sincronizar = useMutation({
    mutationFn: () => api.sincronizarImagens(),
    onSuccess: (r) => {
      guardar(r);
      toast.success(r.resumo.NOVA ? `${r.resumo.NOVA} imagem(ns) associada(s)` : 'Tudo já estava sincronizado', { description: r.resumo.PENDENTE ? `${r.resumo.PENDENTE} precisa(m) de decisão.` : undefined });
      void q.refetch(); // as recém-associadas passam a aparecer como associadas
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const associar = useMutation({
    mutationFn: (a: { publicId: string; empreendimentoId: string }) => api.associarImagem(a.publicId, a.empreendimentoId),
    onSuccess: (r) => {
      guardar(r);
      toast.success('Associação salva');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const r = q.data;
  const itens = [...(r?.itens ?? [])].sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao));

  return (
    <div>
      <PageHeader
        titulo="Imagens dos empreendimentos"
        descricao={<>Arquivos da pasta <span className="font-mono text-xs">{r?.pasta ?? 'empreendimentos'}</span> do Cloudinary. A 01 é a principal e a 02, a complementar.</>}
        acoes={
          <>
            <Button asChild variant="outline" size="lg" className="h-11">
              <Link to="/admin/empreendimentos">
                <ArrowLeft /> Empreendimentos
              </Link>
            </Button>
            <Button size="lg" className="h-11" onClick={() => sincronizar.mutate()} disabled={sincronizar.isPending || q.isLoading}>
              {sincronizar.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sincronizar imagens
            </Button>
          </>
        }
      />
      <SecaoCard
        titulo={r ? `${r.itens.length} ${r.itens.length === 1 ? 'arquivo' : 'arquivos'}` : undefined}
        descricao="Quando o nome deixa dúvida, a imagem fica sem associação até alguém escolher aqui. A sua escolha não é desfeita pelas próximas sincronizações."
        acoes={
          r && (
            <span className="flex flex-wrap gap-1.5">
              {ORDEM.filter((k) => r.resumo[k]).map((k) => (
                <Pill key={k} tom={SITUACAO[k].tom}>
                  {SITUACAO[k].rotulo}: {r.resumo[k]}
                </Pill>
              ))}
            </span>
          )
        }
      >
        {q.error ? (
          <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
        ) : !r ? (
          <LinhasCarregando />
        ) : !itens.length ? (
          <Vazio titulo="A pasta está vazia" descricao={`Envie as imagens para a pasta "${r.pasta}" com nomes como rive01.jpg e rive02.jpg.`} icone={Images} />
        ) : (
          <ul className="divide-y">
            {itens.map((i) => (
              <Linha key={i.publicId} i={i} opcoes={opcoes.data ?? []} salvando={associar.isPending} salvandoEsta={associar.isPending && associar.variables?.publicId === i.publicId} aoAssociar={(empreendimentoId) => associar.mutate({ publicId: i.publicId, empreendimentoId })} />
            ))}
          </ul>
        )}
      </SecaoCard>
    </div>
  );
}

function Linha({ i, opcoes, salvando, salvandoEsta, aoAssociar }: { i: ImagemCloudinary; opcoes: { id: string; nome: string }[]; salvando: boolean; salvandoEsta: boolean; aoAssociar: (id: string) => void }) {
  const sugeridos = i.candidatos.map((c) => c.id);
  const lista = [...i.candidatos, ...opcoes.filter((o) => !sugeridos.includes(o.id))];
  if (i.empreendimento && !lista.some((o) => o.id === i.empreendimento!.id)) lista.unshift(i.empreendimento);
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      {i.situacao === 'AUSENTE' ? (
        <span className="grid h-15 w-20 shrink-0 place-items-center rounded-md border bg-muted text-muted-foreground">
          <Images className="size-5" aria-hidden />
        </span>
      ) : (
        <a href={i.url} target="_blank" rel="noopener noreferrer" className="shrink-0" aria-label={`Abrir ${i.arquivo}`}>
          <img src={miniatura(i.url)} alt="" loading="lazy" className="h-15 w-20 rounded-md border bg-muted object-cover" />
        </a>
      )}
      <div className="min-w-48 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="break-all font-medium">{i.arquivo}</span>
          <Pill tom={SITUACAO[i.situacao].tom}>{SITUACAO[i.situacao].rotulo}</Pill>
          {i.numero !== null && i.numero <= 2 && <span className="text-xs text-muted-foreground">{i.numero === 1 ? 'Principal' : 'Complementar'}</span>}
        </p>
        {i.motivo && <p className="mt-0.5 text-sm text-muted-foreground">{i.motivo}</p>}
        {i.empreendimento && (
          <Link to={`/admin/empreendimentos/${i.empreendimento.id}`} className="text-sm text-primary hover:underline">
            Ver {i.empreendimento.nome}
          </Link>
        )}
      </div>
      {i.situacao !== 'AUSENTE' && (
        <div className="flex w-full items-center gap-2 sm:w-72">
          <Select value={i.empreendimento?.id ?? ''} onValueChange={(v) => v && v !== i.empreendimento?.id && aoAssociar(v)} disabled={salvando}>
            <SelectTrigger className="w-full" aria-label={`Empreendimento de ${i.arquivo}`}>
              <SelectValue placeholder="Escolher empreendimento" />
            </SelectTrigger>
            <SelectContent>
              {lista.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.nome}
                  {sugeridos.includes(o.id) ? ' (sugestão)' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {salvandoEsta && <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-label="Salvando" />}
        </div>
      )}
    </li>
  );
}
