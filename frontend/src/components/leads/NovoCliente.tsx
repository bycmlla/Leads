import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { telefoneE164 } from '@/lib/format';

export function NovoCliente({ corretorId }: { corretorId?: string }) {
  const qc = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [form, setForm] = useState({ nome: '', telefone: '', email: '', empreendimentoId: '', origem: '', observacoes: '' });
  const emps = useQuery({ queryKey: ['opcoes-empreendimentos'], queryFn: () => api.opcoesEmpreendimentos(), enabled: aberto });
  const tel = telefoneE164(form.telefone);
  const criar = useMutation({
    mutationFn: () => api.criarLead({ corretorId, nome: form.nome, telefone: tel!, email: form.email || undefined, empreendimentoId: form.empreendimentoId || null, origem: form.origem || undefined, observacoes: form.observacoes || undefined }),
    onSuccess: () => {
      toast.success('Cliente cadastrado');
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setAberto(false);
      setForm({ nome: '', telefone: '', email: '', empreendimentoId: '', origem: '', observacoes: '' });
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  return (
    <Dialog open={aberto} onOpenChange={setAberto}>
      <DialogTrigger asChild>
        <Button>
          <UserPlus /> Novo cliente
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Cadastrar cliente</DialogTitle>
          <DialogDescription>Para clientes que chegaram por outros canais (indicação, stand, telefone).</DialogDescription>
        </DialogHeader>
        <form
          id="novo-cliente"
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            criar.mutate();
          }}
        >
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="nc-nome">Nome completo *</Label>
            <Input id="nc-nome" value={form.nome} onChange={set('nome')} required minLength={2} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nc-tel">Telefone (WhatsApp) *</Label>
            <Input id="nc-tel" inputMode="tel" value={form.telefone} onChange={set('telefone')} placeholder="(71) 99999-0000" required aria-invalid={!!form.telefone && !tel} />
            {form.telefone && !tel && <p className="text-xs text-danger">Informe DDD + número.</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nc-email">E-mail</Label>
            <Input id="nc-email" type="email" value={form.email} onChange={set('email')} />
          </div>
          <div className="space-y-1.5">
            <Label>Empreendimento</Label>
            <Select value={form.empreendimentoId} onValueChange={(v) => setForm((f) => ({ ...f, empreendimentoId: v }))}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Selecione" />
              </SelectTrigger>
              <SelectContent>
                {(emps.data ?? []).map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="nc-origem">Origem</Label>
            <Input id="nc-origem" value={form.origem} onChange={set('origem')} placeholder="Indicação, stand…" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="nc-obs">Observações</Label>
            <Textarea id="nc-obs" rows={2} value={form.observacoes} onChange={set('observacoes')} />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => setAberto(false)}>
            Cancelar
          </Button>
          <Button type="submit" form="novo-cliente" disabled={criar.isPending || !form.nome.trim() || !tel}>
            {criar.isPending && <Loader2 className="animate-spin" />} Cadastrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
