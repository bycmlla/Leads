import '@fontsource-variable/inter';
import './index.css';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { StrictMode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster } from 'sonner';
import { ApiError, BackendOfflineError } from '@/api';
import { AuthProvider } from '@/auth/AuthContext';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DEMO_MODE } from '@/config';
import { App } from './App';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: !DEMO_MODE,
      retry: (n, e) => !(e instanceof ApiError && !(e instanceof BackendOfflineError)) && n < 2,
    },
  },
});

/** Faixa fixa quando alguma consulta falhou por backend indisponível (modo real). */
function AvisoBackendOffline() {
  const qc = useQueryClient();
  const offline = useSyncExternalStore(
    (cb) => qc.getQueryCache().subscribe(cb),
    () => qc.getQueryCache().getAll().some((q) => q.state.status === 'error' && q.state.error instanceof BackendOfflineError),
  );
  if (!offline) return null;
  return (
    <div role="alert" className="fixed inset-x-0 bottom-20 z-50 mx-auto flex w-fit items-center gap-2 rounded-full bg-danger px-4 py-2 text-sm font-medium text-white shadow-lg lg:bottom-6">
      <WifiOff className="size-4" aria-hidden /> Backend desconectado — os dados exibidos podem estar desatualizados.
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider delayDuration={200}>
          <App />
          <AvisoBackendOffline />
          <Toaster position="top-right" richColors closeButton />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}
