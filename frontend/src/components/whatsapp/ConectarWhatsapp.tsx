import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Hash, Loader2, QrCode, RefreshCw, TriangleAlert, Unplug, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { SecaoCard } from '@/components/common/PageHeader';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatarDataHora, formatarTelefone, telefoneE164 } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { SituacaoWhatsapp } from '@/types';
import { INDICADOR, PontoWhatsapp } from './IndicadorWhatsapp';

type Modo = 'qr' | 'codigo';
const FORMAS: { modo: Modo; titulo: string; descricao: string; icone: typeof QrCode }[] = [
  { modo: 'qr', titulo: 'QR Code', descricao: 'Para quem está no computador, com o celular na mão.', icone: QrCode },
  { modo: 'codigo', titulo: 'Código de 8 caracteres', descricao: 'Para quem está no próprio celular.', icone: Hash },
];

function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium">{children}</dd>
    </div>
  );
}

function Passos({ itens }: { itens: ReactNode[] }) {
  return (
    <ol className="space-y-2.5 text-sm">
      {itens.map((t, i) => (
        <li key={i} className="flex gap-3">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-primary">{i + 1}</span>
          <span className="pt-0.5">{t}</span>
        </li>
      ))}
    </ol>
  );
}

/** Conexão do WhatsApp da corretora como aparelho conectado: QR Code ou código. */
export function ConectarWhatsapp({ s, corretorId }: { s: SituacaoWhatsapp; corretorId?: string }) {
  const qc = useQueryClient();
  const [modo, setModo] = useState<Modo>(() => (window.matchMedia?.('(max-width: 640px)').matches ? 'codigo' : 'qr'));
  const [telefone, setTelefone] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const guardar = (x: SituacaoWhatsapp) => {
    qc.setQueryData(['whatsapp-conexao', corretorId], x);
    void qc.invalidateQueries({ queryKey: ['whatsapp-previa', corretorId] });
  };
  const aoErrar = (e: unknown) => {
    toast.error(mensagemErro(e));
    void qc.invalidateQueries({ queryKey: ['whatsapp-conexao', corretorId] });
  };
  const e164 = telefoneE164(telefone);
  const parear = useMutation({ mutationFn: () => api.parearWhatsapp(modo === 'qr' ? { modo } : { modo, telefone: e164! }, corretorId), onSuccess: guardar, onError: aoErrar });
  const cancelar = useMutation({ mutationFn: () => api.cancelarPareamentoWhatsapp(corretorId), onSuccess: guardar, onError: aoErrar });
  const reconectar = useMutation({ mutationFn: () => api.reconectarWhatsapp(corretorId), onSuccess: guardar, onError: aoErrar });
  const desconectar = useMutation({
    mutationFn: () => api.desconectarWhatsapp(corretorId),
    onSuccess: (x) => {
      guardar(x);
      setConfirmar(false);
      if (x.aviso) toast.warning(x.aviso, { duration: 15_000 });
      else toast.success('WhatsApp desconectado');
    },
    onError: aoErrar,
  });
  const p = s.pareamento;
  const ind = INDICADOR[s.conexao];

  return (
    <SecaoCard titulo="Conectar WhatsApp" descricao="O CRM entra como um aparelho conectado. Seu WhatsApp continua funcionando normalmente no celular.">
      <div role="status" className={cn('flex items-start gap-3 rounded-xl border p-4', ind.caixa)}>
        <PontoWhatsapp estado={s.conexao} className="mt-1.5" />
        <div className="min-w-0">
          <p className="font-semibold">{ind.rotulo}</p>
          <p className="text-sm text-muted-foreground">
            {ind.descricao}
            {s.motivo && s.conexao !== 'CONECTADO' && s.conexao !== 'NAO_CONFIGURADO' ? ` ${s.motivo}` : ''}
          </p>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <Dado rotulo="Número conectado">{s.vinculado && s.numero ? formatarTelefone(s.numero) : '—'}</Dado>
        <Dado rotulo="Conta">{(s.vinculado && s.nome) || '—'}</Dado>
        <Dado rotulo="Última conexão">{formatarDataHora(s.ultimaConexaoEm)}</Dado>
        <Dado rotulo={s.desconectadaEm ? 'Desconectado em' : 'Mensagens na fila'}>{s.desconectadaEm ? formatarDataHora(s.desconectadaEm) : s.pendentes}</Dado>
      </dl>
      {s.vinculado && s.conexao !== 'CONECTADO' && s.pendentes > 0 && <p className="mt-3 text-sm text-muted-foreground">{s.pendentes} mensagem(ns) aguardando na fila. Saem sozinhas quando a conexão voltar.</p>}

      {s.indisponivel && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /> {s.indisponivel}
        </p>
      )}

      {p ? (
        <div className="mt-5 border-t pt-5">
          <div className="grid items-start gap-6 md:grid-cols-[auto_1fr]">
            {p.finalizando ? (
              <div className="grid size-64 place-items-center justify-self-center rounded-xl border bg-white">
                <span className="flex flex-col items-center gap-3 text-sm text-muted-foreground">
                  <Loader2 className="size-7 animate-spin text-primary" /> Concluindo a conexão…
                </span>
              </div>
            ) : p.modo === 'qr' ? (
              <div className="justify-self-center rounded-xl border bg-white p-4">
                {p.qr ? <QRCodeSVG value={p.qr} size={232} level="L" title="QR Code para conectar o WhatsApp" /> : <div className="grid size-[232px] place-items-center"><Loader2 className="size-7 animate-spin text-primary" aria-label="Gerando o QR Code" /></div>}
              </div>
            ) : (
              <div className="justify-self-center rounded-xl border bg-white px-6 py-8 text-center">
                <p className="text-xs text-muted-foreground">Código de pareamento</p>
                <p className="mt-2 select-all font-mono text-3xl font-semibold tracking-[0.18em] text-navy" aria-live="polite">{p.codigo && p.codigo.length >= 8 ? `${p.codigo.slice(0, 4)}-${p.codigo.slice(4)}` : '····-····'}</p>
              </div>
            )}
            <div className="space-y-4">
              <Passos
                itens={
                  p.modo === 'qr'
                    ? ['Abra o WhatsApp no celular da corretora.', <>Toque em <strong>Configurações</strong> (ou nos três pontos) e em <strong>Aparelhos conectados</strong>.</>, <>Toque em <strong>Conectar um aparelho</strong> e aponte a câmera para o código.</>]
                    : ['Abra o WhatsApp no celular da corretora.', <>Vá em <strong>Aparelhos conectados</strong> e toque em <strong>Conectar um aparelho</strong>.</>, <>Escolha <strong>Conectar com número de telefone</strong> e digite o código.</>]
                }
              />
              <p className="text-xs text-muted-foreground">{p.modo === 'qr' ? 'O código muda sozinho a cada poucos segundos. ' : ''}Não envie este código para ninguém: ele dá acesso ao WhatsApp.</p>
              <Button variant="outline" size="sm" onClick={() => cancelar.mutate()} disabled={cancelar.isPending}>
                {cancelar.isPending ? <Loader2 className="animate-spin" /> : <X />} Cancelar
              </Button>
            </div>
          </div>
        </div>
      ) : s.vinculado ? (
        <div className="mt-5 flex flex-wrap gap-2 border-t pt-4">
          {s.conexao !== 'CONECTADO' && (
            <Button onClick={() => reconectar.mutate()} disabled={reconectar.isPending || !!s.indisponivel}>
              {reconectar.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Reconectar agora
            </Button>
          )}
          <Button variant="outline" onClick={() => setConfirmar(true)} disabled={desconectar.isPending}>
            <Unplug /> Desconectar
          </Button>
        </div>
      ) : (
        <form
          className="mt-5 space-y-4 border-t pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            parear.mutate();
          }}
        >
          {s.erroPareamento && (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /> {s.erroPareamento}
            </p>
          )}
          <div role="radiogroup" aria-label="Forma de conectar" className="grid gap-3 sm:grid-cols-2">
            {FORMAS.map(({ modo: m, titulo, descricao, icone: I }) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={modo === m}
                onClick={() => setModo(m)}
                disabled={parear.isPending}
                className={cn('flex items-start gap-3 rounded-xl border p-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', modo === m ? 'border-primary bg-accent shadow-[0_6px_18px_-10px_#650d2788]' : 'border-border bg-card hover:border-primary/40 hover:bg-muted/50')}
              >
                <span className={cn('grid size-9 shrink-0 place-items-center rounded-full', modo === m ? 'bg-primary text-white' : 'bg-muted text-muted-foreground')}>
                  <I className="size-4" aria-hidden />
                </span>
                <span>
                  <span className="block font-semibold">{titulo}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{descricao}</span>
                </span>
              </button>
            ))}
          </div>
          {modo === 'codigo' && (
            <div className="max-w-xs space-y-1.5">
              <Label htmlFor="wa-num">Número do WhatsApp da corretora, com DDD</Label>
              <Input id="wa-num" inputMode="tel" autoComplete="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="(71) 99999-0000" />
            </div>
          )}
          <Button type="submit" disabled={parear.isPending || !!s.indisponivel || (modo === 'codigo' && !e164)}>
            {parear.isPending ? <Loader2 className="animate-spin" /> : modo === 'qr' ? <QrCode /> : <Hash />} {parear.isPending ? 'Preparando…' : modo === 'qr' ? 'Gerar QR Code' : 'Gerar código'}
          </Button>
          <p className="text-xs text-muted-foreground">Esta conexão não é a API oficial. O WhatsApp pode limitar ou bloquear números que enviam mensagens automáticas, por isso há um limite diário e só o primeiro contato é automático.</p>
        </form>
      )}

      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Desconectar o WhatsApp?</AlertDialogTitle>
            <AlertDialogDescription>Os envios automáticos param e será preciso ler um novo QR Code para voltar. As conversas do celular não mudam.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Manter conectado</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                desconectar.mutate();
              }}
              disabled={desconectar.isPending}
            >
              {desconectar.isPending && <Loader2 className="animate-spin" />} Desconectar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SecaoCard>
  );
}
