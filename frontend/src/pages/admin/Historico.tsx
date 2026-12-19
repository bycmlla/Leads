import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { FiltroPeriodo, type ValorPeriodo, valorPeriodoInicial } from '@/components/common/FiltroPeriodo';
import { LinhaDoTempo } from '@/components/common/LinhaDoTempo';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { GRAVIDADE } from '@/lib/rotulos';
import type { Gravidade } from '@/types';

/** Rótulo amigável para o tipo técnico do evento (MENSAGEM_ENVIADA → Mensagem enviada). */
const rotuloTipo = (t: string) => t.charAt(0) + t.slice(1).toLowerCase().replaceAll('_', ' ');

export function Historico() {
  const { corretorSelecionado } = useAuth();
  const [periodo, setPeriodo] = useState<ValorPeriodo>(valorPeriodoInicial('7dias'));
  const [gravidade, setGravidade] = useState<Gravidade | 'TODAS'>('TODAS');
  const [tipo, setTipo] = useState('TODOS');
  const [tecnico, setTecnico] = useState(false);

  const q = useQuery({
    queryKey: ['atividades', 'historico', corretorSelecionado, periodo.inicio, periodo.fim, gravidade, tecnico],
    queryFn: () =>
      api.atividades({
        corretorId: corretorSelecionado ?? undefined,
        inicio: periodo.inicio,
        fim: periodo.fim,
        gravidade: gravidade === 'TODAS' ? undefined : gravidade,
        tecnico: tecnico ? undefined : false,
        limite: 500,
      }),
  });
  const tipos = useMemo(() => [...new Set((q.data ?? []).map((a) => a.tipo))].sort(), [q.data]);
  const itens = useMemo(() => (q.data ?? []).filter((a) => tipo === 'TODOS' || a.tipo === tipo), [q.data, tipo]);

  return (
    <div>
      <PageHeader titulo="Histórico de atividades" descricao="Linha do tempo automática: leads, mensagens, automações e alterações de configuração (com quem alterou e quando)." />
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <FiltroPeriodo valor={periodo} aoMudar={setPeriodo} />
        <div className="flex flex-wrap items-center gap-2">
          <Select value={tipo} onValueChange={setTipo}>
            <SelectTrigger className="w-48" aria-label="Filtrar por tipo">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="TODOS">Todos os tipos</SelectItem>
              {tipos.map((t) => (
                <SelectItem key={t} value={t}>
                  {rotuloTipo(t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={gravidade} onValueChange={(v) => setGravidade(v as typeof gravidade)}>
            <SelectTrigger className="w-40" aria-label="Filtrar por gravidade">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="TODAS">Todas as gravidades</SelectItem>
              {(Object.keys(GRAVIDADE) as Gravidade[]).map((g) => (
                <SelectItem key={g} value={g}>
                  {GRAVIDADE[g].rotulo}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-2">
            <Switch id="h-tecnico" checked={tecnico} onCheckedChange={setTecnico} />
            <Label htmlFor="h-tecnico" className="text-sm font-normal">
              Incluir eventos técnicos
            </Label>
          </div>
        </div>
      </div>
      <SecaoCard titulo={`${itens.length} evento(s)`} descricao={corretorSelecionado ? 'Corretor selecionado e eventos gerais do sistema.' : 'Todos os corretores.'}>
        {q.error ? (
          <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
        ) : q.isLoading ? (
          <LinhasCarregando />
        ) : !itens.length ? (
          <Vazio titulo="Nenhum evento no período" descricao="Ajuste os filtros para ver outros eventos." icone={History} />
        ) : (
          <LinhaDoTempo itens={itens} />
        )}
      </SecaoCard>
    </div>
  );
}
