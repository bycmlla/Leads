import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from 'lucide-react';
import { BotaoWhatsapp } from '@/components/common/Acoes';
import { Pill } from '@/components/common/Pill';
import { SeloEtapa, SeloMensagem } from '@/components/common/Selos';
import { Button } from '@/components/ui/button';
import { formatarData, formatarHora, formatarTelefone, iniciais } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FiltroLeads, Lead } from '@/types';

type Ordem = Pick<FiltroLeads, 'ordenar' | 'direcao'>;

function Cabecalho({ rotulo, campo, ordem, aoOrdenar, className }: { rotulo: string; campo?: FiltroLeads['ordenar']; ordem?: Ordem; aoOrdenar?: (o: Ordem) => void; className?: string }) {
  if (!campo || !aoOrdenar) return <th className={cn('px-3 py-2.5 text-left text-xs font-medium text-muted-foreground', className)}>{rotulo}</th>;
  const ativo = ordem?.ordenar === campo;
  const I = !ativo ? ArrowUpDown : ordem?.direcao === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={cn('px-3 py-2.5 text-left text-xs font-medium text-muted-foreground', className)} aria-sort={ativo ? (ordem?.direcao === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => aoOrdenar({ ordenar: campo, direcao: ativo && ordem?.direcao === 'desc' ? 'asc' : 'desc' })}>
        {rotulo} <I className="size-3.5" />
      </button>
    </th>
  );
}

/** Tabela de leads (desktop) e lista em cartões (celular). */
export function TabelaLeads({ leads, aoAbrir, ordem, aoOrdenar, compacta }: { leads: Lead[]; aoAbrir: (id: string) => void; ordem?: Ordem; aoOrdenar?: (o: Ordem) => void; compacta?: boolean }) {
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead className="border-b">
            <tr>
              <Cabecalho rotulo="Cliente" campo="nome" ordem={ordem} aoOrdenar={aoOrdenar} />
              <Cabecalho rotulo="Telefone" />
              <Cabecalho rotulo="Empreendimento" campo="empreendimentoNome" ordem={ordem} aoOrdenar={aoOrdenar} />
              <Cabecalho rotulo="Recebido" campo="recebidoEm" ordem={ordem} aoOrdenar={aoOrdenar} />
              {!compacta && <Cabecalho rotulo="Aceite" />}
              <Cabecalho rotulo="Situação" campo="etapa" ordem={ordem} aoOrdenar={aoOrdenar} />
              <Cabecalho rotulo="Mensagem" />
              <th className="px-3 py-2.5 text-right text-xs font-medium text-muted-foreground">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {leads.map((l) => (
              <tr key={l.id} className="group cursor-pointer border-b transition-colors last:border-0 hover:bg-accent/40" onClick={() => aoAbrir(l.id)}>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-primary">{iniciais(l.nome)}</span>
                    <div className="min-w-0">
                      <p className="max-w-48 truncate font-medium text-foreground">{l.nome ?? 'Sem nome'}</p>
                      <p className="text-xs text-muted-foreground">{l.origem ?? '—'}</p>
                    </div>
                  </div>
                </td>
                <td className="tabular whitespace-nowrap px-3 py-3 text-muted-foreground">{formatarTelefone(l.telefone)}</td>
                <td className="max-w-44 truncate px-3 py-3">{l.empreendimentoNome ?? <span className="text-muted-foreground">Não identificado</span>}</td>
                <td className="tabular whitespace-nowrap px-3 py-3">
                  <p>{formatarData(l.recebidoEm)}</p>
                  <p className="text-xs text-muted-foreground">{formatarHora(l.recebidoEm)}</p>
                </td>
                {!compacta && <td className="tabular whitespace-nowrap px-3 py-3 text-muted-foreground">{l.aceitoEm ? formatarHora(l.aceitoEm) : '—'}</td>}
                <td className="px-3 py-3">
                  <SeloEtapa etapa={l.etapa} />
                </td>
                <td className="px-3 py-3">
                  {l.respostas > 0 ? <Pill tom="sucesso">Cliente respondeu</Pill> : <SeloMensagem status={l.statusMensagem} />}
                </td>
                <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-end gap-1.5">
                    <BotaoWhatsapp telefone={l.telefone} />
                    <Button variant="ghost" size="sm" onClick={() => aoAbrir(l.id)}>
                      Detalhes <ChevronRight />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y md:hidden">
        {leads.map((l) => (
          <li key={l.id}>
            <button type="button" onClick={() => aoAbrir(l.id)} className="flex w-full items-start gap-3 py-3 text-left">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-sm font-semibold text-primary">{iniciais(l.nome)}</span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{l.nome ?? 'Sem nome'}</span>
                  <span className="tabular shrink-0 text-xs text-muted-foreground">
                    {formatarData(l.recebidoEm).slice(0, 5)} · {formatarHora(l.recebidoEm)}
                  </span>
                </span>
                <span className="block truncate text-sm text-muted-foreground">{l.empreendimentoNome ?? 'Empreendimento não identificado'}</span>
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  <SeloEtapa etapa={l.etapa} />
                  {l.respostas > 0 ? <Pill tom="sucesso">Cliente respondeu</Pill> : <SeloMensagem status={l.statusMensagem} />}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
