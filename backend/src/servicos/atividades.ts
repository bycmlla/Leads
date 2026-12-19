/**
 * Linha do tempo do painel + trilha de auditoria + notificações.
 * Toda atividade gera um evento em tempo real para os painéis conectados.
 */
import { getPrisma } from '../db/client';
import { registrarAuditoria } from '../db/repositorio';
import { publicar, type EventoTempoReal } from '../servidor/eventos';

export type Gravidade = 'INFO' | 'SUCESSO' | 'AVISO' | 'ERRO';

export interface NovaAtividade {
  corretorId: string | null;
  tipo: string;
  titulo: string;
  descricao?: string | null;
  gravidade?: Gravidade;
  origem?: 'ROBO' | 'USUARIO' | 'SISTEMA';
  usuario?: { id: string; nome: string } | null;
  tecnico?: boolean;
  leadId?: string | null;
  /** Tipo do evento em tempo real (padrão: atividade). */
  evento?: EventoTempoReal['tipo'];
}

export async function registrarAtividade(a: NovaAtividade) {
  const db = getPrisma();
  const r = await db.atividade.create({
    data: {
      corretorId: a.corretorId,
      tipo: a.tipo.slice(0, 60),
      titulo: a.titulo.slice(0, 200),
      descricao: a.descricao ?? null,
      gravidade: a.gravidade ?? 'INFO',
      origem: a.origem ?? (a.usuario ? 'USUARIO' : 'SISTEMA'),
      usuarioId: a.usuario?.id ?? null,
      usuarioNome: a.usuario?.nome ?? null,
      tecnico: a.tecnico ?? false,
      leadId: a.leadId ?? null,
    },
  });
  publicar({ tipo: a.evento ?? 'atividade', corretorId: a.corretorId, titulo: a.titulo });
  return r;
}

/**
 * Alteração de configuração: atividade (quem/quando, visível no histórico) + auditoria append-only
 * (antes/depois, sem segredos).
 */
export async function registrarAlteracao(o: {
  usuario: { id: string; nome: string };
  corretorId: string | null;
  acao: string;
  entidade: string;
  entidadeId?: string | null;
  titulo: string;
  descricao?: string;
  antes?: unknown;
  depois?: unknown;
  ip?: string | null;
  evento?: EventoTempoReal['tipo'];
}) {
  await registrarAuditoria(getPrisma(), {
    ator: 'USUARIO',
    usuarioId: o.usuario.id,
    corretorId: o.corretorId,
    acao: o.acao,
    entidade: o.entidade,
    entidadeId: o.entidadeId ?? undefined,
    antes: comoObjeto(o.antes),
    depois: comoObjeto(o.depois),
    origem: o.ip ? `painel ${o.ip}` : 'painel',
  });
  await registrarAtividade({
    corretorId: o.corretorId,
    tipo: 'CONFIGURACAO',
    titulo: o.titulo,
    descricao: o.descricao ?? `Alterado por ${o.usuario.nome}`,
    origem: 'USUARIO',
    usuario: o.usuario,
    tecnico: true,
    evento: o.evento,
  });
}

/** Notificação no painel (sino). Deduplicada quando `chave` é informada. */
export async function notificar(o: {
  corretorId: string;
  tipo: 'NOVO_LEAD' | 'LEAD_ACEITO' | 'SESSAO_EXPIRADA' | 'INTERVENCAO_NECESSARIA' | 'ROBO_PARADO' | 'ERRO' | 'LIMITE_API' | 'SISTEMA';
  titulo: string;
  mensagem: string;
  severidade?: 'INFO' | 'AVISO' | 'ERRO';
  chave?: string;
  referencia?: { tipo: string; id: string };
}) {
  const db = getPrisma();
  const { count } = await db.notificacao.createMany({
    data: [
      {
        corretorId: o.corretorId,
        tipo: o.tipo,
        canal: 'SISTEMA',
        severidade: o.severidade ?? 'INFO',
        titulo: o.titulo.slice(0, 200),
        mensagem: o.mensagem,
        chaveDeduplicacao: o.chave ?? null,
        referenciaTipo: o.referencia?.tipo ?? null,
        referenciaId: o.referencia?.id ?? null,
        status: 'ENVIADA',
        enviadaEm: new Date(),
      },
    ],
    skipDuplicates: true,
  });
  if (count) publicar({ tipo: 'notificacao', corretorId: o.corretorId, titulo: o.titulo, mensagem: o.mensagem });
  return count === 1;
}

function comoObjeto(v: unknown): Record<string, unknown> | undefined {
  if (v === undefined || v === null) return undefined;
  return typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { valor: v };
}
