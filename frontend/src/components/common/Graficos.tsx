import { BarChart3, Table2 } from 'lucide-react';
import { useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { formatarDataCurta, numero } from '@/lib/format';
import type { PontoSerie } from '@/types';

const COR = { serie: 'var(--chart-1)', anterior: 'var(--chart-2)', grade: 'var(--chart-grid)', eixo: 'var(--chart-axis)', texto: 'var(--muted-foreground)' };
const rotuloDia = (d: string) => (d.includes('-') ? formatarDataCurta(d + 'T15:00:00Z') : d);

/** Alterna gráfico ↔ tabela (a tabela é a alternativa acessível de cada gráfico). */
export function AlternarTabela({ tabela, aoAlternar }: { tabela: boolean; aoAlternar: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={aoAlternar} aria-pressed={tabela} className="text-muted-foreground">
      {tabela ? <BarChart3 /> : <Table2 />}
      {tabela ? 'Ver gráfico' : 'Ver tabela'}
    </Button>
  );
}

function CaixaTooltip({ titulo, linhas }: { titulo: string; linhas: { cor: string; rotulo: string; valor: string; tracejado?: boolean }[] }) {
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-[var(--shadow-elevated)]">
      <p className="mb-1 font-medium text-foreground">{titulo}</p>
      {linhas.map((l) => (
        <p key={l.rotulo} className="flex items-center gap-2 text-muted-foreground">
          <span className="inline-block h-0.5 w-3" style={{ background: l.tracejado ? `repeating-linear-gradient(90deg, ${l.cor} 0 3px, transparent 3px 5px)` : l.cor }} aria-hidden />
          {l.rotulo}: <span className="tabular font-medium text-foreground">{l.valor}</span>
        </p>
      ))}
    </div>
  );
}

/** Evolução dos leads em vinho, comparada ao período anterior em dourado tracejado. */
export function GraficoEvolucao({ serie, comparar = true, altura = 260 }: { serie: PontoSerie[]; comparar?: boolean; altura?: number }) {
  const [tabela, setTabela] = useState(false);
  const total = serie.reduce((s, p) => s + p.leads, 0);
  const totalAnt = serie.reduce((s, p) => s + p.anterior, 0);
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground" aria-label="Legenda">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 rounded" style={{ background: COR.serie }} aria-hidden />
            Período selecionado <strong className="tabular font-semibold text-foreground">{numero(total)}</strong>
          </span>
          {comparar && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4" style={{ background: `repeating-linear-gradient(90deg, ${COR.anterior} 0 4px, transparent 4px 7px)` }} aria-hidden />
              Período anterior <strong className="tabular font-semibold text-foreground">{numero(totalAnt)}</strong>
            </span>
          )}
        </div>
        <AlternarTabela tabela={tabela} aoAlternar={() => setTabela((t) => !t)} />
      </div>
      {tabela ? (
        <TabelaSimples cabecalho={['Data', 'Leads', ...(comparar ? ['Período anterior'] : [])]} linhas={serie.map((p) => [rotuloDia(p.dia), p.leads, ...(comparar ? [p.anterior] : [])])} />
      ) : (
        <div style={{ height: altura }} className="-ml-3">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={serie} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="preenchimento-leads" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={COR.serie} stopOpacity={0.16} />
                  <stop offset="100%" stopColor={COR.serie} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={COR.grade} />
              <XAxis dataKey="dia" tickFormatter={rotuloDia} tickLine={false} axisLine={{ stroke: COR.eixo }} tick={{ fontSize: 12, fill: COR.texto }} minTickGap={18} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: COR.texto }} width={36} />
              <Tooltip
                cursor={{ stroke: COR.eixo, strokeWidth: 1 }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <CaixaTooltip
                      titulo={rotuloDia(String(label))}
                      linhas={[
                        { cor: COR.serie, rotulo: 'Leads', valor: numero(Number(payload.find((p) => p.dataKey === 'leads')?.value ?? 0)) },
                        ...(comparar ? [{ cor: COR.anterior, rotulo: 'Período anterior', valor: numero(Number(payload.find((p) => p.dataKey === 'anterior')?.value ?? 0)), tracejado: true }] : []),
                      ]}
                    />
                  ) : null
                }
              />
              {comparar && <Line type="monotone" dataKey="anterior" stroke={COR.anterior} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} isAnimationActive={false} />}
              <Area type="monotone" dataKey="leads" stroke={COR.serie} strokeWidth={2} fill="url(#preenchimento-leads)" dot={false} activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }} animationDuration={600} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

/** Barras horizontais em cor única (magnitude), ordenadas, com valor no fim da barra. */
export function GraficoBarras({ dados, maxItens = 6, rotuloValor = 'Leads' }: { dados: { nome: string; total: number }[]; maxItens?: number; rotuloValor?: string }) {
  const [tabela, setTabela] = useState(false);
  const ordenados = [...dados].sort((a, b) => b.total - a.total);
  const visiveis = ordenados.length > maxItens ? [...ordenados.slice(0, maxItens - 1), { nome: 'Outros', total: ordenados.slice(maxItens - 1).reduce((s, d) => s + d.total, 0) }] : ordenados;
  const altura = Math.max(120, visiveis.length * 40);
  return (
    <div>
      <div className="mb-2 flex justify-end">
        <AlternarTabela tabela={tabela} aoAlternar={() => setTabela((t) => !t)} />
      </div>
      {tabela ? (
        <TabelaSimples cabecalho={['Nome', rotuloValor]} linhas={ordenados.map((d) => [d.nome, d.total])} />
      ) : (
        <div style={{ height: altura }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={visiveis} layout="vertical" margin={{ top: 0, right: 36, left: 0, bottom: 0 }} barCategoryGap={10}>
              <XAxis type="number" hide allowDecimals={false} />
              <YAxis type="category" dataKey="nome" width={150} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: 'var(--foreground)' }} tickFormatter={(v: string) => (v.length > 22 ? v.slice(0, 21) + '…' : v)} />
              <Tooltip
                cursor={{ fill: 'rgba(196,154,96,0.09)' }}
                content={({ active, payload }) => (active && payload?.length ? <CaixaTooltip titulo={String(payload[0]!.payload.nome)} linhas={[{ cor: COR.serie, rotulo: rotuloValor, valor: numero(Number(payload[0]!.value)) }]} /> : null)}
              />
              <Bar dataKey="total" fill={COR.serie} radius={[0, 4, 4, 0]} maxBarSize={22} animationDuration={600}>
                <LabelList dataKey="total" position="right" className="tabular" style={{ fontSize: 12, fill: 'var(--foreground)', fontWeight: 600 }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export function TabelaSimples({ cabecalho, linhas }: { cabecalho: string[]; linhas: (string | number)[][] }) {
  return (
    <div className="max-h-72 overflow-auto rounded-lg border scroll-thin">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {cabecalho.map((c, i) => (
              <th key={c} className={`px-3 py-2 font-medium text-muted-foreground ${i ? 'text-right' : 'text-left'}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={i} className="border-t">
              {l.map((v, j) => (
                <td key={j} className={`px-3 py-2 ${j ? 'tabular text-right' : ''}`}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
