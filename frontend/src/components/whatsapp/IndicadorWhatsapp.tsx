import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '@/api';
import { SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { Skeleton } from '@/components/ui/skeleton';
import { formatarDataHora, formatarTelefone } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { EstadoWhatsapp, SituacaoWhatsapp } from '@/types';

export const INDICADOR: Record<EstadoWhatsapp, { rotulo: string; descricao: string; cor: string; caixa: string }> = {
  CONECTADO: { rotulo: 'Conectado', descricao: 'WhatsApp conectado e disponível para envios.', cor: 'bg-[#16a34a]', caixa: 'border-success/20 bg-success-soft/70' },
  DESCONECTADO: { rotulo: 'Desconectado', descricao: 'WhatsApp desconectado. Os envios automáticos estão interrompidos.', cor: 'bg-[#dc2626]', caixa: 'border-danger/20 bg-danger-soft/70' },
  RECONECTANDO: { rotulo: 'Reconectando', descricao: 'Tentando restabelecer a conexão automaticamente.', cor: 'bg-[#f5b700]', caixa: 'border-warning/20 bg-warning-soft/70' },
  NAO_CONFIGURADO: { rotulo: 'Não configurado', descricao: 'Nenhum WhatsApp vinculado.', cor: 'bg-white ring-1 ring-muted-foreground/50', caixa: 'bg-muted/40' },
};

/** Situação ao vivo: os avisos do servidor atualizam na hora; a consulta periódica cobre o que se perder. */
export function useWhatsapp(corretorId?: string, ligado = true) {
  return useQuery({
    queryKey: ['whatsapp-conexao', corretorId],
    queryFn: () => api.whatsapp(corretorId),
    enabled: ligado,
    refetchInterval: (q) => (q.state.data?.pareamento ? 2_500 : 15_000),
  });
}

/** `null` = o servidor não respondeu: nunca mostra uma situação antiga como atual. */
export function PontoWhatsapp({ estado, className }: { estado: EstadoWhatsapp | null | undefined; className?: string }) {
  const cor = estado ? INDICADOR[estado].cor : 'bg-muted-foreground/40';
  return (
    <span className={cn('relative inline-flex size-3 shrink-0', className)} aria-hidden>
      {(estado === 'CONECTADO' || estado === 'RECONECTANDO') && <span className={cn('absolute inline-flex size-full animate-ping rounded-full opacity-50', cor)} />}
      <span className={cn('relative inline-flex size-full rounded-full', cor)} />
    </span>
  );
}

export function SeloWhatsapp({ estado }: { estado: EstadoWhatsapp | null | undefined }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm font-semibold">
      <PontoWhatsapp estado={estado} /> {estado ? INDICADOR[estado].rotulo : 'Sem resposta do servidor'}
    </span>
  );
}

function resumo(s: Pick<SituacaoWhatsapp, 'estado' | 'numero' | 'motivo' | 'desconectadaEm'>) {
  if (s.estado === 'CONECTADO') return s.numero ? formatarTelefone(s.numero) : INDICADOR.CONECTADO.descricao;
  if (s.estado === 'NAO_CONFIGURADO') return INDICADOR.NAO_CONFIGURADO.descricao;
  return [s.desconectadaEm && `Desde ${formatarDataHora(s.desconectadaEm)}`, s.motivo].filter(Boolean).join(' · ') || INDICADOR[s.estado].descricao;
}

export function DetalheWhatsapp({ zap }: { zap: ReturnType<typeof useWhatsapp> }) {
  if (zap.isError) return <>A situação não pôde ser consultada.</>;
  if (!zap.data) return null;
  return <>{[zap.data.modo === 'TESTE' ? 'Modo de teste' : 'Modo produção', resumo(zap.data)].join(' · ')}</>;
}

/** Painel da corretora: indicador ao vivo que leva a "Meu WhatsApp". */
export function CartaoWhatsapp({ corretorId, para }: { corretorId?: string; para: string }) {
  const q = useWhatsapp(corretorId);
  if (q.isLoading) return <Skeleton className="h-[74px] w-full rounded-xl" />;
  const estado = q.isError ? null : (q.data?.estado ?? null);
  const s = q.data;
  return (
    <Link to={para} aria-label={`Meu WhatsApp: ${estado ? INDICADOR[estado].rotulo : 'situação desconhecida'}`} className={cn('flex items-center gap-4 rounded-xl border p-4 transition-shadow hover:shadow-[var(--shadow-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', estado ? INDICADOR[estado].caixa : 'bg-muted/40')}>
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-card shadow-sm">
        <PontoWhatsapp estado={estado} />
      </span>
      <span className="min-w-0 flex-1" role="status">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-foreground">
          WhatsApp: {estado ? INDICADOR[estado].rotulo : 'sem resposta do servidor'}
          {estado && s?.modo === 'TESTE' && <Pill tom="aviso">Modo de teste</Pill>}
        </span>
        <span className="block text-sm text-muted-foreground">
          {!estado || !s ? 'A situação aparece assim que o servidor responder.' : estado === 'CONECTADO' ? `${INDICADOR.CONECTADO.descricao}${s.numero ? ` ${formatarTelefone(s.numero)}` : ''}` : estado === 'NAO_CONFIGURADO' ? 'Nenhum WhatsApp vinculado. Toque para conectar.' : `${INDICADOR[estado].descricao}${s.pendentes ? ` ${s.pendentes} mensagem(ns) na fila.` : ''}`}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}

/** Painel administrativo com mais de uma corretora: a situação de todas, com ou sem seleção no topo. */
export function WhatsappDasCorretoras() {
  const q = useQuery({ queryKey: ['whatsapp-corretoras'], queryFn: () => api.whatsappCorretoras(), refetchInterval: 15_000 });
  if (!q.data || q.data.length < 2) return null;
  return (
    <SecaoCard titulo="WhatsApp das corretoras">
      <ul className="divide-y">
        {q.data.map((c) => (
          <li key={c.corretorId}>
            <Link to={`/ver-como/${c.corretorId}/whatsapp`} className="-mx-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-2 py-2.5 hover:bg-accent/60">
              <span className="min-w-40 flex-1 truncate font-medium">{c.corretorNome}</span>
              <span className="min-w-0 truncate text-sm text-muted-foreground">{resumo(c)}</span>
              <SeloWhatsapp estado={q.isError ? null : c.estado} />
            </Link>
          </li>
        ))}
      </ul>
    </SecaoCard>
  );
}
