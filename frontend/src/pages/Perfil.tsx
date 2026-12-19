import { useMutation } from '@tanstack/react-query';
import { KeyRound, Loader2, Save } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro, useAuth } from '@/auth/AuthContext';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useCorretorEscopo } from '@/hooks/useEscopo';
import { formatarTelefone, iniciais, telefoneE164 } from '@/lib/format';

export function Perfil() {
  const { usuario, atualizarUsuario } = useAuth();
  const { visualizando } = useCorretorEscopo();
  const [nome, setNome] = useState(usuario?.nome ?? '');
  const [telefone, setTelefone] = useState(usuario?.telefone ? formatarTelefone(usuario.telefone) : '');
  const [senhas, setSenhas] = useState({ atual: '', nova: '', confirmar: '' });
  const salvar = useMutation({
    mutationFn: () => api.atualizarPerfil({ nome, telefone: telefone ? telefoneE164(telefone) : null }),
    onSuccess: (u) => {
      atualizarUsuario(u);
      toast.success('Perfil atualizado');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const trocar = useMutation({
    mutationFn: () => api.alterarSenha(senhas.atual, senhas.nova),
    onSuccess: () => {
      setSenhas({ atual: '', nova: '', confirmar: '' });
      toast.success('Senha alterada');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  if (!usuario) return null;
  if (visualizando)
    return (
      <div>
        <PageHeader titulo="Meu perfil" />
        <SecaoCard>
          <p className="text-sm text-muted-foreground">No modo "Visualizar como corretor" o perfil pessoal da corretora não é exibido. Para alterar dados dela, use a tela Corretores.</p>
        </SecaoCard>
      </div>
    );
  return (
    <div className="max-w-3xl">
      <PageHeader titulo="Meu perfil" descricao="Seus dados de acesso e contato." />
      <div className="space-y-4">
        <SecaoCard>
          <div className="flex items-center gap-4">
            <Avatar className="size-16">
              <AvatarFallback className="bg-primary text-lg font-semibold text-primary-foreground">{iniciais(usuario.nome)}</AvatarFallback>
            </Avatar>
            <div>
              <p className="text-lg font-semibold">{usuario.nome}</p>
              <p className="text-sm text-muted-foreground">{usuario.email}</p>
              <p className="text-xs text-muted-foreground">{usuario.papel === 'ADMIN' ? 'Administrador CodeIn' : 'Corretora'}</p>
            </div>
          </div>
        </SecaoCard>
        <SecaoCard titulo="Dados pessoais">
          <form
            className="grid gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              salvar.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="pf-nome">Nome</Label>
              <Input id="pf-nome" value={nome} onChange={(e) => setNome(e.target.value)} required />
            </div>
            {usuario.papel === 'CORRETOR' && (
              <div className="space-y-1.5">
                <Label htmlFor="pf-tel">Telefone</Label>
                <Input id="pf-tel" inputMode="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="(71) 99999-0000" />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>E-mail de acesso</Label>
              <Input value={usuario.email} disabled />
            </div>
            <div className="flex items-end justify-end sm:col-span-2">
              <Button type="submit" disabled={salvar.isPending}>
                {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar
              </Button>
            </div>
          </form>
        </SecaoCard>
        <SecaoCard titulo="Alterar senha">
          <form
            className="grid gap-4 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              trocar.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="s-atual">Senha atual</Label>
              <Input id="s-atual" type="password" autoComplete="current-password" value={senhas.atual} onChange={(e) => setSenhas((s) => ({ ...s, atual: e.target.value }))} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-nova">Nova senha</Label>
              <Input id="s-nova" type="password" autoComplete="new-password" minLength={8} value={senhas.nova} onChange={(e) => setSenhas((s) => ({ ...s, nova: e.target.value }))} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="s-conf">Confirmar nova senha</Label>
              <Input id="s-conf" type="password" autoComplete="new-password" value={senhas.confirmar} onChange={(e) => setSenhas((s) => ({ ...s, confirmar: e.target.value }))} required aria-invalid={!!senhas.confirmar && senhas.confirmar !== senhas.nova} />
            </div>
            <div className="flex items-center justify-between gap-3 sm:col-span-3">
              <p className="text-xs text-muted-foreground">Mínimo de 8 caracteres.</p>
              <Button type="submit" variant="outline" disabled={trocar.isPending || senhas.nova.length < 8 || senhas.nova !== senhas.confirmar}>
                {trocar.isPending ? <Loader2 className="animate-spin" /> : <KeyRound />} Alterar senha
              </Button>
            </div>
          </form>
        </SecaoCard>
      </div>
    </div>
  );
}
