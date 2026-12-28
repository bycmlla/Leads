/**
 * Leituras do painel: dashboard, situação da operação, painel de automações, diagnóstico,
 * monitoramento, histórico, logs técnicos e notificações. Formatos = frontend/src/types.ts.
 */
import { getPrisma } from '../db/client';
import { AUTOMACOES, avisoNaoValidado, motivoBloqueio, type ChaveAutomacao } from '../automacao/catalogo';
import { gerenciador } from '../automacao/manager';
import { AMBIENTE } from '../servidor/ambiente';
import type { UsuarioSessao } from '../servidor/autenticacao';
import { aceitosHoje as listarAceitosHoje } from './aceites';
import { conexoesDoCorretor } from './integracoes';
import { INCLUIR_RESUMO, paraApi } from './leads';
import { NOME_PROVEDOR } from '../whatsapp/provedores';
import { diaLocal, diasEntre, inicioDoDia, partes, somarDias } from './tempo';

const db = () => getPrisma();
const fusoDe = async (corretorId: string) => (await db().corretor.findUnique({ where: { id: corretorId }, select: { fusoHorario: true } }))?.fusoHorario ?? AMBIENTE.fusoPadrao;

// ----------------------------------------------------------------------------- dashboard

/**
 * Marco de "zerar" o contador de leads recebidos hoje (preferencias.contadorLeadsDesde). Nada é apagado:
 * o indicador só passa a contar os leads que chegaram depois dele.
 */
export async function contadorLeadsDesde(corretorId: string): Promise<Date | null> {
  const c = await db().configuracaoCorretor.findUnique({ where: { corretorId }, select: { preferencias: true } });
  const v = (c?.preferencias as { contadorLeadsDesde?: unknown } | null)?.contadorLeadsDesde;
  const d = typeof v === 'string' ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

export async function dashboard(corretorId: string, inicio: string, fim: string) {
  const fuso = await fusoDe(corretorId);
  const dias = diasEntre(inicio, fim);
  const antInicio = somarDias(inicio, -dias.length);
  const antFim = somarDias(inicio, -1);
  const hoje = diaLocal(new Date(), fuso);
  const mes = hoje.slice(0, 7);
  const desde = new Date(Math.min(inicioDoDia(antInicio, fuso).getTime(), inicioDoDia(`${mes}-01`, fuso).getTime()));

  const [janela, aguardando, emAtendimento, ultimos, leadsAceitosHoje, responderam, zeradoEm] = await Promise.all([
    db().lead.findMany({
      where: { corretorId, detectadoEm: { gte: desde } },
      select: { detectadoEm: true, aceitoEm: true, etapa: true, empreendimento: { select: { nome: true } }, empreendimentoTexto: true, mensagens: INCLUIR_RESUMO.mensagens },
    }),
    db().lead.count({ where: { corretorId, etapa: { in: ['NOVO', 'AGUARDANDO_CONTATO'] }, status: { not: 'DESCARTADO' } } }),
    db().lead.count({ where: { corretorId, etapa: { in: ['CONTATADO', 'EM_ATENDIMENTO', 'VISITA_AGENDADA', 'EM_NEGOCIACAO'] }, status: { not: 'DESCARTADO' } } }),
    db().lead.findMany({ where: { corretorId }, include: INCLUIR_RESUMO, orderBy: { detectadoEm: 'desc' }, take: 8 }),
    listarAceitosHoje(corretorId, fuso),
    db().mensagemWhatsapp.findMany({ where: { corretorId, direcao: 'ENTRADA', recebidaEm: { gte: inicioDoDia(inicio, fuso), lt: inicioDoDia(somarDias(fim, 1), fuso) } }, distinct: ['telefone'], select: { telefone: true } }),
    contadorLeadsDesde(corretorId),
  ]);
  const dia = (d: Date) => diaLocal(d, fuso);
  const noPeriodo = janela.filter((l) => dia(l.detectadoEm) >= inicio && dia(l.detectadoEm) <= fim);
  const anteriores = janela.filter((l) => dia(l.detectadoEm) >= antInicio && dia(l.detectadoEm) <= antFim);
  const reacoes = noPeriodo.filter((l) => l.aceitoEm).map((l) => Math.max(0, (l.aceitoEm!.getTime() - l.detectadoEm.getTime()) / 1000));

  let serie: { dia: string; leads: number; anterior: number }[];
  if (dias.length === 1) {
    const hora = (d: Date) => partes(d, fuso).hora;
    serie = Array.from({ length: 24 }, (_, h) => ({
      dia: `${String(h).padStart(2, '0')}h`,
      leads: noPeriodo.filter((l) => hora(l.detectadoEm) === h).length,
      anterior: anteriores.filter((l) => hora(l.detectadoEm) === h).length,
    })).filter((p, i) => i >= 6 || p.leads || p.anterior);
  } else {
    serie = dias.map((d, i) => ({ dia: d, leads: noPeriodo.filter((l) => dia(l.detectadoEm) === d).length, anterior: anteriores.filter((l) => dia(l.detectadoEm) === somarDias(antInicio, i)).length }));
  }
  const porEmp = new Map<string, number>();
  const porEtapa = new Map<string, number>();
  for (const l of noPeriodo) {
    const n = l.empreendimento?.nome ?? l.empreendimentoTexto ?? 'Não identificado';
    porEmp.set(n, (porEmp.get(n) ?? 0) + 1);
    porEtapa.set(l.etapa, (porEtapa.get(l.etapa) ?? 0) + 1);
  }
  return {
    indicadores: {
      leadsHoje: janela.filter((l) => dia(l.detectadoEm) === hoje && (!zeradoEm || l.detectadoEm >= zeradoEm)).length,
      aceitosHoje: leadsAceitosHoje.length,
      aguardandoContato: aguardando,
      emAtendimento,
      mensagensEnviadas: noPeriodo.filter((l) => ['ENVIADA', 'ENTREGUE', 'LIDA', 'RECEBIDA'].includes(l.mensagens[0]?.status ?? '')).length,
      respostasRecebidas: responderam.length,
      tempoMedioAceiteSeg: reacoes.length ? Math.round(reacoes.reduce((a, b) => a + b, 0) / reacoes.length) : null,
      leadsMes: janela.filter((l) => dia(l.detectadoEm).startsWith(mes)).length,
      leadsPeriodo: noPeriodo.length,
      leadsPeriodoAnterior: anteriores.length,
    },
    serie,
    porEmpreendimento: [...porEmp].map(([nome, total]) => ({ nome, total })).sort((a, b) => b.total - a.total),
    porEtapa: [...porEtapa].map(([etapa, total]) => ({ etapa, total })),
    ultimosLeads: ultimos.map(paraApi),
    leadsAceitosHoje,
  };
}

// ----------------------------------------------------------------------------- situação da operação

export async function situacaoAtendimento(corretorId: string) {
  const [s, mon] = await Promise.all([gerenciador.situacao(corretorId), db().automacaoCorretor.findUnique({ where: { corretorId_chave: { corretorId, chave: 'monitoramento_portal' } } })]);
  type Sit = 'FUNCIONANDO' | 'PAUSADO' | 'INDISPONIVEL';
  let r: { situacao: Sit; mensagem: string };
  if (!s.operacaoAtiva) r = { situacao: 'PAUSADO', mensagem: 'Atendimento automático pausado pela equipe de suporte.' };
  else if (s.motivoPausa) r = { situacao: 'PAUSADO', mensagem: s.foraDoHorario ? 'Fora do horário de funcionamento programado.' : s.motivoPausa };
  else if (!mon?.habilitada) r = { situacao: 'PAUSADO', mensagem: 'Monitoramento do portal desligado.' };
  else if (mon.estado === 'ATIVO') r = { situacao: 'FUNCIONANDO', mensagem: 'Recebendo e atendendo novos leads automaticamente.' };
  else if (mon.estado === 'INICIANDO') r = { situacao: 'PAUSADO', mensagem: 'Iniciando o atendimento automático…' };
  else r = { situacao: 'INDISPONIVEL', mensagem: mon.estado === 'AGUARDANDO_CONFIGURACAO' ? 'Aguardando configuração pela equipe de suporte.' : 'Reconectando ao Portal GO.' };
  return { ...r, s, mon };
}

export async function statusOperacao(corretorId: string, usuario: UsuarioSessao) {
  const [{ situacao, mensagem, s, mon }, robo] = await Promise.all([situacaoAtendimento(corretorId), db().estadoRobo.findUnique({ where: { corretorId } })]);
  const base = { corretorId, situacao, mensagem, ultimaAtualizacao: (robo?.ultimoHeartbeatEm ?? mon?.atualizadoEm ?? null)?.toISOString() ?? null };
  if (usuario.papel !== 'ADMIN') return base;
  const c = await conexoesDoCorretor(corretorId);
  return {
    ...base,
    operacaoAtiva: s.operacaoAtiva,
    foraDoHorario: s.foraDoHorario,
    pausadaAte: s.pausadaAte,
    portal: { estado: c.portal.estado, presenca: c.portal.presenca, detalhe: c.portal.detalhe },
    whatsapp: { estado: c.whatsapp.estado, numero: c.whatsapp.numero, detalhe: c.whatsapp.detalhe },
    robo: { estado: (mon?.estado ?? 'DESLIGADO') as never, ultimoHeartbeatEm: robo?.ultimoHeartbeatEm?.toISOString() ?? null, instancia: robo?.instanciaId ?? null, detalhe: mon?.detalhe ?? 'Monitoramento desligado.' },
  };
}

// ----------------------------------------------------------------------------- painel de automações

export async function painelAutomacoes(corretorId: string) {
  await gerenciador.gravarEstados(corretorId);
  const [s, linhas, robo] = await Promise.all([gerenciador.situacao(corretorId), db().automacaoCorretor.findMany({ where: { corretorId } }), db().estadoRobo.findUnique({ where: { corretorId } })]);
  const por = new Map(linhas.map((l) => [l.chave, l]));
  return {
    corretorId,
    operacaoAtiva: s.operacaoAtiva,
    pausadaAte: s.pausadaAte,
    foraDoHorario: s.foraDoHorario,
    ultimoHeartbeatEm: robo?.ultimoHeartbeatEm?.toISOString() ?? null,
    instancia: robo?.instanciaId ?? null,
    automacoes: AUTOMACOES.map((d) => {
      const l = por.get(d.chave);
      const bloqueio = motivoBloqueio(d.chave);
      const aviso = avisoNaoValidado(d.chave);
      return {
        chave: d.chave,
        nome: d.nome,
        descricao: d.descricao,
        habilitada: !!l?.habilitada,
        estado: (l?.estado ?? 'DESLIGADO') as never,
        detalheEstado: [l?.detalhe ?? 'Desligada.', aviso].filter(Boolean).join(' '),
        implementada: !bloqueio,
        motivoBloqueio: bloqueio,
        testavel: d.testavel,
        ultimaExecucaoEm: l?.ultimaExecucaoEm?.toISOString() ?? null,
        ultimoSucessoEm: l?.ultimoSucessoEm?.toISOString() ?? null,
        ultimoErroEm: l?.ultimoErroEm?.toISOString() ?? null,
        ultimoErro: l?.ultimoErro ?? null,
      };
    }),
  };
}

export async function diagnostico(corretorId: string) {
  type Item = { nome: string; ok: boolean; nivel: 'OK' | 'AVISO' | 'ERRO'; detalhe: string };
  const itens: Item[] = [];
  const t0 = Date.now();
  try {
    await db().$queryRaw`SELECT 1`;
    itens.push({ nome: 'Banco de dados', ok: true, nivel: 'OK', detalhe: `PostgreSQL respondeu em ${Date.now() - t0} ms.` });
  } catch {
    itens.push({ nome: 'Banco de dados', ok: false, nivel: 'ERRO', detalhe: 'PostgreSQL não respondeu.' });
  }
  itens.push(
    AMBIENTE.automacoesNesteProcesso
      ? { nome: 'Gerenciador de automações', ok: true, nivel: 'OK', detalhe: `Ativo nesta instância (${AMBIENTE.instancia}); ${gerenciador.sessoesAtivas} sessão(ões) do portal abertas.` }
      : { nome: 'Gerenciador de automações', ok: false, nivel: 'AVISO', detalhe: 'Desativado neste servidor (AUTOMACOES_ATIVAS=false).' },
  );
  const [c, s, robo, aprovados, modelos] = await Promise.all([
    conexoesDoCorretor(corretorId),
    gerenciador.situacao(corretorId),
    db().estadoRobo.findUnique({ where: { corretorId } }),
    db().empreendimento.count({ where: { statusRevisao: 'APROVADO', ativo: true } }),
    db().modeloWhatsapp.count({ where: { corretorId, ativo: true } }),
  ]);
  const nivel = (ok: boolean, erro = false): Item['nivel'] => (ok ? 'OK' : erro ? 'ERRO' : 'AVISO');
  itens.push({ nome: 'Portal GO', ok: c.portal.estado === 'CONECTADO', nivel: nivel(c.portal.estado === 'CONECTADO', c.portal.estado === 'ERRO'), detalhe: c.portal.detalhe });
  itens.push({ nome: c.whatsapp.provedor === 'assistido' ? 'WhatsApp (envio assistido)' : c.whatsapp.provedor === 'baileys' ? 'WhatsApp da corretora' : `WhatsApp (API oficial, ${NOME_PROVEDOR[c.whatsapp.provedor]})`, ok: c.whatsapp.estado === 'CONECTADO', nivel: nivel(c.whatsapp.estado === 'CONECTADO', c.whatsapp.estado === 'ERRO'), detalhe: c.whatsapp.detalhe });
  itens.push({ nome: 'Telegram', ok: c.telegram.estado === 'CONECTADO', nivel: nivel(c.telegram.estado === 'CONECTADO', c.telegram.estado === 'ERRO'), detalhe: c.telegram.detalhe });
  itens.push({ nome: 'Operação', ok: !s.motivoPausa, nivel: nivel(!s.motivoPausa), detalhe: s.motivoPausa ?? 'Operação ativa e dentro do horário.' });
  const idade = robo?.ultimoHeartbeatEm ? Math.round((Date.now() - robo.ultimoHeartbeatEm.getTime()) / 1000) : null;
  itens.push({ nome: 'Heartbeat do robô', ok: idade !== null && idade < 120, nivel: idade === null ? 'AVISO' : idade < 120 ? 'OK' : 'ERRO', detalhe: idade === null ? 'Nenhum sinal registrado ainda.' : `Último sinal há ${idade} s.` });
  itens.push({ nome: 'Empreendimentos aprovados', ok: aprovados > 0, nivel: nivel(aprovados > 0), detalhe: `${aprovados} empreendimento(s) com informações aprovadas para mensagens.` });
  itens.push({ nome: 'Modelos de mensagem', ok: modelos > 0, nivel: nivel(modelos > 0), detalhe: `${modelos} modelo(s) ativo(s).` });
  itens.push({
    nome: 'Travas de segurança',
    ok: true,
    nivel: 'OK',
    detalhe: `Ações reais no portal: ${AMBIENTE.portalAcoesReais ? 'LIBERADAS' : 'bloqueadas'} · Envio real de WhatsApp: ${AMBIENTE.whatsappEnvioReal ? 'LIBERADO' : 'bloqueado'} · Modo: ${c.whatsapp.modo === 'PRODUCAO' ? 'PRODUÇÃO' : 'teste (nada sai sozinho para clientes)'}.`,
  });
  return itens;
}

// ----------------------------------------------------------------------------- monitoramento / sistema

export async function monitoramento() {
  const corretores = await db().corretor.findMany({ orderBy: { nome: 'asc' }, include: { estadoRobo: true } });
  const desde = new Date(Date.now() - 30 * 60_000);
  return Promise.all(
    corretores.map(async (c) => {
      const [mon, hbs] = await Promise.all([
        db().automacaoCorretor.findUnique({ where: { corretorId_chave: { corretorId: c.id, chave: 'monitoramento_portal' } } }),
        db().heartbeatRobo.findMany({ where: { corretorId: c.id, registradoEm: { gte: desde } }, orderBy: { registradoEm: 'asc' }, take: 40 }),
      ]);
      const r = c.estadoRobo;
      const ultimo = hbs.at(-1);
      return {
        corretorId: c.id,
        corretorNome: c.nome,
        estadoRobo: (mon?.estado ?? 'DESLIGADO') as never,
        detalhe: mon?.detalhe ?? 'Monitoramento desligado.',
        instancia: r?.instanciaId ?? null,
        ultimoHeartbeatEm: r?.ultimoHeartbeatEm?.toISOString() ?? null,
        iniciadoEm: r?.iniciadoEm?.toISOString() ?? null,
        memoriaMb: ultimo?.memoriaMb ?? null,
        memoriaLimiteMb: (ultimo?.metricas as { memoria?: { limiteMb?: number | null } | null } | null)?.memoria?.limiteMb ?? null,
        reinicios: r?.reinicios ?? 0,
        ultimoErro: r?.ultimoErroResumo ?? mon?.ultimoErro ?? null,
        heartbeats: hbs.map((h) => ({ em: h.registradoEm.toISOString(), ok: h.status !== 'ERRO' })),
      };
    }),
  );
}

export async function sistema() {
  let bancoConectado = true;
  try {
    await db().$queryRaw`SELECT 1`;
  } catch {
    bancoConectado = false;
  }
  return {
    versao: AMBIENTE.versao,
    ambiente: AMBIENTE.nome,
    instancia: AMBIENTE.instancia,
    iniciadoEm: AMBIENTE.iniciadoEm.toISOString(),
    bancoConectado,
    acoesReaisPortal: AMBIENTE.portalAcoesReais,
    envioRealWhatsapp: AMBIENTE.whatsappEnvioReal,
    armazenamentoBooks: AMBIENTE.storageDir,
    fusoPadrao: AMBIENTE.fusoPadrao,
  };
}

// ----------------------------------------------------------------------------- histórico / logs

export async function atividades(u: UsuarioSessao, f: { corretorId?: string; tipo?: string; gravidade?: string; inicio?: string; fim?: string; tecnico?: boolean; limite?: number }) {
  const where: Record<string, unknown> = {};
  if (u.papel === 'CORRETOR') Object.assign(where, { corretorId: u.corretorId, tecnico: false });
  else {
    if (f.corretorId) where.OR = [{ corretorId: f.corretorId }, { corretorId: null }];
    if (!f.tecnico) where.tecnico = false;
  }
  if (f.tipo) where.tipo = f.tipo;
  if (f.gravidade) where.gravidade = f.gravidade;
  const fuso = u.fusoHorario || AMBIENTE.fusoPadrao;
  if (f.inicio || f.fim) where.ocorridoEm = { ...(f.inicio ? { gte: inicioDoDia(f.inicio, fuso) } : {}), ...(f.fim ? { lt: inicioDoDia(somarDias(f.fim, 1), fuso) } : {}) };
  const xs = await db().atividade.findMany({ where, orderBy: { ocorridoEm: 'desc' }, take: Math.min(Math.max(f.limite ?? 200, 1), 500) });
  return xs.map((a) => ({
    id: a.id,
    corretorId: a.corretorId,
    tipo: a.tipo,
    titulo: a.titulo,
    descricao: a.descricao,
    gravidade: a.gravidade as 'INFO',
    origem: a.origem as 'SISTEMA',
    usuario: a.usuarioNome,
    tecnico: a.tecnico,
    ocorridoEm: a.ocorridoEm.toISOString(),
  }));
}

export async function logsTecnicos(f: { corretorId?: string; nivel?: string; busca?: string }) {
  const busca = f.busca?.trim();
  const porCorretor = f.corretorId ? { corretorId: f.corretorId } : {};
  const [ocorrencias, auditoria, falhasHb, corretores] = await Promise.all([
    !f.nivel || ['DEBUG', 'INFO', 'AVISO', 'ERRO', 'CRITICO'].includes(f.nivel)
      ? db().ocorrencia.findMany({ where: { ...porCorretor, ...(f.nivel ? { severidade: f.nivel as 'ERRO' } : {}), ...(busca ? { mensagem: { contains: busca, mode: 'insensitive' as const } } : {}) }, orderBy: { ultimaOcorrenciaEm: 'desc' }, take: 200 })
      : [],
    !f.nivel || f.nivel === 'INFO'
      ? db().logAuditoria.findMany({ where: { ...porCorretor, ...(busca ? { OR: [{ acao: { contains: busca, mode: 'insensitive' as const } }, { entidade: { contains: busca, mode: 'insensitive' as const } }] } : {}) }, orderBy: { ocorridoEm: 'desc' }, take: 150, include: { usuario: { select: { nome: true } } } })
      : [],
    !f.nivel || f.nivel === 'ERRO' ? db().heartbeatRobo.findMany({ where: { ...porCorretor, status: 'ERRO' }, orderBy: { registradoEm: 'desc' }, take: 50 }) : [],
    db().corretor.findMany({ select: { id: true, nome: true } }),
  ]);
  const nome = new Map(corretores.map((c) => [c.id, c.nome]));
  const r = [
    ...ocorrencias.map((o) => ({
      id: `oc-${o.id}`,
      origem: 'OCORRENCIA' as const,
      nivel: o.severidade,
      categoria: o.categoria,
      mensagem: o.codigo ? `[${o.codigo}] ${o.mensagem}` : o.mensagem,
      detalhes: o.detalhes && Object.keys(o.detalhes as object).length ? JSON.stringify(o.detalhes, null, 2) : null,
      corretorNome: o.corretorId ? (nome.get(o.corretorId) ?? null) : null,
      quantidade: o.quantidade,
      ocorridoEm: o.ultimaOcorrenciaEm.toISOString(),
    })),
    ...auditoria.map((a) => ({
      id: `au-${a.id}`,
      origem: 'AUDITORIA' as const,
      nivel: 'INFO' as const,
      categoria: a.entidade,
      mensagem: `${a.acao}${a.usuario ? ` — por ${a.usuario.nome}` : ''}`,
      detalhes: a.antes || a.depois ? JSON.stringify({ antes: a.antes, depois: a.depois }, null, 2) : null,
      corretorNome: a.corretorId ? (nome.get(a.corretorId) ?? null) : null,
      quantidade: 1,
      ocorridoEm: a.ocorridoEm.toISOString(),
    })),
    ...falhasHb
      .filter((h) => !busca || 'heartbeat'.includes(busca.toLowerCase()))
      .map((h) => ({ id: `hb-${h.id}`, origem: 'HEARTBEAT' as const, nivel: 'ERRO' as const, categoria: 'ROBO', mensagem: 'Heartbeat com estado de erro', detalhes: JSON.stringify(h.metricas), corretorNome: nome.get(h.corretorId) ?? null, quantidade: 1, ocorridoEm: h.registradoEm.toISOString() })),
  ];
  return r.sort((a, b) => b.ocorridoEm.localeCompare(a.ocorridoEm)).slice(0, 300);
}

// ----------------------------------------------------------------------------- notificações

export async function notificacoes(u: UsuarioSessao) {
  const xs = await db().notificacao.findMany({ where: u.papel === 'CORRETOR' ? { corretorId: u.corretorId! } : {}, orderBy: { criadoEm: 'desc' }, take: 30 });
  return xs.map((n) => ({
    id: n.id,
    titulo: n.titulo,
    mensagem: n.mensagem,
    gravidade: (n.tipo === 'NOVO_LEAD' || n.tipo === 'LEAD_ACEITO' ? 'SUCESSO' : n.severidade === 'CRITICO' || n.severidade === 'ERRO' ? 'ERRO' : n.severidade === 'AVISO' ? 'AVISO' : 'INFO') as 'INFO',
    lida: !!n.lidaEm,
    criadaEm: n.criadoEm.toISOString(),
    link: null,
  }));
}

export async function marcarLidas(u: UsuarioSessao, ids?: string[]) {
  await db().notificacao.updateMany({
    where: { ...(u.papel === 'CORRETOR' ? { corretorId: u.corretorId! } : {}), ...(ids?.length ? { id: { in: ids } } : {}), lidaEm: null },
    data: { lidaEm: new Date(), status: 'LIDA' },
  });
}

export const chaveValida = (c: string): c is ChaveAutomacao => AUTOMACOES.some((a) => a.chave === c);
