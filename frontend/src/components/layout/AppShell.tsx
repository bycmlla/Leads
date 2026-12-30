import { ArrowLeft, Eye, Menu } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link, Outlet, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { DEMO_MODE } from '@/config';
import { useTempoReal } from '@/hooks/useTempoReal';
import { BotaoAtualizar } from './BotaoAtualizar';
import { Logo } from './Logo';
import { MenuUsuario } from './MenuUsuario';
import { MENU_ADMIN, menuCorretor } from './navegacao';
import { Notificacoes } from './Notificacoes';
import { SeletorCorretor } from './SeletorCorretor';
import { ListaMenu, NavegacaoInferior, Sidebar } from './Sidebar';
import { SimularLead } from './SimularLead';

function useRecolhido() {
  const [recolhido, set] = useState(() => localStorage.getItem('dione-menu-recolhido') === '1');
  return [
    recolhido,
    () =>
      set((r) => {
        localStorage.setItem('dione-menu-recolhido', r ? '0' : '1');
        return !r;
      }),
  ] as const;
}

function Cabecalho({ esquerda, direita, aoAbrirMenu }: { esquerda?: ReactNode; direita: ReactNode; aoAbrirMenu?: () => void }) {
  return (
    <header className="portal-header">
      {aoAbrirMenu && (
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={aoAbrirMenu} aria-label="Abrir menu">
          <Menu className="size-5" />
        </Button>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-3">{esquerda}</div>
      <div className="flex items-center gap-1.5 sm:gap-2">{direita}</div>
    </header>
  );
}

/** Layout da corretora (também usado em "Visualizar como corretor"). */
export function LayoutCorretor() {
  useTempoReal();
  const { usuario } = useAuth();
  const { corretorId } = useParams();
  const visualizando = usuario?.papel === 'ADMIN' && !!corretorId;
  const base = visualizando ? `/ver-como/${corretorId}` : '';
  const itens = menuCorretor(base);
  const [recolhido, alternar] = useRecolhido();
  const { data: corretores } = useQuery({ queryKey: ['corretores'], queryFn: () => api.corretores(), enabled: visualizando });
  const nome = corretores?.find((c) => c.id === corretorId)?.nome;
  return (
    <div className="flex min-h-dvh">
      <Sidebar grupos={[{ itens }]} recolhido={recolhido} aoRecolher={alternar} />
      <div className="flex min-w-0 flex-1 flex-col">
        {visualizando && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-primary px-4 py-2 text-sm text-primary-foreground sm:px-6">
            <span className="flex items-center gap-2">
              <Eye className="size-4" /> Visualizando como <strong>{nome ?? 'corretor'}</strong> — exatamente o que a corretora vê
            </span>
            <Button asChild size="xs" variant="secondary">
              <Link to="/admin/corretores">
                <ArrowLeft /> Voltar ao painel administrativo
              </Link>
            </Button>
          </div>
        )}
        <Cabecalho
          esquerda={
            <>
              <div className="lg:hidden"><Logo /></div>
              <div className="hidden items-center gap-3 lg:flex">
                <span className="h-px w-6 bg-gold" />
                <p className="text-[11px] font-medium uppercase tracking-[0.17em] text-navy/75">Portal da corretora</p>
              </div>
            </>
          }
          direita={
            <>
              {DEMO_MODE && <span className="hidden rounded-full bg-champagne px-2 py-0.5 text-[11px] font-medium text-gold-dark sm:inline lg:hidden">Demonstração</span>}
              <BotaoAtualizar />
              {!visualizando && <Notificacoes />}
              <MenuUsuario rotaPerfil={`${base}/perfil`} />
            </>
          }
        />
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-28 pt-6 sm:px-7 lg:pb-10 lg:pt-8">
          <Outlet />
        </main>
      </div>
      <NavegacaoInferior itens={itens} />
    </div>
  );
}

export function LayoutAdmin() {
  useTempoReal();
  const [recolhido, alternar] = useRecolhido();
  const [menuMovel, setMenuMovel] = useState(false);
  return (
    <div className="flex min-h-dvh">
      <Sidebar grupos={MENU_ADMIN} recolhido={recolhido} aoRecolher={alternar} />
      <Sheet open={menuMovel} onOpenChange={setMenuMovel}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetHeader className="h-24 justify-center border-b border-gold/30 px-5">
            <SheetTitle asChild>
              <div>
                <Logo />
              </div>
            </SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto px-3 py-4">
            <ListaMenu grupos={MENU_ADMIN} aoNavegar={() => setMenuMovel(false)} />
          </div>
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <Cabecalho
          aoAbrirMenu={() => setMenuMovel(true)}
          esquerda={<SeletorCorretor />}
          direita={
            <>
              {DEMO_MODE && <SimularLead />}
              <Notificacoes />
              <MenuUsuario rotaPerfil="/admin/perfil" />
            </>
          }
        />
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-12 pt-6 sm:px-7 lg:pt-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
