import { CheckCheck, Check, Clock } from 'lucide-react';
import type { StatusMensagem } from '@/types';
import { formatarHora } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Prévia visual no estilo de uma conversa do WhatsApp. */
export function ConversaWhatsapp({ texto, em, status, nomeContato, className }: { texto: string; em?: string | null; status?: StatusMensagem; nomeContato?: string | null; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-xl border', className)}>
      {nomeContato !== undefined && (
        <div className="flex items-center gap-2.5 bg-[#075e54] px-3 py-2 text-white">
          <span className="grid size-7 place-items-center rounded-full bg-white/20 text-xs font-semibold">{(nomeContato ?? '?').slice(0, 1)}</span>
          <span className="text-sm font-medium">{nomeContato ?? 'Cliente'}</span>
        </div>
      )}
      <div className="bg-[#efeae2] bg-[radial-gradient(#e4ddd2_1px,transparent_1px)] p-3 [background-size:14px_14px]">
        <BolhaWhatsapp texto={texto} em={em} status={status} />
      </div>
    </div>
  );
}

export function BolhaWhatsapp({ texto, em, status }: { texto: string; em?: string | null; status?: StatusMensagem }) {
  const enviada = status && ['ENVIADA', 'ENTREGUE', 'LIDA'].includes(status);
  return (
    <div className="ml-auto max-w-[92%] rounded-lg rounded-tr-none bg-[#d9fdd3] px-3 py-2 text-[14px] leading-snug text-[#111b21] shadow-sm">
      <p className="whitespace-pre-wrap break-words">{texto || <span className="text-[#667781]">A mensagem aparecerá aqui…</span>}</p>
      <p className="mt-1 flex items-center justify-end gap-1 text-[11px] text-[#667781]">
        {em ? formatarHora(em) : 'agora'}
        {status &&
          (status === 'LIDA' ? (
            <CheckCheck className="size-3.5 text-[#53bdeb]" aria-label="Lida" />
          ) : status === 'ENTREGUE' ? (
            <CheckCheck className="size-3.5" aria-label="Entregue" />
          ) : enviada ? (
            <Check className="size-3.5" aria-label="Enviada" />
          ) : (
            <Clock className="size-3" aria-label="Não enviada" />
          ))}
      </p>
    </div>
  );
}
