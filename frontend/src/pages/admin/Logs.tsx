import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ScrollText, Search } from 'lucide-react';
import { Fragment, useDeferredValue, useState } from 'react';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { PageHeader, SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatarDataHora } from '@/lib/format';
import type { Tom } from '@/lib/rotulos';
import { cn } from '@/lib/utils';
import type { LogTecnico } from '@/types';

const NIVEL: Record<LogTecnico['nivel'], Tom> = { DEBUG: 'neutro', INFO: 'info', AVISO: 'aviso', ERRO: 'perigo', CRITICO: 'perigo' };
const ORIGEM: Record<LogTecnico['origem'], string> = { OCORRENCIA: 'Ocorrência', AUDITORIA: 'Auditoria', HEARTBEAT: 'Heartbeat' };

export function Logs() {
  const { corretorSelecionado } = useAuth();
  const [nivel, setNivel] = useState('TODOS');
  const [busca, setBusca] = useState('');
  const buscaAdiada = useDeferredValue(busca.trim());
  const [aberto, setAberto] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['logs', corretorSelecionado, nivel, buscaAdiada],
    queryFn: () => api.logsTecnicos({ corretorId: corretorSelecionado ?? undefined, nivel: nivel === 'TODOS' ? undefined : nivel, busca: buscaAdiada || undefined }),
  });

  return (
    <div>
      <PageHeader titulo="Logs técnicos" descricao="Ocorrências, auditoria e falhas de heartbeat. Dados sensíveis (senhas, tokens, cookies) são mascarados antes de serem gravados." />
      <SecaoCard>
        <div className="mb-3 flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="pl-9" placeholder="Buscar na mensagem" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar nos logs" />
          </div>
          <Select value={nivel} onValueChange={setNivel}>
            <SelectTrigger className="sm:w-44" aria-label="Filtrar por nível">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="TODOS">Todos os níveis</SelectItem>
              {(Object.keys(NIVEL) as LogTecnico['nivel'][]).map((n) => (
                <SelectItem key={n} value={n}>
                  {n.charAt(0) + n.slice(1).toLowerCase()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {q.error ? (
          <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />
        ) : q.isLoading ? (
          <LinhasCarregando />
        ) : !q.data?.length ? (
          <Vazio titulo="Nenhum log encontrado" icone={ScrollText} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-40">Quando</TableHead>
                <TableHead className="w-24">Nível</TableHead>
                <TableHead>Mensagem</TableHead>
                <TableHead className="hidden md:table-cell">Origem</TableHead>
                <TableHead className="hidden lg:table-cell">Corretor</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((l) => (
                <Fragment key={l.id}>
                  <TableRow className={cn(l.detalhes && 'cursor-pointer')} onClick={() => l.detalhes && setAberto(aberto === l.id ? null : l.id)}>
                    <TableCell className="text-xs whitespace-nowrap text-muted-foreground tabular">{formatarDataHora(l.ocorridoEm)}</TableCell>
                    <TableCell>
                      <Pill tom={NIVEL[l.nivel]}>{l.nivel}</Pill>
                    </TableCell>
                    <TableCell className="max-w-md">
                      <p className="truncate text-sm whitespace-normal">{l.mensagem}</p>
                      <p className="text-xs text-muted-foreground">
                        {l.categoria}
                        {l.quantidade > 1 && ` · repetiu ${l.quantidade}×`}
                      </p>
                    </TableCell>
                    <TableCell className="hidden text-sm md:table-cell">{ORIGEM[l.origem]}</TableCell>
                    <TableCell className="hidden text-sm lg:table-cell">{l.corretorNome ?? '—'}</TableCell>
                    <TableCell>
                      {l.detalhes && (
                        <Button variant="ghost" size="icon-xs" aria-label="Ver detalhes" aria-expanded={aberto === l.id}>
                          <ChevronDown className={cn('transition-transform', aberto === l.id && 'rotate-180')} />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                  {aberto === l.id && l.detalhes && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={6}>
                        <pre className="scroll-thin max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{l.detalhes}</pre>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </SecaoCard>
    </div>
  );
}
