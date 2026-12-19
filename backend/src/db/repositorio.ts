/**
 * Operações idempotentes / seguras para concorrência. Todas se apoiam em restrições do banco
 * (UNIQUE + ON CONFLICT), nunca em "consultar e depois inserir".
 *
 * Isolamento: toda função de dados de corretor exige `corretorId` e filtra por ele.
 */
import { Prisma } from '../generated/prisma/client';
import type { CanalDeteccao, CategoriaOcorrencia, Severidade, StatusLead, TipoAtor } from '../generated/prisma/enums';
import { getPrisma } from './client';
import { chaveEstavel, normalizarEmail, normalizarMdvop, normalizarTelefone } from './normalize';

export type Db = ReturnType<typeof getPrisma> | Prisma.TransactionClient;

// ----------------------------------------------------------------------------- eventos de oportunidade

export interface EventoEntrada {
  tipo: string;
  canal: CanalDeteccao;
  portalOportunidadeId?: string | null;
  recebidoEm?: Date;
  /** Resumo SEM dados pessoais (campanha, produto, canal de origem). */
  resumo?: Record<string, unknown>;
}

/**
 * Registra uma detecção. A mesma oportunidade/tipo vista por SignalR e DOM (ou reenviada)
 * resulta em UM evento. Retorna `novo=false` para duplicatas.
 */
export async function registrarEvento(db: Db, corretorId: string, e: EventoEntrada) {
  const recebidoEm = e.recebidoEm ?? new Date();
  const chave = e.portalOportunidadeId
    ? chaveEstavel('opp', e.tipo, e.portalOportunidadeId.toLowerCase())
    : chaveEstavel('sem-id', e.canal, e.tipo, Math.floor(recebidoEm.getTime() / 60_000)); // janela de 1 min
  const { count } = await db.eventoOportunidade.createMany({
    data: [
      {
        corretorId,
        tipo: e.tipo,
        canal: e.canal,
        portalOportunidadeId: e.portalOportunidadeId ?? null,
        chaveDeduplicacao: chave,
        resumo: (e.resumo ?? {}) as Prisma.InputJsonValue,
        recebidoEm,
      },
    ],
    skipDuplicates: true,
  });
  const evento = await db.eventoOportunidade.findUniqueOrThrow({
    where: { corretorId_chaveDeduplicacao: { corretorId, chaveDeduplicacao: chave } },
  });
  return { novo: count === 1, evento };
}

// ----------------------------------------------------------------------------- leads

export interface LeadEntrada {
  mdvop: string;
  portalOportunidadeId?: string | null;
  portalClienteId?: string | null;
  nome?: string | null;
  telefone?: string | null;
  email?: string | null;
  empreendimentoId?: string | null;
  empreendimentoTexto?: string | null;
  campanha?: string | null;
  canalOrigem?: string | null;
  midiaOrigem?: string | null;
  fase?: string | null;
  subfase?: string | null;
  temperatura?: string | null;
  status?: StatusLead;
  expiraEm?: Date | null;
  aceitoEm?: Date | null;
}

/** Remove chaves undefined/null para não sobrescrever dados existentes com vazio. */
function semVazios<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}

/**
 * Cria ou atualiza o lead pela referência única (corretor, MDVOP) — INSERT … ON CONFLICT.
 * Campos ausentes não apagam valores já gravados.
 */
export async function salvarLead(db: Db, corretorId: string, entrada: LeadEntrada) {
  const mdvop = normalizarMdvop(entrada.mdvop);
  if (!mdvop) throw new Error('Código MDVOP inválido (esperado MDVOP-NNNNNN).');
  const dados = semVazios({
    portalOportunidadeId: entrada.portalOportunidadeId?.toLowerCase(),
    portalClienteId: entrada.portalClienteId?.toLowerCase(),
    nome: entrada.nome?.trim(),
    telefone: normalizarTelefone(entrada.telefone),
    telefoneOriginal: entrada.telefone?.trim(),
    email: normalizarEmail(entrada.email),
    empreendimentoId: entrada.empreendimentoId,
    empreendimentoTexto: entrada.empreendimentoTexto?.trim(),
    campanha: entrada.campanha,
    canalOrigem: entrada.canalOrigem,
    midiaOrigem: entrada.midiaOrigem,
    fase: entrada.fase,
    subfase: entrada.subfase,
    temperatura: entrada.temperatura,
    status: entrada.status,
    expiraEm: entrada.expiraEm,
    aceitoEm: entrada.aceitoEm,
  });
  return db.lead.upsert({
    where: { corretorId_mdvop: { corretorId, mdvop } },
    create: { corretorId, mdvop, ...dados },
    update: { ...dados, sincronizadoPortalEm: new Date() },
  });
}

/** Busca de lead SEMPRE escopada ao corretor. */
export function buscarLeadPorMdvop(db: Db, corretorId: string, mdvop: string) {
  const m = normalizarMdvop(mdvop);
  if (!m) return Promise.resolve(null);
  return db.lead.findUnique({ where: { corretorId_mdvop: { corretorId, mdvop: m } } });
}

// ----------------------------------------------------------------------------- fila

export interface TarefaEntrada {
  corretorId?: string | null;
  tipo: string;
  fila?: string;
  payload?: Record<string, unknown>;
  prioridade?: number;
  disponivelEm?: Date;
  maxTentativas?: number;
  /** Se informada, a tarefa só é criada uma vez. */
  chaveIdempotencia?: string;
}

export async function enfileirar(db: Db, t: TarefaEntrada) {
  const chave = t.chaveIdempotencia ? `${t.corretorId ?? 'global'}:${t.chaveIdempotencia}` : undefined;
  const { count } = await db.tarefaFila.createMany({
    data: [
      {
        corretorId: t.corretorId ?? null,
        tipo: t.tipo,
        fila: t.fila ?? 'padrao',
        payload: (t.payload ?? {}) as Prisma.InputJsonValue,
        prioridade: t.prioridade ?? 0,
        disponivelEm: t.disponivelEm ?? new Date(),
        maxTentativas: t.maxTentativas ?? 5,
        chaveIdempotencia: chave,
      },
    ],
    skipDuplicates: true,
  });
  return { criada: count === 1, chaveIdempotencia: chave };
}

export interface TarefaReservada {
  id: string;
  corretor_id: string | null;
  tipo: string;
  payload: unknown;
  tentativas: number;
  max_tentativas: number;
}

/**
 * Reserva a próxima tarefa disponível (FOR UPDATE SKIP LOCKED): vários trabalhadores podem
 * consumir a mesma fila sem pegar a mesma tarefa. Também recupera tarefas com lease vencido.
 */
export async function reservarTarefa(db: Db, fila: string, trabalhador: string, leaseSeg = 120): Promise<TarefaReservada | null> {
  const rows = await db.$queryRaw<TarefaReservada[]>`
    UPDATE "tarefas_fila" t SET
      "status" = 'EM_PROCESSAMENTO',
      "tentativas" = t."tentativas" + 1,
      "bloqueada_por" = ${trabalhador},
      "bloqueada_ate" = now() + make_interval(secs => ${leaseSeg}),
      "iniciada_em" = coalesce(t."iniciada_em", now()),
      "atualizado_em" = now()
    WHERE t."id" = (
      SELECT "id" FROM "tarefas_fila"
      WHERE "fila" = ${fila}
        AND "disponivel_em" <= now()
        AND "tentativas" < "max_tentativas"
        AND ("status" = 'PENDENTE' OR ("status" = 'EM_PROCESSAMENTO' AND "bloqueada_ate" < now()))
      ORDER BY "prioridade" DESC, "disponivel_em" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING t."id", t."corretor_id", t."tipo", t."payload", t."tentativas", t."max_tentativas"`;
  return rows[0] ?? null;
}

export function concluirTarefa(db: Db, id: string, resultado?: Record<string, unknown>) {
  return db.tarefaFila.update({
    where: { id },
    data: {
      status: 'CONCLUIDA',
      concluidaEm: new Date(),
      bloqueadaPor: null,
      bloqueadaAte: null,
      resultado: (resultado ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}

/** Falha com nova tentativa em backoff exponencial (30s, 60s, 120s…) ou MORTA ao esgotar. */
export async function falharTarefa(db: Db, id: string, erro: string) {
  const t = await db.tarefaFila.findUniqueOrThrow({ where: { id } });
  const esgotou = t.tentativas >= t.maxTentativas;
  return db.tarefaFila.update({
    where: { id },
    data: {
      status: esgotou ? 'MORTA' : 'PENDENTE',
      ultimoErro: erro.slice(0, 2000),
      bloqueadaPor: null,
      bloqueadaAte: null,
      disponivelEm: esgotou ? t.disponivelEm : new Date(Date.now() + 30_000 * 2 ** Math.max(0, t.tentativas - 1)),
    },
  });
}

// ----------------------------------------------------------------------------- ocorrências / auditoria / consumo

export interface OcorrenciaEntrada {
  corretorId?: string | null;
  severidade: Severidade;
  categoria: CategoriaOcorrencia;
  codigo?: string;
  /** Mensagem já sanitizada (sem credenciais/dados pessoais). */
  mensagem: string;
  detalhes?: Record<string, unknown>;
}

/** Registra erro; repetições do mesmo tipo (aberto) incrementam `quantidade` em vez de criar linhas. */
export async function registrarOcorrencia(db: Db, o: OcorrenciaEntrada) {
  const fingerprint = chaveEstavel(o.categoria, o.codigo ?? '', o.mensagem.replace(/\d+/g, '#'));
  const detalhes = JSON.stringify(o.detalhes ?? {});
  const rows = await db.$queryRaw<{ id: string; quantidade: number }[]>`
    INSERT INTO "ocorrencias" ("id", "corretor_id", "severidade", "categoria", "codigo", "mensagem", "detalhes", "fingerprint")
    VALUES (gen_random_uuid(), ${o.corretorId ?? null}::uuid, ${o.severidade}::"severidade", ${o.categoria}::"categoria_ocorrencia",
            ${o.codigo ?? null}, ${o.mensagem.slice(0, 4000)}, ${detalhes}::jsonb, ${fingerprint})
    ON CONFLICT ("fingerprint_aberta") DO UPDATE SET
      "quantidade" = "ocorrencias"."quantidade" + 1,
      "ultima_ocorrencia_em" = now(),
      "detalhes" = EXCLUDED."detalhes"
    RETURNING "id", "quantidade"`;
  return rows[0];
}

export interface AuditoriaEntrada {
  ator: TipoAtor;
  acao: string;
  entidade: string;
  entidadeId?: string;
  usuarioId?: string | null;
  corretorId?: string | null;
  antes?: Record<string, unknown>;
  depois?: Record<string, unknown>;
  origem?: string;
}

export function registrarAuditoria(db: Db, a: AuditoriaEntrada) {
  return db.logAuditoria.create({
    data: {
      ator: a.ator,
      acao: a.acao,
      entidade: a.entidade,
      entidadeId: a.entidadeId,
      usuarioId: a.usuarioId ?? null,
      corretorId: a.corretorId ?? null,
      antes: a.antes as Prisma.InputJsonValue | undefined,
      depois: a.depois as Prisma.InputJsonValue | undefined,
      origem: a.origem,
    },
  });
}

export interface ConsumoIncremento {
  enviadas?: number;
  entregues?: number;
  lidas?: number;
  falhas?: number;
  recebidas?: number;
  conversas?: number;
  chamadasApi?: number;
  custo?: number;
}

/** Soma contadores do dia (UTC) de forma atômica (upsert com increment). */
export function registrarConsumoWhatsapp(db: Db, corretorId: string, dia: Date, inc: ConsumoIncremento, categoria = 'TOTAL', provedor = 'meta') {
  const incs = {
    mensagensEnviadas: { increment: inc.enviadas ?? 0 },
    mensagensEntregues: { increment: inc.entregues ?? 0 },
    mensagensLidas: { increment: inc.lidas ?? 0 },
    mensagensFalhas: { increment: inc.falhas ?? 0 },
    mensagensRecebidas: { increment: inc.recebidas ?? 0 },
    conversasIniciadas: { increment: inc.conversas ?? 0 },
    chamadasApi: { increment: inc.chamadasApi ?? 0 },
    custoEstimado: { increment: inc.custo ?? 0 },
  };
  return db.consumoWhatsapp.upsert({
    where: { corretorId_provedor_dia_categoria: { corretorId, provedor, dia, categoria } },
    create: {
      corretorId,
      provedor,
      dia,
      categoria,
      mensagensEnviadas: inc.enviadas ?? 0,
      mensagensEntregues: inc.entregues ?? 0,
      mensagensLidas: inc.lidas ?? 0,
      mensagensFalhas: inc.falhas ?? 0,
      mensagensRecebidas: inc.recebidas ?? 0,
      conversasIniciadas: inc.conversas ?? 0,
      chamadasApi: inc.chamadasApi ?? 0,
      custoEstimado: inc.custo ?? 0,
    },
    update: incs,
  });
}

// ----------------------------------------------------------------------------- sessões do portal

/** Abre uma nova sessão ATIVA encerrando a anterior (o banco garante no máximo 1 ativa por corretor). */
export function abrirSessaoPortal(db: ReturnType<typeof getPrisma>, corretorId: string, dados: { perfilNavegador?: string; maquina?: string; expiraEm?: Date }) {
  return db.$transaction(async (tx) => {
    await tx.sessaoPortal.updateMany({
      where: { corretorId, status: 'ATIVA' },
      data: { status: 'ENCERRADA', encerradaEm: new Date(), motivoEncerramento: 'substituida por nova sessao' },
    });
    return tx.sessaoPortal.create({
      data: { corretorId, status: 'ATIVA', autenticadaEm: new Date(), ...dados },
    });
  });
}
