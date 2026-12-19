import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseZap, Loader2, RotateCcw, ShieldCheck, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { demoApi } from '@/api/demo/demoApi';
import { mensagemErro, useAuth } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando } from '@/components/common/Estados';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { DEMO_MODE } from '@/config';
import { formatarDataHora, tempoRelativo } from '@/lib/format';
import { SenhaGerada } from './Corretores';

function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <dt className="text-muted-foreground">{rotulo}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

function NovoAdmin() {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [f, setF] = useState({ nome: '', email: '' });
  const [senha, setSenha] = useState<string | null>(null);
  const criar = useMutation({
    mutationFn: () => api.criarAdmin({ nome: f.nome.trim(), email: f.email.trim() }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['usuarios'] });
      setAberto(false);
      setF({ nome: '', email: '' });
      setSenha(r.senhaInicial);
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setAberto(true)}>
        <UserPlus /> Novo administrador
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo administrador</DialogTitle>
            <DialogDescription>Administradores têm acesso a todos os corretores, automações e integrações.</DialogDescription>
          </DialogHeader>
          <form
            id="form-admin"
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              criar.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="na-nome">Nome</Label>
              <Input id="na-nome" required value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="na-email">E-mail</Label>
              <Input id="na-email" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </div>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAberto(false)}>
              Cancelar
            </Button>
            <Button type="submit" form="form-admin" disabled={criar.isPending}>
              {criar.isPending && <Loader2 className="animate-spin" />} Criar acesso
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <SenhaGerada senha={senha} aoFechar={() => setSenha(null)} titulo="Administrador criado" />
    </>
  );
}

export function Configuracoes() {
  const qc = useQueryClient();
  const { usuario } = useAuth();
  const [restaurarAberto, setRestaurarAberto] = useState(false);
  const sis = useQuery({ queryKey: ['sistema'], queryFn: () => api.sistema() });
  const us = useQuery({ queryKey: ['usuarios'], queryFn: () => api.usuarios() });
  const alternar = useMutation({
    mutationFn: ({ id, ativo }: { id: string; ativo: boolean }) => api.alternarUsuario(id, ativo),
    onSuccess: (u) => {
      qc.invalidateQueries({ queryKey: ['usuarios'] });
      toast.success(u.ativo ? `Acesso de ${u.nome} reativado` : `Acesso de ${u.nome} desativado`);
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const restaurar = useMutation({
    mutationFn: () => demoApi.restaurar(),
    onSuccess: () => {
      qc.invalidateQueries();
      toast.success('Dados de demonstração restaurados');
    },
  });

  return (
    <div>
      <PageHeader titulo="Configurações" descricao="Informações do sistema e acessos de usuários." />
      <div className="grid gap-4 xl:grid-cols-[380px_1fr]">
        <div className="min-w-0 space-y-4">
          <SecaoCard titulo="Sistema">
            {sis.error ? (
              <ErroCarregar erro={sis.error} aoTentar={() => sis.refetch()} />
            ) : !sis.data ? (
              <LinhasCarregando linhas={4} />
            ) : (
              <dl className="divide-y">
                <Linha rotulo="Versão">{sis.data.versao}</Linha>
                <Linha rotulo="Ambiente">{sis.data.ambiente}</Linha>
                <Linha rotulo="Fuso padrão">{sis.data.fusoPadrao}</Linha>
                <Linha rotulo="Banco de dados">
                  <Pill tom={sis.data.bancoConectado ? 'sucesso' : 'perigo'}>{sis.data.bancoConectado ? 'Conectado' : 'Sem conexão'}</Pill>
                </Linha>
                <Linha rotulo="Ações reais no portal">
                  <Pill tom={sis.data.acoesReaisPortal ? 'aviso' : 'neutro'}>{sis.data.acoesReaisPortal ? 'Liberadas' : 'Bloqueadas'}</Pill>
                </Linha>
                <Linha rotulo="Envio real de WhatsApp">
                  <Pill tom={sis.data.envioRealWhatsapp ? 'aviso' : 'neutro'}>{sis.data.envioRealWhatsapp ? 'Liberado' : 'Bloqueado'}</Pill>
                </Linha>
                <Linha rotulo="Armazenamento dos books">
                  <span className="font-mono text-xs break-all">{sis.data.armazenamentoBooks}</span>
                </Linha>
                <Linha rotulo="Servidor ativo desde">{formatarDataHora(sis.data.iniciadoEm)}</Linha>
              </dl>
            )}
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              As travas de ações reais (portal e WhatsApp) são variáveis de ambiente do servidor e não podem ser alteradas pelo painel.
            </p>
          </SecaoCard>
          {DEMO_MODE && (
            <SecaoCard titulo="Demonstração" descricao="Os dados ficam apenas neste navegador. Nada é enviado ao servidor.">
              <Button variant="outline" onClick={() => setRestaurarAberto(true)} disabled={restaurar.isPending}>
                {restaurar.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Restaurar dados de demonstração
              </Button>
            </SecaoCard>
          )}
        </div>
        <SecaoCard titulo="Usuários" descricao="Administradores e corretores com acesso ao painel." acoes={<NovoAdmin />}>
          {us.error ? (
            <ErroCarregar erro={us.error} aoTentar={() => us.refetch()} />
          ) : !us.data ? (
            <LinhasCarregando />
          ) : (
            <ul className="divide-y">
              {us.data.map((u) => (
                <li key={u.id} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {u.nome}
                      <Pill tom={u.papel === 'ADMIN' ? 'roxo' : 'neutro'} icone={false}>
                        {u.papel === 'ADMIN' ? 'Administrador' : u.papel === 'CORRETOR' ? 'Corretor' : u.papel}
                      </Pill>
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {u.email}
                      {u.corretorNome && ` · ${u.corretorNome}`} · último acesso {tempoRelativo(u.ultimoAcessoEm)}
                    </p>
                  </div>
                  <Switch
                    checked={u.ativo}
                    disabled={u.id === usuario?.id || alternar.isPending}
                    onCheckedChange={(v) => alternar.mutate({ id: u.id, ativo: v })}
                    aria-label={`${u.ativo ? 'Desativar' : 'Ativar'} acesso de ${u.nome}`}
                  />
                </li>
              ))}
            </ul>
          )}
        </SecaoCard>
      </div>

      <AlertDialog open={restaurarAberto} onOpenChange={setRestaurarAberto}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <DatabaseZap className="size-5 text-primary" /> Restaurar demonstração?
            </AlertDialogTitle>
            <AlertDialogDescription>Todos os clientes, configurações e simulações feitas nesta demonstração voltam ao estado inicial. Os dados reais não são afetados.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => restaurar.mutate()}>Restaurar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
