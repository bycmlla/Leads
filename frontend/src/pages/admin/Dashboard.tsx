import { useQuery } from '@tanstack/react-query';
import { Bot, CalendarCheck, Clock4, Eye, Hourglass, Inbox, MessageCircleMore, Plug, UserCheck, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { BotaoPausarRetomar } from '@/components/admin/PainelAutomacoes';
import { SemCorretor } from '@/components/admin/SemCorretor';
import { IconeWhatsapp } from '@/components/common/Acoes';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { CabecalhoPainel } from '@/components/common/CabecalhoPainel';
import { FiltroPeriodo, valorPeriodoInicial } from '@/components/common/FiltroPeriodo';
import { GraficoBarras, GraficoEvolucao } from '@/components/common/Graficos';
import { SecaoCard } from '@/components/common/PageHeader';
import { Pill } from '@/components/common/Pill';
import { SeloAutomacao, SeloConexao } from '@/components/common/Selos';
import { StatCard } from '@/components/common/StatCard';
import { DetalheWhatsapp, SeloWhatsapp, useWhatsapp, WhatsappDasCorretoras } from '@/components/whatsapp/IndicadorWhatsapp';
import { AceitosHoje } from '@/components/leads/AceitosHoje';
import { PainelLead } from '@/components/leads/PainelLead';
import { TabelaLeads } from '@/components/leads/TabelaLeads';
import { Button } from '@/components/ui/button';
import { ETAPA, SITUACAO } from '@/lib/rotulos';
import { formatarDuracao, numero, primeiroNome, saudacao, tempoRelativo } from '@/lib/format';

function CartaoStatus({ icone: I, titulo, children, detalhe }: { icone: typeof Bot | typeof IconeWhatsapp; titulo: string; children: React.ReactNode; detalhe?: React.ReactNode }) {
  return (
    <div className="card-surface flex items-start gap-3 p-4">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
        <I className="size-[18px]" />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{titulo}</p>
        <div className="mt-1">{children}</div>
        {detalhe && <p className="mt-1 truncate text-xs text-muted-foreground">{detalhe}</p>}
      </div>
    </div>
  );
}

export function DashboardAdmin() {
  const { usuario, corretorSelecionado: corretorId } = useAuth();
  const [periodo, setPeriodo] = useState(valorPeriodoInicial('7dias'));
  const [params, setParams] = useSearchParams();
  const op = useQuery({ queryKey: ['operacao', corretorId], queryFn: () => api.statusOperacao(corretorId!), enabled: !!corretorId, refetchInterval: 15_000 });
  const dash = useQuery({ queryKey: ['dashboard', corretorId, periodo.inicio, periodo.fim], queryFn: () => api.dashboard(periodo, corretorId!), enabled: !!corretorId });
  const corretores = useQuery({ queryKey: ['corretores'], queryFn: () => api.corretores() });
  const zap = useWhatsapp(corretorId ?? undefined, !!corretorId);
  const nomeCorretor = corretores.data?.find((c) => c.id === corretorId)?.nome;

  if (corretores.isSuccess && !corretores.data.length) return <SemCorretor />;
  const ind = dash.data?.indicadores;
  const s = op.data;

  return (
    <div className="space-y-6">
      <CabecalhoPainel
        categoria="Painel administrativo"
        titulo={<>{saudacao()}, {primeiroNome(usuario?.nome)}!</>}
        descricao={<>Acompanhe a operação de <strong className="font-medium text-navy">{nomeCorretor ?? '…'}</strong>.</>}
        acoes={corretorId && (
          <>
            <Button asChild variant="outline" size="lg" className="h-11">
              <Link to={`/ver-como/${corretorId}`}>
                <Eye /> Visualizar como corretor
              </Link>
            </Button>
            <BotaoPausarRetomar corretorId={corretorId} />
          </>
        )}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <CartaoStatus icone={Bot} titulo="Status geral da operação" detalhe={s ? `${s.mensagem}${s.foraDoHorario ? ' · fora do horário' : ''}` : undefined}>
          {s ? <Pill tom={SITUACAO[s.situacao].tom}>{s.situacao === 'FUNCIONANDO' ? 'Em funcionamento' : s.situacao === 'PAUSADO' ? 'Pausado' : 'Indisponível'}</Pill> : <LinhasCarregando linhas={1} />}
        </CartaoStatus>
        <CartaoStatus icone={Plug} titulo="Portal GO" detalhe={s?.portal ? `${s.portal.presenca === 'ONLINE' ? 'Online' : s.portal.presenca === 'OFFLINE' ? 'Offline' : 'Presença desconhecida'} · ${s.portal.detalhe}` : undefined}>
          {s?.portal ? <SeloConexao estado={s.portal.estado} /> : <LinhasCarregando linhas={1} />}
        </CartaoStatus>
        <CartaoStatus icone={IconeWhatsapp} titulo="WhatsApp" detalhe={<DetalheWhatsapp zap={zap} />}>
          {zap.isLoading || !corretorId ? <LinhasCarregando linhas={1} /> : (
            <Link to={`/ver-como/${corretorId}/whatsapp`} className="hover:underline">
              <SeloWhatsapp estado={zap.isError ? null : zap.data?.estado} />
            </Link>
          )}
        </CartaoStatus>
        <CartaoStatus icone={Clock4} titulo="Robô" detalhe={s?.robo ? `Último heartbeat ${tempoRelativo(s.robo.ultimoHeartbeatEm)} · atualizado ${tempoRelativo(s.ultimaAtualizacao)}` : undefined}>
          {s?.robo ? <SeloAutomacao estado={s.robo.estado} /> : <LinhasCarregando linhas={1} />}
        </CartaoStatus>
      </div>

      <WhatsappDasCorretoras />

      <AceitosHoje itens={dash.data?.leadsAceitosHoje} corretorId={corretorId ?? undefined} aoAbrir={(id) => setParams((p) => (p.set('lead', id), p))} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Indicadores</h2>
        <div className="max-w-full overflow-x-auto">
          <FiltroPeriodo valor={periodo} aoMudar={setPeriodo} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4 2xl:grid-cols-7">
        <StatCard titulo="Recebidos hoje" valor={numero(ind?.leadsHoje ?? 0)} icone={Inbox} carregando={dash.isLoading} destaque />
        <StatCard titulo="Aceitos hoje" valor={numero(ind?.aceitosHoje ?? 0)} icone={UserCheck} carregando={dash.isLoading} />
        <StatCard titulo="Aguardando contato" valor={numero(ind?.aguardandoContato ?? 0)} icone={Hourglass} carregando={dash.isLoading} />
        <StatCard titulo="Em atendimento" valor={numero(ind?.emAtendimento ?? 0)} icone={Users} carregando={dash.isLoading} />
        <StatCard titulo="Mensagens enviadas" valor={numero(ind?.mensagensEnviadas ?? 0)} icone={MessageCircleMore} carregando={dash.isLoading} detalhe="no período" />
        <StatCard titulo="Tempo médio de aceite" valor={formatarDuracao(ind?.tempoMedioAceiteSeg)} icone={Clock4} carregando={dash.isLoading} />
        <StatCard titulo="Leads no mês" valor={numero(ind?.leadsMes ?? 0)} icone={CalendarCheck} carregando={dash.isLoading} />
      </div>

      {dash.error ? (
        <div className="card-surface">
          <ErroCarregar erro={dash.error} aoTentar={() => dash.refetch()} />
        </div>
      ) : (
        <>
          <SecaoCard titulo="Evolução dos leads recebidos" descricao={ind ? `${numero(ind.leadsPeriodo)} lead(s) no período · ${numero(ind.leadsPeriodoAnterior)} no período anterior` : undefined}>
            {dash.data ? <GraficoEvolucao serie={dash.data.serie} /> : <LinhasCarregando linhas={5} />}
          </SecaoCard>
          <div className="grid gap-4 lg:grid-cols-2">
            <SecaoCard titulo="Distribuição por empreendimento">
              {dash.data ? dash.data.porEmpreendimento.length ? <GraficoBarras dados={dash.data.porEmpreendimento} /> : <Vazio titulo="Sem leads no período" /> : <LinhasCarregando linhas={4} />}
            </SecaoCard>
            <SecaoCard titulo="Distribuição por situação de atendimento">
              {dash.data ? dash.data.porEtapa.length ? <GraficoBarras dados={dash.data.porEtapa.map((e) => ({ nome: ETAPA[e.etapa].rotulo, total: e.total }))} maxItens={9} rotuloValor="Clientes" /> : <Vazio titulo="Sem leads no período" /> : <LinhasCarregando linhas={4} />}
            </SecaoCard>
          </div>
        </>
      )}

      <SecaoCard titulo="Últimos leads recebidos">
        {dash.data ? dash.data.ultimosLeads.length ? <TabelaLeads leads={dash.data.ultimosLeads} aoAbrir={(id) => setParams((p) => (p.set('lead', id), p))} /> : <Vazio titulo="Nenhum lead ainda" /> : <LinhasCarregando />}
      </SecaoCard>
      <PainelLead leadId={params.get('lead')} aoFechar={() => setParams((p) => (p.delete('lead'), p))} />
    </div>
  );
}
