import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, CalendarClock, CheckCheck, Clock3, Hash, ImageOff, Mail, MapPin, MessageSquareText, Phone, PhoneCall, Save, StickyNote, Tag, TimerReset, XCircle } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { BotaoCopiar, BotaoWhatsapp } from '@/components/common/Acoes';
import { ConversaWhatsapp, HistoricoWhatsapp } from '@/components/common/BolhaWhatsapp';
import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { motivoDescarte, SeloMensagem } from '@/components/common/Selos';
import { AvisoEnvioDaFicha, BotaoEnviarDaFicha } from '@/components/whatsapp/EnviarPelaFicha';
import { useWhatsapp } from '@/components/whatsapp/IndicadorWhatsapp';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { ETAPA, ETAPAS } from '@/lib/rotulos';
import { formatarDataHora, formatarDuracao, formatarTelefone, fuso, tempoRelativo } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Etapa, Interacao, LeadDetalhe, MensagemLead } from '@/types';

function Campo({ icone: I, rotulo, children }: { icone: typeof Phone; rotulo: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <I className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{rotulo}</p>
        <div className="break-words text-sm text-foreground">{children}</div>
      </div>
    </div>
  );
}

/** datetime-local (fuso do corretor) ↔ ISO UTC */
function paraInputLocal(iso: string | null): string {
  if (!iso) return '';
  const p = new Intl.DateTimeFormat('sv-SE', { timeZone: fuso(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  return p.replace(' ', 'T');
}
function deInputLocal(v: string): string | null {
  if (!v) return null;
  // America/Bahia: UTC−3 fixo (sem horário de verão)
  return new Date(`${v}:00-03:00`).toISOString();
}

const ICONE_INTERACAO: Record<Interacao['tipo'], typeof Bot> = { SISTEMA: Bot, ETAPA: Tag, NOTA: StickyNote, RETORNO: CalendarClock, CONTATO: PhoneCall, MENSAGEM: MessageSquareText };

/** A primeira mensagem já foi e a segunda ainda não: em andamento, ou o que houve e o texto para mandar à mão. */
function SegundaPorEnviar({ s }: { s: NonNullable<MensagemLead['segunda']> }) {
  if (s.status !== 'FALHOU' && s.status !== 'CANCELADA') return <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">A segunda mensagem, com o link, está na fila e sai em seguida.</p>;
  return (
    <div className="mt-2 space-y-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
      <p>
        <strong className="font-semibold">Segunda mensagem:</strong> {s.erro ?? 'não foi enviada.'}
      </p>
      <BotaoCopiar texto={s.texto} rotulo="Copiar segunda mensagem" />
    </div>
  );
}

export function PainelLead({ leadId, aoFechar }: { leadId: string | null; aoFechar: () => void }) {
  return (
    <Sheet open={!!leadId} onOpenChange={(a) => !a && aoFechar()}>
      <SheetContent className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl scroll-thin">{leadId && <Conteudo leadId={leadId} />}</SheetContent>
    </Sheet>
  );
}

function Conteudo({ leadId }: { leadId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['lead', leadId], queryFn: () => api.lead(leadId) });
  const [obs, setObs] = useState('');
  const [retorno, setRetorno] = useState('');
  const [nota, setNota] = useState('');
  const l = q.data;
  const porEnviar = l?.mensagem?.status === 'PREPARADA' || l?.mensagem?.status === 'FALHOU';
  const w = useWhatsapp(l?.corretorId, !!l && porEnviar && !l.descarte);
  /** O WhatsApp da corretora está ligado ao sistema: o botão envia sozinho. */
  const direto = porEnviar && !l?.descarte && w.data?.provedor === 'baileys' ? w.data : null;
  useEffect(() => {
    if (l) {
      setObs(l.observacoes ?? '');
      setRetorno(paraInputLocal(l.proximoRetornoEm));
    }
  }, [l?.id, l?.observacoes, l?.proximoRetornoEm]); // eslint-disable-line react-hooks/exhaustive-deps

  const aoSalvar = (d: LeadDetalhe) => {
    qc.setQueryData(['lead', leadId], d);
    void qc.invalidateQueries({ queryKey: ['leads'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['atendimentos'] });
  };
  const atualizar = useMutation({
    mutationFn: (d: Parameters<typeof api.atualizarLead>[1]) => api.atualizarLead(leadId, d),
    onSuccess: (d) => {
      aoSalvar(d);
      toast.success('Alterações salvas');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const interagir = useMutation({
    mutationFn: (d: Parameters<typeof api.registrarInteracao>[1]) => api.registrarInteracao(leadId, d),
    onSuccess: (d) => {
      aoSalvar(d);
      setNota('');
      toast.success('Registro adicionado ao histórico');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });

  const confirmarEnvio = useMutation({
    mutationFn: () => api.confirmarEnvioMensagem(leadId),
    onSuccess: (d) => {
      aoSalvar(d);
      toast.success('Envio registrado');
    },
    onError: (e) => {
      toast.error(mensagemErro(e));
      void q.refetch();
    },
  });

  if (q.isLoading)
    return (
      <div className="p-6">
        <LinhasCarregando linhas={8} />
      </div>
    );
  if (q.error || !l) return <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />;

  const textoEnvio = l.mensagem ? (l.mensagem.textoEnvio ?? l.mensagem.texto) : null;

  return (
    <>
      <SheetHeader className="border-b bg-gradient-to-b from-accent/70 to-transparent p-6">
        <SheetTitle className="text-xl">{l.nome ?? 'Cliente sem nome'}</SheetTitle>
        <SheetDescription>
          {l.empreendimentoNome ?? 'Empreendimento não identificado'} · recebido {tempoRelativo(l.recebidoEm)}
        </SheetDescription>
        {l.descarte && (
          <div role="note" className="mt-3 flex items-start gap-3 rounded-lg border border-danger/25 bg-danger-soft p-3 text-sm">
            <XCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
            <div className="space-y-0.5">
              <p className="font-semibold text-danger">Status: descartado no Portal GO</p>
              <p>
                Motivo: <strong className="font-semibold">{motivoDescarte(l.descarte)}</strong>
              </p>
              <p className="text-xs text-muted-foreground">{l.descarte.em ? `Descartado em ${formatarDataHora(l.descarte.em)}. ` : ''}Este lead não recebe mensagem automática.</p>
            </div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {direto ? (
            <BotaoEnviarDaFicha l={l} s={direto} />
          ) : (
            <BotaoWhatsapp telefone={l.telefone} texto={porEnviar && !l.descarte ? textoEnvio : null} rotulo={porEnviar && !l.descarte ? 'Abrir no aplicativo' : 'Abrir conversa'} tamanho="sm" />
          )}
          {textoEnvio && <BotaoCopiar texto={textoEnvio} />}
          {porEnviar && (
            <Button size="sm" variant="outline" onClick={() => confirmarEnvio.mutate()} disabled={confirmarEnvio.isPending}>
              <CheckCheck /> Já enviei pelo celular
            </Button>
          )}
        </div>
        {direto && <AvisoEnvioDaFicha l={l} s={direto} />}
        <div className="mt-4 space-y-1.5">
          <Label>Etapa do atendimento</Label>
          <Select value={l.etapa} onValueChange={(v) => atualizar.mutate({ etapa: v as Etapa })} disabled={atualizar.isPending}>
            <SelectTrigger className="w-full bg-card sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ETAPAS.map((e) => (
                <SelectItem key={e} value={e}>
                  {ETAPA[e].rotulo}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </SheetHeader>

      <div className="space-y-6 p-6">
        <section>
          <h3 className="mb-1 text-sm font-semibold">Informações do cliente</h3>
          <div className="grid gap-x-6 sm:grid-cols-2">
            <Campo icone={Phone} rotulo="Telefone">
              <span className="tabular">{formatarTelefone(l.telefone)}</span>
            </Campo>
            <Campo icone={Mail} rotulo="E-mail">
              {l.email ?? '—'}
            </Campo>
            <Campo icone={MapPin} rotulo="Empreendimento">
              {l.empreendimentoNome ?? '—'}
            </Campo>
            <Campo icone={Tag} rotulo="Origem">
              {l.origem ?? '—'}
              {l.campanha ? <span className="text-muted-foreground"> · {l.campanha}</span> : null}
            </Campo>
            <Campo icone={Hash} rotulo="Identificador do lead">
              <span className="tabular">{l.mdvop ?? (l.cadastroManual ? 'Cadastro manual' : '—')}</span>
            </Campo>
            <Campo icone={Clock3} rotulo="Recebido em">
              {formatarDataHora(l.recebidoEm)}
            </Campo>
            <Campo icone={CalendarClock} rotulo="Aceito em">
              {formatarDataHora(l.aceitoEm)}
            </Campo>
            <Campo icone={TimerReset} rotulo="Tempo de reação do robô">
              {formatarDuracao(l.tempoReacaoSeg)}
            </Campo>
          </div>
        </section>

        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Mensagem personalizada</h3>
            <SeloMensagem status={l.statusMensagem} />
          </div>
          {l.mensagem ? (
            <>
              {!l.mensagem.enviadaEm && <ConversaWhatsapp texto={l.mensagem.texto} imagens={l.mensagem.imagens} em={l.mensagem.preparadaEm} status={l.mensagem.status} segunda={l.mensagem.segunda && { texto: l.mensagem.segunda.texto, em: l.mensagem.preparadaEm, status: l.mensagem.segunda.status }} />}
              {l.mensagem.enviadaEm && !l.conversa.length && <ConversaWhatsapp texto={l.mensagem.texto} em={l.mensagem.enviadaEm} status={l.mensagem.status} />}
              {!l.mensagem.enviadaEm && l.mensagem.avisoImagens && (
                <p className="mt-2 flex items-start gap-2 rounded-lg bg-warning-soft p-2.5 text-xs">
                  <ImageOff className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
                  {l.mensagem.avisoImagens}
                </p>
              )}
              {porEnviar && !direto && !!l.mensagem.imagens?.length && <p className="mt-2 text-xs text-muted-foreground">O botão “Abrir no aplicativo” leva só o texto: toque em cada imagem para abrir e anexe na conversa.</p>}
              <p className="mt-2 text-xs text-muted-foreground">
                {l.mensagem.modelo ? `Modelo: ${l.mensagem.modelo}. ` : ''}
                {l.mensagem.enviadaEm ? `Enviada em ${formatarDataHora(l.mensagem.enviadaEm)}.` : 'Ainda não foi enviada. Se enviar do seu celular, toque em “Já enviei pelo celular” para registrar.'}
                {l.mensagem.lidaEm ? ` Lida em ${formatarDataHora(l.mensagem.lidaEm)}.` : ''}
              </p>
              {l.mensagem.erro && <p className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{l.mensagem.erro}</p>}
              {l.mensagem.enviadaEm && l.mensagem.segunda && !l.mensagem.segunda.enviadaEm && <SegundaPorEnviar s={l.mensagem.segunda} />}
            </>
          ) : (
            <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">Nenhuma mensagem automática foi preparada para este cliente.</p>
          )}
          {l.conversa.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Conversa no WhatsApp</h3>
                <span className="text-xs text-muted-foreground">{l.respostas ? `${l.respostas} ${l.respostas === 1 ? 'resposta' : 'respostas'} do cliente` : 'Sem resposta do cliente ainda'}</span>
              </div>
              <HistoricoWhatsapp mensagens={l.conversa} />
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">Acompanhamento</h3>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="retorno">Próximo retorno</Label>
              <Input id="retorno" type="datetime-local" value={retorno} onChange={(e) => setRetorno(e.target.value)} />
            </div>
            <Button variant="outline" disabled={atualizar.isPending || retorno === paraInputLocal(l.proximoRetornoEm)} onClick={() => atualizar.mutate({ proximoRetornoEm: deInputLocal(retorno) })}>
              <CalendarClock /> {retorno ? 'Agendar retorno' : 'Remover retorno'}
            </Button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="obs">Observações</Label>
            <Textarea id="obs" rows={3} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Preferências, perfil do cliente, combinados…" />
            <div className="flex justify-end">
              <Button size="sm" variant="outline" disabled={atualizar.isPending || obs === (l.observacoes ?? '')} onClick={() => atualizar.mutate({ observacoes: obs.trim() || null })}>
                <Save /> Salvar observações
              </Button>
            </div>
          </div>
        </section>

        <section>
          <h3 className="mb-3 text-sm font-semibold">Histórico</h3>
          <form
            className="mb-4 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (nota.trim()) interagir.mutate({ tipo: 'NOTA', descricao: nota });
            }}
          >
            <Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Registrar um acompanhamento…" aria-label="Novo registro" />
            <div className="flex gap-2">
              <Button type="submit" size="sm" className="h-9" disabled={!nota.trim() || interagir.isPending}>
                Anotar
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-9" disabled={!nota.trim() || interagir.isPending} onClick={() => interagir.mutate({ tipo: 'CONTATO', descricao: nota })}>
                <PhoneCall /> Contato feito
              </Button>
            </div>
          </form>
          <ol className="relative space-y-4 border-l pl-5">
            {l.historico.map((h) => {
              const I = ICONE_INTERACAO[h.tipo];
              return (
                <li key={h.id} className="relative">
                  <span className={cn('absolute -left-[31px] grid size-6 place-items-center rounded-full border-2 border-card', h.tipo === 'SISTEMA' || h.tipo === 'MENSAGEM' ? 'bg-accent text-primary' : 'bg-primary text-white')}>
                    <I className="size-3" aria-hidden />
                  </span>
                  <p className="text-sm text-foreground">{h.descricao}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatarDataHora(h.ocorridoEm)}
                    {h.autor ? ` · ${h.autor}` : ''}
                  </p>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </>
  );
}
