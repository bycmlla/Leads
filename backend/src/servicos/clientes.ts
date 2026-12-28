/** Operações da corretora sobre os clientes: busca, cadastro manual, etapa, observações, retornos e contatos. */
import { getPrisma } from '../db/client';
import { normalizarEmail, normalizarTelefone } from '../db/normalize';
import type { Prisma } from '../generated/prisma/client';
import type { EtapaAtendimento } from '../generated/prisma/enums';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { invalido, naoEncontrado } from '../servidor/http';
import { registrarAtividade } from './atividades';
import { detalheLead, INCLUIR_RESUMO, paraApi, registrarInteracao } from './leads';
import { atividades } from './painel';
import type { UsuarioSessao } from '../servidor/autenticacao';
import { inicioDoDia, somarDias } from './tempo';

type Ator = { id: string; nome: string };

export const ETAPAS: Record<EtapaAtendimento, string> = {
  NOVO: 'Novo',
  AGUARDANDO_CONTATO: 'Aguardando contato',
  CONTATADO: 'Contatado',
  EM_ATENDIMENTO: 'Em atendimento',
  VISITA_AGENDADA: 'Visita agendada',
  EM_NEGOCIACAO: 'Em negociação',
  VENDA_REALIZADA: 'Venda realizada',
  SEM_INTERESSE: 'Sem interesse',
  PERDIDO: 'Perdido',
};

export interface FiltroLeads {
  busca?: string;
  empreendimentoId?: string;
  /** DESCARTADO = descartados no Portal GO. Nas demais etapas eles não entram. */
  etapa?: EtapaAtendimento | 'DESCARTADO';
  inicio?: string;
  fim?: string;
  pagina: number;
  porPagina: number;
  ordenar: 'recebidoEm' | 'nome' | 'etapa' | 'empreendimentoNome';
  direcao: 'asc' | 'desc';
}

export async function listarLeads(corretorId: string, f: FiltroLeads) {
  const db = getPrisma();
  const fuso = (await db.corretor.findUniqueOrThrow({ where: { id: corretorId }, select: { fusoHorario: true } })).fusoHorario || AMBIENTE.fusoPadrao;
  const busca = f.busca?.trim();
  const digitos = busca?.replace(/\D/g, '') ?? '';
  const where: Prisma.LeadWhereInput = {
    corretorId,
    ...(f.empreendimentoId ? { empreendimentoId: f.empreendimentoId } : {}),
    ...(f.etapa === 'DESCARTADO' ? { status: 'DESCARTADO' } : f.etapa ? { etapa: f.etapa, status: { not: 'DESCARTADO' } } : {}),
    ...(f.inicio || f.fim ? { detectadoEm: { ...(f.inicio ? { gte: inicioDoDia(f.inicio, fuso) } : {}), ...(f.fim ? { lt: inicioDoDia(somarDias(f.fim, 1), fuso) } : {}) } } : {}),
    ...(busca
      ? {
          OR: [
            { nome: { contains: busca, mode: 'insensitive' } },
            { mdvop: { contains: busca, mode: 'insensitive' } },
            { email: { contains: busca, mode: 'insensitive' } },
            ...(digitos.length >= 3 ? [{ telefone: { contains: digitos } }] : []),
          ],
        }
      : {}),
  };
  const d = f.direcao;
  const ordem: Prisma.LeadOrderByWithRelationInput =
    f.ordenar === 'nome' ? { nome: { sort: d, nulls: 'last' } } : f.ordenar === 'etapa' ? { etapa: d } : f.ordenar === 'empreendimentoNome' ? { empreendimento: { nome: d } } : { detectadoEm: d };
  const [total, xs] = await Promise.all([
    db.lead.count({ where }),
    db.lead.findMany({ where, include: INCLUIR_RESUMO, orderBy: [ordem, { id: 'desc' }], skip: (f.pagina - 1) * f.porPagina, take: f.porPagina }),
  ]);
  return { itens: xs.map(paraApi), total, pagina: f.pagina, porPagina: f.porPagina };
}

export interface NovoLead {
  nome: string;
  telefone: string;
  email?: string | null;
  empreendimentoId?: string | null;
  origem?: string | null;
  observacoes?: string | null;
}

export async function criarLead(corretorId: string, d: NovoLead, usuario: Ator) {
  const db = getPrisma();
  const telefone = normalizarTelefone(d.telefone);
  if (!telefone) throw invalido('Telefone inválido. Informe DDD e número.');
  if (d.empreendimentoId && !(await db.empreendimento.findUnique({ where: { id: d.empreendimentoId }, select: { id: true } }))) throw naoEncontrado('Empreendimento');
  const lead = await db.$transaction(async (tx) => {
    const l = await tx.lead.create({
      data: {
        corretorId,
        nome: d.nome,
        telefone,
        telefoneOriginal: d.telefone.slice(0, 40),
        email: normalizarEmail(d.email),
        empreendimentoId: d.empreendimentoId || null,
        canalOrigem: d.origem || 'Cadastro manual',
        observacoes: d.observacoes || null,
        cadastroManual: true,
        etapa: 'AGUARDANDO_CONTATO',
        status: 'EM_CONTATO',
      },
      include: INCLUIR_RESUMO,
    });
    await registrarInteracao(tx, { leadId: l.id, corretorId, tipo: 'SISTEMA', descricao: 'Cliente cadastrado manualmente', autor: usuario.nome, usuarioId: usuario.id });
    return l;
  });
  await registrarAtividade({ corretorId, tipo: 'CLIENTE_CADASTRADO', titulo: 'Cliente cadastrado', descricao: `${d.nome} (cadastro manual)`, usuario, leadId: lead.id, evento: 'lead' });
  return paraApi(lead);
}

export async function atualizarLead(id: string, d: { etapa?: EtapaAtendimento; observacoes?: string | null; proximoRetornoEm?: string | null }, usuario: Ator) {
  const db = getPrisma();
  const corretorId = await db.$transaction(async (tx) => {
    const l = await tx.lead.findUniqueOrThrow({ where: { id }, include: { corretor: { select: { fusoHorario: true } } } });
    const base = { leadId: id, corretorId: l.corretorId, autor: usuario.nome, usuarioId: usuario.id };
    const dados: Prisma.LeadUpdateInput = {};
    if (d.etapa && d.etapa !== l.etapa) {
      dados.etapa = d.etapa;
      await registrarInteracao(tx, { ...base, tipo: 'ETAPA', descricao: `Etapa alterada de "${ETAPAS[l.etapa]}" para "${ETAPAS[d.etapa]}"` });
    }
    if (d.observacoes !== undefined) dados.observacoes = d.observacoes?.trim() || null;
    if (d.proximoRetornoEm !== undefined) {
      const quando = d.proximoRetornoEm ? new Date(d.proximoRetornoEm) : null;
      if (quando?.getTime() !== l.proximoRetornoEm?.getTime()) {
        dados.proximoRetornoEm = quando;
        const texto = quando ? `Retorno agendado para ${quando.toLocaleString('pt-BR', { timeZone: l.corretor.fusoHorario, dateStyle: 'short', timeStyle: 'short' })}` : 'Retorno removido';
        await registrarInteracao(tx, { ...base, tipo: 'RETORNO', descricao: texto });
      }
    }
    if (Object.keys(dados).length) await tx.lead.update({ where: { id }, data: dados });
    return l.corretorId;
  });
  publicar({ tipo: 'lead', corretorId });
  return detalheLead(id);
}

export async function adicionarInteracao(id: string, d: { tipo: 'NOTA' | 'CONTATO' | 'RETORNO'; descricao: string }, usuario: Ator) {
  const db = getPrisma();
  const corretorId = await db.$transaction(async (tx) => {
    const l = await tx.lead.findUniqueOrThrow({ where: { id } });
    await registrarInteracao(tx, { leadId: id, corretorId: l.corretorId, tipo: d.tipo, descricao: d.descricao, autor: usuario.nome, usuarioId: usuario.id });
    if (d.tipo === 'CONTATO') {
      await tx.lead.update({
        where: { id },
        data: { primeiroContatoEm: l.primeiroContatoEm ?? new Date(), ...(l.etapa === 'NOVO' || l.etapa === 'AGUARDANDO_CONTATO' ? { etapa: 'CONTATADO' } : {}) },
      });
    }
    return l.corretorId;
  });
  publicar({ tipo: 'lead', corretorId });
  return detalheLead(id);
}

export async function atendimentos(corretorId: string, usuario: UsuarioSessao) {
  const [retornos, linha] = await Promise.all([
    getPrisma().lead.findMany({ where: { corretorId, proximoRetornoEm: { not: null } }, include: INCLUIR_RESUMO, orderBy: { proximoRetornoEm: 'asc' }, take: 200 }),
    atividades(usuario, { corretorId, limite: 60 }),
  ]);
  return { retornos: retornos.map(paraApi), atividades: linha.filter((a) => a.corretorId === corretorId) };
}
