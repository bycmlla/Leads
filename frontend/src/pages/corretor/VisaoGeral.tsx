import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, ChevronRight, Inbox, MessageCircleMore, MessageCircleReply, UserCheck, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { CabecalhoPainel } from '@/components/common/CabecalhoPainel';
import { FiltroPeriodo, valorPeriodoInicial } from '@/components/common/FiltroPeriodo';
import { GraficoBarras, GraficoEvolucao } from '@/components/common/Graficos';
import { LinhaDoTempo } from '@/components/common/LinhaDoTempo';
import { SecaoCard } from '@/components/common/PageHeader';
import { StatCard } from '@/components/common/StatCard';
import { StatusAtendimento } from '@/components/common/StatusAtendimento';
import { AceiteAutomatico } from '@/components/corretor/AceiteAutomatico';
import { CartaoWhatsapp } from '@/components/whatsapp/IndicadorWhatsapp';
import { AceitosHoje } from '@/components/leads/AceitosHoje';
import { PainelLead } from '@/components/leads/PainelLead';
import { TabelaLeads } from '@/components/leads/TabelaLeads';
import { Button } from '@/components/ui/button';
import { useCorretorEscopo } from '@/hooks/useEscopo';
import { numero, primeiroNome, saudacao } from '@/lib/format';

function descricaoPeriodo(atual: number, anterior: number) {
  const base = `${numero(atual)} lead(s) no período`;
  if (!anterior) return base;
  const v = Math.round(((atual - anterior) / anterior) * 100);
  return `${base} · ${v > 0 ? '+' : ''}${v}% vs. período anterior`;
}

export function VisaoGeral() {
  const { usuario } = useAuth();
  const { corretorId, visualizando } = useCorretorEscopo();
  const [periodo, setPeriodo] = useState(valorPeriodoInicial('7dias'));
  const [params, setParams] = useSearchParams();
  const base = visualizando ? `/ver-como/${corretorId}` : '';
  const dash = useQuery({ queryKey: ['dashboard', corretorId, periodo.inicio, periodo.fim], queryFn: () => api.dashboard({ inicio: periodo.inicio, fim: periodo.fim }, corretorId) });
  const atend = useQuery({ queryKey: ['atendimentos', corretorId], queryFn: () => api.atendimentos(corretorId) });
  const corretores = useQuery({ queryKey: ['corretores'], queryFn: () => api.corretores(), enabled: visualizando });
  const nome = visualizando ? corretores.data?.find((c) => c.id === corretorId)?.nome : (usuario?.corretorNome ?? usuario?.nome);
  const ind = dash.data?.indicadores;

  return (
    <div className="space-y-6">
      <CabecalhoPainel
        categoria="Seu dia, suas oportunidades"
        titulo={<>{saudacao()}, {primeiroNome(nome) || 'corretora'}!</>}
        descricao="Seus clientes, oportunidades e próximos passos, reunidos em um só lugar."
      />

      <div className="grid gap-3 lg:grid-cols-2">
        <StatusAtendimento corretorId={corretorId} />
        <CartaoWhatsapp corretorId={corretorId} para={`${base}/whatsapp`} />
      </div>

      <AceiteAutomatico corretorId={corretorId} />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 2xl:grid-cols-6">
        <StatCard compacto titulo="Leads recebidos hoje" valor={numero(ind?.leadsHoje ?? 0)} icone={Inbox} carregando={dash.isLoading} destaque />
        <StatCard compacto titulo="Leads aceitos hoje" valor={numero(ind?.aceitosHoje ?? 0)} icone={UserCheck} carregando={dash.isLoading} />
        <StatCard compacto titulo="Mensagens enviadas" valor={numero(ind?.mensagensEnviadas ?? 0)} icone={MessageCircleMore} carregando={dash.isLoading} detalhe="no período" />
        <StatCard compacto titulo="Clientes que responderam" valor={numero(ind?.respostasRecebidas ?? 0)} icone={MessageCircleReply} carregando={dash.isLoading} detalhe="no período" />
        <StatCard compacto titulo="Em atendimento" valor={numero(ind?.emAtendimento ?? 0)} icone={Users} carregando={dash.isLoading} detalhe="clientes ativos" />
        <StatCard compacto titulo="Leads no mês" valor={numero(ind?.leadsMes ?? 0)} icone={CalendarCheck} carregando={dash.isLoading} />
      </div>

      <AceitosHoje atualizavel itens={dash.data?.leadsAceitosHoje} corretorId={corretorId} aoAbrir={(id) => setParams((p) => (p.set('lead', id), p))} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Seus resultados</h2>
        <div className="max-w-full overflow-x-auto">
          <FiltroPeriodo valor={periodo} aoMudar={setPeriodo} />
        </div>
      </div>

      {dash.error ? (
        <div className="card-surface">
          <ErroCarregar erro={dash.error} aoTentar={() => dash.refetch()} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <SecaoCard className="lg:col-span-3" titulo="Evolução dos leads" descricao={ind ? descricaoPeriodo(ind.leadsPeriodo, ind.leadsPeriodoAnterior) : undefined}>
            {dash.data ? <GraficoEvolucao serie={dash.data.serie} /> : <LinhasCarregando linhas={5} />}
          </SecaoCard>
          <SecaoCard className="lg:col-span-2" titulo="Por empreendimento" descricao="Interesse dos clientes no período">
            {dash.data ? dash.data.porEmpreendimento.length ? <GraficoBarras dados={dash.data.porEmpreendimento} /> : <Vazio titulo="Sem leads no período" /> : <LinhasCarregando linhas={4} />}
          </SecaoCard>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-5">
        <SecaoCard
          className="lg:col-span-3"
          titulo="Últimos clientes recebidos"
          acoes={
            <Button asChild variant="ghost" size="sm">
              <Link to={`${base}/clientes`}>
                Ver todos <ChevronRight />
              </Link>
            </Button>
          }
        >
          {dash.data ? (
            dash.data.ultimosLeads.length ? (
              <TabelaLeads leads={dash.data.ultimosLeads.slice(0, 6)} aoAbrir={(id) => setParams((p) => (p.set('lead', id), p))} compacta />
            ) : (
              <Vazio titulo="Nenhum cliente ainda" descricao="Assim que um lead chegar, ele aparecerá aqui." />
            )
          ) : (
            <LinhasCarregando />
          )}
        </SecaoCard>
        <SecaoCard
          className="lg:col-span-2"
          titulo="Histórico dos atendimentos"
          acoes={
            <Button asChild variant="ghost" size="sm">
              <Link to={`${base}/atendimentos`}>
                Ver tudo <ChevronRight />
              </Link>
            </Button>
          }
        >
          {atend.data ? atend.data.atividades.length ? <LinhaDoTempo itens={atend.data.atividades.slice(0, 7)} compacta /> : <Vazio titulo="Nada por aqui ainda" /> : <LinhasCarregando />}
        </SecaoCard>
      </div>
      <PainelLead leadId={params.get('lead')} aoFechar={() => setParams((p) => (p.delete('lead'), p))} />
    </div>
  );
}
