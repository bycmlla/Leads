import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { linkWhatsapp } from '@/lib/format';

export function IconeWhatsapp({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35M12.05 21.5h-.01a9.47 9.47 0 0 1-4.83-1.32l-.35-.21-3.59.94.96-3.5-.23-.36a9.45 9.45 0 0 1-1.45-5.04c0-5.23 4.26-9.49 9.5-9.49a9.43 9.43 0 0 1 6.71 2.78 9.43 9.43 0 0 1 2.78 6.72c0 5.24-4.26 9.48-9.49 9.48m8.07-17.56A11.35 11.35 0 0 0 12.04.6C5.76.6.66 5.71.66 11.98c0 2 .52 3.96 1.52 5.69L.57 23.4l5.86-1.54a11.37 11.37 0 0 0 5.61 1.43h.01c6.27 0 11.37-5.1 11.38-11.38a11.3 11.3 0 0 0-3.33-8.05" />
    </svg>
  );
}

/** Abre a conversa no WhatsApp (wa.me). Abrir o WhatsApp NÃO marca a mensagem como enviada. */
export function BotaoWhatsapp({ telefone, texto, rotulo, tamanho = 'icon-sm' }: { telefone: string | null; texto?: string | null; rotulo?: string; tamanho?: 'icon-sm' | 'sm' | 'default' }) {
  const href = linkWhatsapp(telefone, texto);
  const botao = (
    <Button asChild={!!href} variant="outline" size={rotulo ? (tamanho === 'icon-sm' ? 'sm' : tamanho) : tamanho} disabled={!href} className="border-[#25D366]/30 text-[#128C4A] hover:bg-[#25D366]/10 hover:text-[#0c6b37]">
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" aria-label="Abrir conversa no WhatsApp">
          <IconeWhatsapp className="size-4" />
          {rotulo}
        </a>
      ) : (
        <span>
          <IconeWhatsapp className="size-4" />
          {rotulo}
        </span>
      )}
    </Button>
  );
  if (rotulo) return botao;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{botao}</TooltipTrigger>
      <TooltipContent>Abrir conversa no WhatsApp</TooltipContent>
    </Tooltip>
  );
}

export function BotaoCopiar({ texto, rotulo = 'Copiar mensagem', variante = 'outline' }: { texto: string; rotulo?: string; variante?: 'outline' | 'secondary' | 'ghost' }) {
  const [ok, setOk] = useState(false);
  return (
    <Button
      variant={variante}
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(texto);
          setOk(true);
          toast.success('Mensagem copiada');
          setTimeout(() => setOk(false), 1800);
        } catch {
          toast.error('Não foi possível copiar automaticamente');
        }
      }}
    >
      {ok ? <Check /> : <Copy />} {rotulo}
    </Button>
  );
}
