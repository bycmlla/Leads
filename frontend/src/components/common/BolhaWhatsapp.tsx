import { CheckCheck, Check, Clock, Link2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { MensagemConversa, StatusMensagem } from '@/types';
import { formatarDataHora, formatarHora } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Prévia visual no estilo de uma conversa do WhatsApp. */
export function ConversaWhatsapp({ texto, em, status, nomeContato, className }: { texto: string; em?: string | null; status?: StatusMensagem; nomeContato?: string | null; className?: string }) {
  return (
    <Fundo nomeContato={nomeContato} className={className}>
      <BolhaWhatsapp texto={texto} em={em} status={status} />
    </Fundo>
  );
}

/** Prévia com as imagens do empreendimento (como o cliente recebe) e o texto; o link aparece abaixo. */
export function ConversaComMidias({ texto, imagens, link, nomeContato }: { texto: string; imagens?: string[]; link?: string | null; nomeContato: string }) {
  return (
    <Fundo nomeContato={nomeContato}>
      <div className="space-y-1.5">
        {(imagens ?? []).map((url, i) => (
          <div key={url} className="ml-auto w-fit max-w-[80%] rounded-lg rounded-tr-none bg-[#d9fdd3] p-1 shadow-sm">
            <img src={url} alt={`Imagem ${i + 1} do empreendimento`} loading="lazy" className="max-h-48 rounded-md object-cover" />
          </div>
        ))}
        <BolhaWhatsapp texto={texto} />
        {link && (
          <p className="flex items-center gap-1.5 pt-1 text-[11px] text-[#667781]">
            <Link2 className="size-3" aria-hidden /> <span className="truncate">{link}</span>
          </p>
        )}
      </div>
    </Fundo>
  );
}

/** Mensagens enviadas e respostas do cliente, em ordem. */
export function HistoricoWhatsapp({ mensagens, className }: { mensagens: MensagemConversa[]; className?: string }) {
  return (
    <Fundo className={className}>
      <ol className="max-h-96 space-y-2 overflow-y-auto scroll-thin" aria-label="Conversa no WhatsApp">
        {mensagens.map((m) => (
          <li key={m.id}>{m.direcao === 'SAIDA' ? <BolhaWhatsapp texto={m.texto} em={m.em} status={m.status} dataCompleta /> : <BolhaWhatsapp texto={m.texto} em={m.em} recebida dataCompleta />}</li>
        ))}
      </ol>
    </Fundo>
  );
}

function Fundo({ nomeContato, className, children }: { nomeContato?: string | null; className?: string; children: ReactNode }) {
  return (
    <div className={cn('overflow-hidden rounded-xl border', className)}>
      {nomeContato !== undefined && (
        <div className="flex items-center gap-2.5 bg-[#075e54] px-3 py-2 text-white">
          <span className="grid size-7 place-items-center rounded-full bg-white/20 text-xs font-semibold">{(nomeContato ?? '?').slice(0, 1)}</span>
          <span className="text-sm font-medium">{nomeContato ?? 'Cliente'}</span>
        </div>
      )}
      <div className="bg-[#efeae2] bg-[radial-gradient(#e4ddd2_1px,transparent_1px)] p-3 [background-size:14px_14px]">
        {children}
      </div>
    </div>
  );
}

export function BolhaWhatsapp({ texto, em, status, recebida, dataCompleta }: { texto: string; em?: string | null; status?: StatusMensagem; recebida?: boolean; dataCompleta?: boolean }) {
  const enviada = status && ['ENVIADA', 'ENTREGUE', 'LIDA'].includes(status);
  return (
    <div className={cn('w-fit max-w-[92%] rounded-lg px-3 py-2 text-[14px] leading-snug text-[#111b21] shadow-sm', recebida ? 'mr-auto rounded-tl-none bg-white' : 'ml-auto rounded-tr-none bg-[#d9fdd3]')}>
      {recebida && <span className="sr-only">Resposta do cliente: </span>}
      <p className="whitespace-pre-wrap break-words">{texto || <span className="text-[#667781]">A mensagem aparecerá aqui…</span>}</p>
      <p className="mt-1 flex items-center justify-end gap-1 text-[11px] text-[#667781]">
        {em ? (dataCompleta ? formatarDataHora(em) : formatarHora(em)) : 'agora'}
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
