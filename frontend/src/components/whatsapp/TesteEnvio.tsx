import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Loader2, Send, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { ConversaWhatsapp } from '@/components/common/BolhaWhatsapp';
import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatarDataHora, formatarTelefone } from '@/lib/format';
import type { Tom } from '@/lib/rotulos';
import type { PreviaTeste, SituacaoWhatsapp, StatusTesteWhatsapp } from '@/types';

const STATUS: Record<StatusTesteWhatsapp, { rotulo: string; tom: Tom }> = {
  ENVIANDO: { rotulo: 'Enviando', tom: 'info' },
  ENVIADA: { rotulo: 'Enviado', tom: 'info' },
  ENTREGUE: { rotulo: 'Entregue', tom: 'sucesso' },
  LIDA: { rotulo: 'Lido', tom: 'sucesso' },
  FALHOU: { rotulo: 'Falhou', tom: 'perigo' },
  INCERTO: { rotulo: 'Sem confirmação', tom: 'aviso' },
};

/** Só na administração. Envia a mensagem pronta ao cliente do último lead aceito. O número de teste do servidor é a outra opção, se for diferente do conectado. */
export function TesteEnvio({ s, corretorId, className }: { s: SituacaoWhatsapp; corretorId: string; className?: string }) {
  const [aberto, setAberto] = useState(false);
  const t = s.ultimoTeste?.proprioNumero ? null : s.ultimoTeste;
  return (
    <SecaoCard
      className={className}
      titulo="Teste de envio"
      descricao="Envia a mensagem pronta para o cliente do último lead aceito, pelo WhatsApp conectado. Você confere tudo antes."
      acoes={s.modo === 'TESTE' ? <Pill tom="aviso">Modo de teste ativo</Pill> : <Pill tom="sucesso">Modo produção ligado</Pill>}
    >
      <p className="text-sm text-muted-foreground">
        {s.modo === 'TESTE' ? 'No modo de teste nada sai sozinho para os clientes. Eles só recebem quando você envia, por aqui ou pela ficha.' : `Os novos leads aceitos recebem o primeiro contato automaticamente. Hoje: ${s.enviadasHoje} de ${s.limiteDiario}.`}
      </p>
      <Button className="mt-4 h-auto min-h-10 whitespace-normal py-2" onClick={() => setAberto(true)}>
        <FlaskConical /> Testar envio com último lead aceito
      </Button>
      {t && (
        <div className="mt-5 border-t pt-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">Último teste</p>
            <Pill tom={STATUS[t.status].tom} girando={t.status === 'ENVIANDO'}>{STATUS[t.status].rotulo}</Pill>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {[`${formatarDataHora(t.em)} para ${formatarTelefone(t.destinatario)}`, t.referencia && `referência ${t.referencia}`, t.proprioNumero && 'para a própria conta'].filter(Boolean).join(' · ')}
          </p>
          {(t.entregueEm || t.lidaEm) && <p className="mt-0.5 text-sm text-muted-foreground">{[t.entregueEm && `Entregue em ${formatarDataHora(t.entregueEm)}`, t.lidaEm && `Lido em ${formatarDataHora(t.lidaEm)}`].filter(Boolean).join(' · ')}</p>}
          {t.erro && <p className="mt-1 text-sm text-danger">{t.erro}</p>}
          {!t.erro && (t.segunda === 'FALHOU' || t.segunda === 'INCERTO') && <p className="mt-1 text-sm text-danger">{t.segunda === 'FALHOU' ? 'A segunda mensagem, com o link, não foi enviada.' : 'O WhatsApp não confirmou a segunda mensagem, com o link. Confira a conversa.'}</p>}
        </div>
      )}
      <DialogoTeste aberto={aberto} aoFechar={() => setAberto(false)} corretorId={corretorId} />
    </SecaoCard>
  );
}

function DialogoTeste({ aberto, aoFechar, corretorId }: { aberto: boolean; aoFechar: () => void; corretorId: string }) {
  const qc = useQueryClient();
  const navegar = useNavigate();
  const [aoTeste, setAoTeste] = useState(false);
  const q = useQuery({ queryKey: ['whatsapp-previa', corretorId], queryFn: () => api.previaTesteWhatsapp(corretorId), enabled: aberto, staleTime: 0 });
  const enviar = useMutation({
    mutationFn: (p: PreviaTeste) => api.enviarTesteWhatsapp(p.assinatura, corretorId),
    onSuccess: (r) => {
      if (r.ok) toast.success(r.mensagem, { duration: 10_000 });
      else toast.warning(r.mensagem, { duration: 15_000 });
      aoFechar();
    },
    onError: (e) => toast.error(mensagemErro(e), { duration: 10_000 }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['whatsapp-conexao', corretorId] });
      void qc.invalidateQueries({ queryKey: ['whatsapp-previa', corretorId] });
    },
  });
  const enviarAoCliente = useMutation({
    mutationFn: (leadId: string) => api.enviarMensagemLead(leadId),
    onSuccess: (r, leadId) => {
      toast.success(r.mensagem, { duration: 15_000, action: { label: 'Abrir a ficha', onClick: () => void navegar(`/ver-como/${corretorId}/clientes?lead=${leadId}`) } });
      aoFechar();
    },
    onError: (e) => toast.error(mensagemErro(e), { duration: 10_000 }),
    onSettled: () => ['lead', 'leads', 'dashboard', 'whatsapp-conexao', 'whatsapp-previa'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] })),
  });
  const p = q.data;
  const temNumeroDeTeste = !!p?.destinatario && !p.proprioNumero;
  const cliente = aoTeste && temNumeroDeTeste ? null : (p?.cliente ?? null);
  const paraCliente = !(aoTeste && temNumeroDeTeste);
  const enviando = enviar.isPending || enviarAoCliente.isPending;
  const impedimentos = !p ? [] : !paraCliente ? p.impedimentos : cliente ? (cliente.impedimento ? [cliente.impedimento] : []) : ['Ainda não há nenhum lead aceito.'];
  const { texto, segunda, imagens } = (paraCliente ? cliente : p) ?? {};
  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && !enviando && aoFechar()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Conferir antes de enviar</DialogTitle>
          <DialogDescription>{paraCliente ? 'É exatamente isto que o cliente vai receber, no celular dele.' : 'É exatamente isto que será enviado, somente ao número de teste.'}</DialogDescription>
        </DialogHeader>
        {q.error ? (
          <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
        ) : !p ? (
          <LinhasCarregando linhas={5} />
        ) : (
          <div className="space-y-4">
            {temNumeroDeTeste && (
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Quem recebe">
                <Button size="sm" variant={paraCliente ? 'default' : 'outline'} aria-pressed={paraCliente} onClick={() => setAoTeste(false)} disabled={enviando}>
                  Cliente
                </Button>
                <Button size="sm" variant={paraCliente ? 'outline' : 'default'} aria-pressed={!paraCliente} onClick={() => setAoTeste(true)} disabled={enviando}>
                  Número de teste
                </Button>
              </div>
            )}
            <dl className="grid gap-x-4 gap-y-3 rounded-lg bg-muted/50 p-3 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Destinatário</dt>
                <dd className="font-semibold">
                  {paraCliente ? [cliente?.nome ?? 'Cliente sem nome', cliente?.telefone && formatarTelefone(cliente.telefone)].filter(Boolean).join(' · ') : formatarTelefone(p.destinatario)}
                </dd>
              </div>
              {p.referencia && (
                <>
                  <div>
                    <dt className="text-xs text-muted-foreground">Empreendimento</dt>
                    <dd className="font-medium">{p.referencia.empreendimento ?? 'Não identificado'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">{paraCliente ? 'Último lead aceito' : 'Lead de referência'}</dt>
                    <dd className="font-medium">
                      {p.referencia.mdvop ?? 'Sem código'} <span className="font-normal text-muted-foreground">· {formatarDataHora(p.referencia.aceitoEm)}</span>
                    </dd>
                  </div>
                </>
              )}
            </dl>
            {[...impedimentos.map((m) => [m, true] as const), ...p.avisos.map((m) => [m, false] as const)].map(([m, impede]) => (
              <p key={m} role={impede ? 'alert' : undefined} className={`flex items-start gap-2 rounded-lg p-3 text-sm ${impede ? 'bg-danger-soft' : 'bg-warning-soft'}`}>
                <TriangleAlert className={`mt-0.5 size-4 shrink-0 ${impede ? 'text-danger' : 'text-warning'}`} aria-hidden /> {m}
              </p>
            ))}
            {texto && <ConversaWhatsapp texto={texto} imagens={imagens} segunda={segunda ? { texto: segunda } : null} nomeContato={paraCliente ? (cliente?.nome ?? 'Cliente') : 'Número de teste'} />}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar} disabled={enviando}>
            Cancelar
          </Button>
          <Button onClick={() => (cliente ? enviarAoCliente.mutate(cliente.leadId) : p && !paraCliente && enviar.mutate(p))} disabled={!p || !!impedimentos.length || enviando || q.isFetching}>
            {enviando ? <Loader2 className="animate-spin" /> : <Send />} {enviando ? 'Enviando…' : paraCliente ? 'Enviar para o cliente' : 'Enviar ao número de teste'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
