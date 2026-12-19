import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, Loader2, Settings2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro, useAuth } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { PageHeader } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SITUACAO } from '@/lib/rotulos';
import { formatarTelefone, iniciais, numero, telefoneE164, tempoRelativo } from '@/lib/format';

export function SenhaGerada({ senha, aoFechar, titulo }: { senha: string | null; aoFechar: () => void; titulo: string }) {
  return (
    <Dialog open={!!senha} onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>Entregue esta senha à pessoa por um canal seguro. Ela não será exibida novamente; no primeiro acesso, recomende a troca em "Meu perfil".</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-lg border bg-muted p-3 font-mono text-lg">
          <span className="flex-1 select-all">{senha}</span>
          <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(senha ?? '').then(() => toast.success('Senha copiada'))}>
            <Copy /> Copiar
          </Button>
        </div>
        <DialogFooter>
          <Button onClick={aoFechar}>Entendi</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Corretores() {
  const qc = useQueryClient();
  const navegar = useNavigate();
  const { selecionarCorretor } = useAuth();
  const q = useQuery({ queryKey: ['corretores'], queryFn: () => api.corretores(), refetchInterval: 30_000 });
  const [novo, setNovo] = useState(false);
  const [form, setForm] = useState({ nome: '', email: '', telefone: '' });
  const [senha, setSenha] = useState<string | null>(null);
  const criar = useMutation({
    mutationFn: () => api.criarCorretor({ nome: form.nome, email: form.email, telefone: telefoneE164(form.telefone) ?? undefined }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['corretores'] });
      setNovo(false);
      setForm({ nome: '', email: '', telefone: '' });
      setSenha(r.senhaInicial);
      selecionarCorretor(r.corretor.id);
      toast.success('Corretor cadastrado — todas as automações começam desligadas');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  return (
    <div>
      <PageHeader
        titulo="Corretores"
        descricao="Cada corretor tem suas próprias configurações, integrações, automações e clientes (dados isolados)."
        acoes={
          <Button onClick={() => setNovo(true)}>
            <UserPlus /> Novo corretor
          </Button>
        }
      />
      {q.isLoading ? (
        <LinhasCarregando />
      ) : q.error ? (
        <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
      ) : !q.data?.length ? (
        <div className="card-surface">
          <Vazio titulo="Nenhum corretor cadastrado" descricao="Cadastre o primeiro corretor para configurar a operação." acao={<Button onClick={() => setNovo(true)}>Cadastrar corretor</Button>} />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {q.data.map((c) => (
            <article key={c.id} className="card-surface flex flex-col p-5">
              <div className="flex items-start gap-3">
                <Avatar className="size-11">
                  <AvatarFallback className="bg-accent font-semibold text-primary">{iniciais(c.nome)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-semibold">{c.nome}</h3>
                  <p className="truncate text-sm text-muted-foreground">{c.email ?? '—'}</p>
                  <p className="tabular text-xs text-muted-foreground">{formatarTelefone(c.telefone)}</p>
                </div>
                {c.status !== 'ATIVO' && <Pill tom="neutro">{c.status === 'PAUSADO' ? 'Pausado' : 'Inativo'}</Pill>}
              </div>
              <div className="mt-4">
                <Pill tom={SITUACAO[c.situacao].tom}>{SITUACAO[c.situacao].rotulo.replace('Atendimento automático ', '').replace(/^./, (x) => x.toUpperCase())}</Pill>
              </div>
              <dl className="mt-4 grid grid-cols-3 gap-2 border-t pt-3 text-center">
                <div>
                  <dt className="text-xs text-muted-foreground">Hoje</dt>
                  <dd className="tabular text-lg font-semibold">{numero(c.leadsHoje)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">No mês</dt>
                  <dd className="tabular text-lg font-semibold">{numero(c.leadsMes)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Erros</dt>
                  <dd className={`tabular text-lg font-semibold ${c.errosAbertos ? 'text-danger' : ''}`}>{c.errosAbertos}</dd>
                </div>
              </dl>
              <p className="mt-2 text-center text-xs text-muted-foreground">Último heartbeat {tempoRelativo(c.ultimoHeartbeatEm)}</p>
              <div className="mt-4 flex gap-2">
                <Button
                  className="flex-1"
                  onClick={() => {
                    selecionarCorretor(c.id);
                    navegar(`/admin/corretores/${c.id}`);
                  }}
                >
                  <Settings2 /> Gerenciar
                </Button>
                <Button asChild variant="outline" className="flex-1">
                  <Link to={`/ver-como/${c.id}`}>
                    <Eye /> Ver como corretor
                  </Link>
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Dialog open={novo} onOpenChange={setNovo}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Novo corretor</DialogTitle>
            <DialogDescription>Cria o acesso da corretora com uma senha inicial. Todas as automações começam desligadas.</DialogDescription>
          </DialogHeader>
          <form id="f-corretor" className="space-y-3" onSubmit={(e) => (e.preventDefault(), criar.mutate())}>
            <div className="space-y-1.5">
              <Label htmlFor="c-nome">Nome</Label>
              <Input id="c-nome" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="c-email">E-mail de acesso</Label>
              <Input id="c-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="c-tel">Telefone</Label>
              <Input id="c-tel" inputMode="tel" value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} placeholder="(71) 99999-0000" />
            </div>
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNovo(false)}>
              Cancelar
            </Button>
            <Button type="submit" form="f-corretor" disabled={criar.isPending || !form.nome || !form.email}>
              {criar.isPending && <Loader2 className="animate-spin" />} Cadastrar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <SenhaGerada senha={senha} aoFechar={() => setSenha(null)} titulo="Corretor cadastrado" />
    </div>
  );
}
