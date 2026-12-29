import { CheckCheck, Check, Clock } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { MensagemConversa, StatusMensagem } from '@/types';
import { formatarDataHora, formatarHora } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Mesmas regras do envio (backend/src/whatsapp/midia.ts): duas imagens, e texto longo demais para a legenda vai antes delas. */
const MAX_IMAGENS = 2;
const MAX_LEGENDA = 1024;

interface Bolha {
  texto: string;
  em?: string | null;
  status?: StatusMensagem;
}

/** Prévia visual no estilo de uma conversa do WhatsApp: as imagens com o texto e, em outro balão, a segunda mensagem. */
export function ConversaWhatsapp({ segunda, nomeContato, className, ...primeira }: Bolha & { imagens?: string[]; segunda?: Bolha | null; nomeContato?: string | null; className?: string }) {
  return (
    <Fundo nomeContato={nomeContato} className={className}>
      <div className="space-y-1.5">
        <BolhasEnviadas {...primeira} />
        {segunda && <BolhaWhatsapp {...segunda} />}
      </div>
    </Fundo>
  );
}

/** As bolhas na ordem em que chegam: a primeira imagem leva o texto na legenda e a segunda vem logo depois. */
function BolhasEnviadas({ texto, imagens = [], ...o }: Bolha & { imagens?: string[]; dataCompleta?: boolean }) {
  const [primeira, ...outras] = imagens.slice(0, MAX_IMAGENS);
  const naLegenda = !!primeira && texto.length <= MAX_LEGENDA;
  const soltas = primeira && !naLegenda ? [primeira, ...outras] : outras;
  return (
    <div className="space-y-1.5">
      <BolhaWhatsapp texto={texto} imagem={naLegenda ? primeira : undefined} {...o} />
      {soltas.map((url) => (
        <BolhaWhatsapp key={url} imagem={url} {...o} />
      ))}
    </div>
  );
}

/** Mensagens enviadas e respostas do cliente, em ordem. */
export function HistoricoWhatsapp({ mensagens, className }: { mensagens: MensagemConversa[]; className?: string }) {
  return (
    <Fundo className={className}>
      <ol className="max-h-[40rem] space-y-2 overflow-y-auto scroll-thin" aria-label="Conversa no WhatsApp">
        {mensagens.map((m) => (
          <li key={m.id}>{m.direcao === 'SAIDA' ? <BolhasEnviadas texto={m.texto} imagens={m.imagens} em={m.em} status={m.status} dataCompleta /> : <BolhaWhatsapp texto={m.texto} em={m.em} recebida dataCompleta />}</li>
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

/** Sem `texto` e com `imagem`: só a foto. Tocar na imagem abre em tamanho real. */
function BolhaWhatsapp({ texto, imagem, em, status, recebida, dataCompleta }: { texto?: string; imagem?: string; em?: string | null; status?: StatusMensagem; recebida?: boolean; dataCompleta?: boolean }) {
  const enviada = status && ['ENVIADA', 'ENTREGUE', 'LIDA'].includes(status);
  return (
    <div className={cn('w-fit max-w-[92%] rounded-lg text-[14px] leading-snug text-[#111b21] shadow-sm', imagem ? 'p-1' : 'px-3 py-2', recebida ? 'mr-auto rounded-tl-none bg-white' : 'ml-auto rounded-tr-none bg-[#d9fdd3]')}>
      {recebida && <span className="sr-only">Resposta do cliente: </span>}
      {imagem && <Foto key={imagem} url={imagem} />}
      {(texto || !imagem) && <p className={cn('whitespace-pre-wrap break-words', imagem && 'px-2 pt-1.5')}>{texto ? <TextoComLinks texto={texto} /> : <span className="text-[#667781]">A mensagem aparecerá aqui…</span>}</p>}
      <p className={cn('mt-1 flex items-center justify-end gap-1 text-[11px] text-[#667781]', imagem && 'px-2 pb-1')}>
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

/** Como no WhatsApp: endereços ficam azuis e abrem ao toque. */
function TextoComLinks({ texto }: { texto: string }) {
  return texto.split(/(https?:\/\/\S+)/).map((parte, i) =>
    i % 2 ? (
      <a key={i} href={parte} target="_blank" rel="noreferrer" className="break-all rounded-sm text-[#027eb5] underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-gold">
        {parte}
      </a>
    ) : (
      parte
    ),
  );
}

function Foto({ url }: { url: string }) {
  const [falhou, setFalhou] = useState(false);
  if (falhou) return <p className="rounded-md bg-black/5 px-3 py-6 text-center text-xs text-[#667781]">Não foi possível abrir esta imagem.</p>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-gold">
      <img src={url} alt="Imagem do empreendimento que vai com a mensagem" loading="lazy" onError={() => setFalhou(true)} className="max-h-72 w-full object-cover" />
    </a>
  );
}
