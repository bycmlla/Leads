import { CloudOff, Inbox, RefreshCw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { BackendOfflineError } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

export function Vazio({ titulo, descricao, icone: Icone = Inbox, acao }: { titulo: string; descricao?: string; icone?: typeof Inbox; acao?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <span className="mb-3 grid size-12 place-items-center rounded-full bg-accent text-primary">
        <Icone className="size-5" aria-hidden />
      </span>
      <p className="font-medium text-foreground">{titulo}</p>
      {descricao && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{descricao}</p>}
      {acao && <div className="mt-4">{acao}</div>}
    </div>
  );
}

export function ErroCarregar({ erro, aoTentar }: { erro: unknown; aoTentar?: () => void }) {
  const offline = erro instanceof BackendOfflineError;
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center" role="alert">
      <span className={`mb-3 grid size-12 place-items-center rounded-full ${offline ? 'bg-warning-soft text-warning' : 'bg-danger-soft text-danger'}`}>
        {offline ? <CloudOff className="size-5" aria-hidden /> : <TriangleAlert className="size-5" aria-hidden />}
      </span>
      <p className="font-medium text-foreground">{offline ? 'Backend desconectado' : 'Não foi possível carregar'}</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{offline ? 'O servidor não respondeu. Os dados reais aparecerão assim que a conexão voltar.' : mensagemErro(erro)}</p>
      {aoTentar && (
        <Button variant="outline" size="sm" className="mt-4" onClick={aoTentar}>
          <RefreshCw /> Tentar novamente
        </Button>
      )}
    </div>
  );
}

export function LinhasCarregando({ linhas = 5 }: { linhas?: number }) {
  return (
    <div className="space-y-3" aria-busy>
      {Array.from({ length: linhas }, (_, i) => (
        <Skeleton key={i} className="h-11 w-full" />
      ))}
    </div>
  );
}
