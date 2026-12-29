import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Info, Loader2, Send, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { formatarTelefone } from '@/lib/format';
import type { LeadDetalhe, SituacaoWhatsapp } from '@/types';

/** O mesmo celular, com ou sem o nono dígito. */
const mesmoNumero = (a: string | null, b: string | null) => {
  const chave = (s: string) => s.replace(/\D/g, '').replace(/^55/, '').replace(/^(\d{2})9?(\d{8})$/, '$1$2');
  return !!a && !!b && chave(a) === chave(b);
};

/** Envia na hora para o celular do cliente, pelo WhatsApp conectado, com as imagens, sem abrir o aplicativo. */
export function BotaoEnviarDaFicha({ l, s }: { l: LeadDetalhe; s: SituacaoWhatsapp }) {
  const qc = useQueryClient();
  const [confirmar, setConfirmar] = useState(false);
  const enviar = useMutation({
    mutationFn: () => api.enviarMensagemLead(l.id),
    onSuccess: (r) => toast.success(r.mensagem, { duration: 10_000 }),
    onError: (e) => toast.error(mensagemErro(e), { duration: 10_000 }),
    onSettled: () => ['lead', 'leads', 'dashboard', 'whatsapp-conexao'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] })),
  });
  return (
    <>
      <Button size="sm" onClick={() => setConfirmar(true)} disabled={enviar.isPending || s.conexao !== 'CONECTADO'}>
        {enviar.isPending ? <Loader2 className="animate-spin" /> : <Send />} {enviar.isPending ? 'Enviando…' : 'Enviar pelo WhatsApp'}
      </Button>
      <AlertDialog open={confirmar} onOpenChange={setConfirmar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Enviar para {l.nome ?? 'o cliente'}?</AlertDialogTitle>
            <AlertDialogDescription>
              A mensagem da ficha sai agora para {formatarTelefone(l.telefone)}, pelo WhatsApp conectado.{l.mensagem?.segunda && ' O link vai logo depois, na segunda mensagem.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => enviar.mutate()}>Enviar agora</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** O que impede o envio, ou faz parecer que ele não chegou, dito antes do clique. */
export function AvisoEnvioDaFicha({ l, s }: { l: LeadDetalhe; s: SituacaoWhatsapp }) {
  if (s.conexao !== 'CONECTADO')
    return (
      <p className="mt-2 flex items-start gap-2 text-xs">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden /> O WhatsApp não está conectado. Conecte em “Meu WhatsApp” para enviar daqui.
      </p>
    );
  if (!mesmoNumero(l.telefone, s.numero)) return null;
  return (
    <p className="mt-2 flex items-start gap-2 text-xs">
      <Info className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden /> O telefone deste lead é o mesmo que está conectado: a mensagem fica na conversa com você mesma, sem notificação.
    </p>
  );
}
