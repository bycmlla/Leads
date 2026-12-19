import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut, RotateCcw, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { demoApi } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { DEMO_MODE } from '@/config';
import { iniciais } from '@/lib/format';

export function MenuUsuario({ rotaPerfil }: { rotaPerfil: string }) {
  const { usuario, sair } = useAuth();
  const navegar = useNavigate();
  const qc = useQueryClient();
  const restaurar = useMutation({
    mutationFn: () => demoApi.restaurar(),
    onSuccess: () => {
      qc.invalidateQueries();
      toast.success('Dados de demonstração restaurados');
    },
  });
  if (!usuario) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-2 rounded-full p-0.5 pr-1 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:pr-2.5" aria-label="Menu do perfil">
        <Avatar className="size-8">
          <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">{iniciais(usuario.nome)}</AvatarFallback>
        </Avatar>
        <span className="hidden text-left leading-tight sm:block">
          <span className="block max-w-36 truncate text-sm font-medium">{usuario.nome}</span>
          <span className="block text-[11px] text-muted-foreground">{usuario.papel === 'ADMIN' ? 'Administrador CodeIn' : 'Corretora'}</span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate font-medium">{usuario.nome}</p>
          <p className="truncate text-xs text-muted-foreground">{usuario.email}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navegar(rotaPerfil)}>
          <UserRound /> Meu perfil
        </DropdownMenuItem>
        {DEMO_MODE && usuario.papel === 'ADMIN' && (
          <DropdownMenuItem onSelect={() => restaurar.mutate()}>
            <RotateCcw /> Restaurar dados de demonstração
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            await sair();
            navegar(usuario.papel === 'ADMIN' ? '/admin/login' : '/login', { replace: true });
          }}
        >
          <LogOut /> Sair
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
