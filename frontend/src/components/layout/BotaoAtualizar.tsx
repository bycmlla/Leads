import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Recarrega a página inteira: traz os dados novos e também a versão mais recente do painel. */
export function BotaoAtualizar() {
  const [recarregando, setRecarregando] = useState(false);
  return (
    <Button
      variant="outline"
      className="max-sm:size-9 max-sm:px-0"
      disabled={recarregando}
      aria-label="Atualizar a página"
      title="Atualizar a página"
      onClick={() => {
        setRecarregando(true);
        window.location.reload();
      }}
    >
      <RefreshCw className={cn(recarregando && 'animate-spin')} aria-hidden />
      <span className="hidden sm:inline">{recarregando ? 'Atualizando…' : 'Atualizar'}</span>
    </Button>
  );
}
