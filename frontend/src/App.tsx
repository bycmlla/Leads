import { Loader2, RefreshCw, ServerCrash } from 'lucide-react';
import type { ReactNode } from 'react';
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, useLocation } from 'react-router';
import { useAuth } from '@/auth/AuthContext';
import { destinoAposEntrar } from '@/auth/destino';
import { LogoMarca } from '@/components/layout/Logo';
import { LayoutAdmin, LayoutCorretor } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { API_URL } from '@/config';
import { Login } from '@/pages/Login';
import { Perfil } from '@/pages/Perfil';
import { Configuracoes } from '@/pages/admin/Configuracoes';
import { CorretorDetalhe } from '@/pages/admin/CorretorDetalhe';
import { Corretores } from '@/pages/admin/Corretores';
import { DashboardAdmin } from '@/pages/admin/Dashboard';
import { EmpreendimentoDetalhe } from '@/pages/admin/EmpreendimentoDetalhe';
import { Empreendimentos } from '@/pages/admin/Empreendimentos';
import { ImagensCloudinary } from '@/pages/admin/ImagensCloudinary';
import { Historico } from '@/pages/admin/Historico';
import { Logs } from '@/pages/admin/Logs';
import { Monitoramento } from '@/pages/admin/Monitoramento';
import { Automacoes, ClientesAdmin, Conexoes, Mensagens } from '@/pages/admin/Paginas';
import { Atendimentos } from '@/pages/corretor/Atendimentos';
import { Clientes } from '@/pages/corretor/Clientes';
import { MensagensCorretor } from '@/pages/corretor/Mensagens';
import { MeuWhatsapp } from '@/pages/corretor/MeuWhatsapp';
import { VisaoGeral } from '@/pages/corretor/VisaoGeral';
import type { Papel } from '@/types';

function TelaCarregando() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <div className="flex flex-col items-center gap-3 text-muted-foreground">
        <LogoMarca className="size-10 animate-[pulse-soft_1.6s_ease-in-out_infinite]" />
        <Loader2 className="size-4 animate-spin" aria-label="Carregando" />
      </div>
    </div>
  );
}

/** Modo real com backend fora do ar: nunca cai para dados fictícios. */
function BackendDesconectado() {
  const { tentarNovamente } = useAuth();
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <div className="card-surface max-w-md p-8 text-center">
        <span className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-danger-soft text-danger">
          <ServerCrash className="size-6" aria-hidden />
        </span>
        <h1 className="text-lg font-semibold">Backend desconectado</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Não foi possível falar com o servidor em <span className="font-mono text-xs">{API_URL}</span>. Nenhum dado é exibido até a conexão voltar — o painel não substitui dados reais por dados de exemplo.
        </p>
        <Button className="mt-6" onClick={tentarNovamente}>
          <RefreshCw /> Tentar novamente
        </Button>
      </div>
    </div>
  );
}

function Protegida({ papel, children }: { papel: 'ADMIN' | 'CORRETOR' | 'QUALQUER'; children: ReactNode }) {
  const { usuario, carregando, backendOffline } = useAuth();
  const local = useLocation();
  if (carregando) return <TelaCarregando />;
  if (backendOffline && !usuario) return <BackendDesconectado />;
  if (!usuario) return <Navigate to={papel === 'ADMIN' ? '/admin/login' : '/login'} replace state={{ de: local.pathname + local.search }} />;
  if (papel === 'ADMIN' && usuario.papel !== 'ADMIN') return <Navigate to="/" replace />;
  if (papel === 'CORRETOR' && usuario.papel !== 'CORRETOR') return <Navigate to="/admin" replace />;
  return <>{children}</>;
}

function RotaLogin({ papel = 'CORRETOR' }: { papel?: Papel }) {
  const { usuario, carregando } = useAuth();
  const local = useLocation();
  if (carregando) return <TelaCarregando />;
  if (usuario) return <Navigate to={destinoAposEntrar(usuario.papel, local.state)} replace />;
  return <Login key={papel} papel={papel} />;
}

function NaoEncontrada() {
  const { usuario } = useAuth();
  return (
    <div className="grid min-h-dvh place-items-center p-6 text-center">
      <div>
        <p className="text-5xl font-semibold text-primary">404</p>
        <p className="mt-2 text-muted-foreground">Página não encontrada.</p>
        <Button asChild className="mt-6">
          <Link to={usuario?.papel === 'ADMIN' ? '/admin' : '/'}>Ir para o início</Link>
        </Button>
      </div>
    </div>
  );
}

const paginasCorretor = [
  { index: true, element: <VisaoGeral /> },
  { path: 'clientes', element: <Clientes /> },
  { path: 'atendimentos', element: <Atendimentos /> },
  { path: 'mensagens', element: <MensagensCorretor /> },
  { path: 'whatsapp', element: <MeuWhatsapp /> },
  { path: 'perfil', element: <Perfil /> },
];

const rotas = [
  { path: '/login', element: <RotaLogin /> },
  { path: '/admin/login', element: <RotaLogin papel="ADMIN" /> },
  {
    path: '/',
    element: (
      <Protegida papel="CORRETOR">
        <LayoutCorretor />
      </Protegida>
    ),
    children: paginasCorretor,
  },
  {
    path: '/ver-como/:corretorId',
    element: (
      <Protegida papel="ADMIN">
        <LayoutCorretor />
      </Protegida>
    ),
    children: paginasCorretor,
  },
  {
    path: '/admin',
    element: (
      <Protegida papel="ADMIN">
        <LayoutAdmin />
      </Protegida>
    ),
    children: [
      { index: true, element: <DashboardAdmin /> },
      { path: 'corretores', element: <Corretores /> },
      { path: 'corretores/:id', element: <CorretorDetalhe /> },
      { path: 'clientes', element: <ClientesAdmin /> },
      { path: 'automacoes', element: <Automacoes /> },
      { path: 'conexoes', element: <Conexoes /> },
      { path: 'empreendimentos', element: <Empreendimentos /> },
      { path: 'empreendimentos/imagens', element: <ImagensCloudinary /> },
      { path: 'empreendimentos/:id', element: <EmpreendimentoDetalhe /> },
      { path: 'mensagens', element: <Mensagens /> },
      { path: 'monitoramento', element: <Monitoramento /> },
      { path: 'historico', element: <Historico /> },
      { path: 'logs', element: <Logs /> },
      { path: 'configuracoes', element: <Configuracoes /> },
      { path: 'perfil', element: <Perfil /> },
    ],
  },
  { path: '*', element: <Outlet />, children: [{ path: '*', element: <NaoEncontrada /> }] },
];
const router = createBrowserRouter(rotas, { basename: import.meta.env.BASE_URL });

export function App() {
  return <RouterProvider router={router} />;
}
