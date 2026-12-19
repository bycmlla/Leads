/**
 * Testes de integração com o PostgreSQL — SOMENTE dados fictícios.
 *
 * • Restrições e repositório: tudo dentro de uma transação desfeita (ROLLBACK) — nada persiste.
 * • Concorrência da fila: precisa de COMMIT; usa uma fila de nome aleatório e remove apenas
 *   as próprias linhas ao final (nenhum dado pré-existente é tocado).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { disconnectPrisma, getPrisma } from '../db/client';
import { poolConfig } from '../db/connection';
import {
  buscarLeadPorMdvop,
  concluirTarefa,
  enfileirar,
  registrarConsumoWhatsapp,
  registrarEvento,
  registrarOcorrencia,
  reservarTarefa,
  salvarLead,
} from '../db/repositorio';
import { diaUtc } from '../lib/time';

const ROLLBACK = Symbol('rollback');
const uid = () => crypto.randomUUID();
const sufixo = crypto.randomBytes(3).toString('hex');

// --------------------------------------------------------------------------- helpers SQL cru

let pg: Client;

/** Executa `sql` dentro de um SAVEPOINT e retorna o SQLSTATE do erro (ou null se não falhou). */
async function codigoErro(sql: string, params: unknown[] = []): Promise<string | null> {
  await pg.query('SAVEPOINT sp');
  try {
    await pg.query(sql, params);
    await pg.query('RELEASE SAVEPOINT sp');
    return null;
  } catch (e) {
    await pg.query('ROLLBACK TO SAVEPOINT sp');
    return (e as { code?: string }).code ?? 'desconhecido';
  }
}

async function criarCorretor(nome: string): Promise<string> {
  const id = uid();
  await pg.query(
    `INSERT INTO corretores (id, nome, slug, atualizado_em) VALUES ($1, $2, $3, now())`,
    [id, nome, `teste-${nome.toLowerCase()}-${sufixo}`],
  );
  return id;
}

async function criarLead(corretorId: string, mdvop: string): Promise<string> {
  const id = uid();
  await pg.query(
    `INSERT INTO leads (id, corretor_id, mdvop, nome, telefone, atualizado_em) VALUES ($1,$2,$3,'Lead Fictício','+5581900000001',now())`,
    [id, corretorId, mdvop],
  );
  return id;
}

// --------------------------------------------------------------------------- restrições (SQL)

describe('restrições do banco (transação com ROLLBACK)', () => {
  let A: string;
  let B: string;

  before(async () => {
    pg = new Client(poolConfig());
    await pg.connect();
    await pg.query('BEGIN');
    A = await criarCorretor('Alfa');
    B = await criarCorretor('Beta');
  });

  after(async () => {
    await pg.query('ROLLBACK');
    await pg.end();
  });

  it('sessão do banco em UTC', async () => {
    const r = await pg.query(`SELECT current_setting('TimeZone') tz, '2026-11-25 11:30:00-03'::timestamptz AS t`);
    assert.equal(r.rows[0].tz, 'UTC');
    assert.equal((r.rows[0].t as Date).toISOString(), '2026-11-25T14:30:00.000Z');
  });

  it('MDVOP único por corretor; mesmo MDVOP permitido para outro corretor', async () => {
    await criarLead(A, 'MDVOP-900001');
    assert.equal(
      await codigoErro(`INSERT INTO leads (id, corretor_id, mdvop, atualizado_em) VALUES ($1,$2,'MDVOP-900001',now())`, [uid(), A]),
      '23505',
    );
    assert.equal(
      await codigoErro(`INSERT INTO leads (id, corretor_id, mdvop, atualizado_em) VALUES ($1,$2,'MDVOP-900001',now())`, [uid(), B]),
      null,
    );
  });

  it('formato de MDVOP, telefone e e-mail validados (CHECK)', async () => {
    const ins = (mdvop: string, tel: string | null, email: string | null) =>
      codigoErro(`INSERT INTO leads (id, corretor_id, mdvop, telefone, email, atualizado_em) VALUES ($1,$2,$3,$4,$5,now())`, [uid(), A, mdvop, tel, email]);
    assert.equal(await ins('900002', null, null), '23514');
    assert.equal(await ins('MDVOP-12', null, null), '23514');
    assert.equal(await ins('MDVOP-900003', '81900000001', null), '23514');
    assert.equal(await ins('MDVOP-900004', null, 'Maiuscula@Example.com'), '23514');
    assert.equal(await ins('MDVOP-900005', '+5581900000002', 'teste@example.com'), null);
  });

  it('isolamento: mensagem do corretor B não pode apontar para lead do corretor A (FK composta)', async () => {
    const leadA = await criarLead(A, 'MDVOP-900010');
    const sql = `INSERT INTO mensagens_whatsapp (id, corretor_id, lead_id, direcao, telefone, conteudo, atualizado_em)
                 VALUES ($1,$2,$3,'SAIDA','+5581900000001','Mensagem de teste',now())`;
    assert.equal(await codigoErro(sql, [uid(), B, leadA]), '23503');
    assert.equal(await codigoErro(sql, [uid(), A, leadA]), null);
  });

  it('mensagem: idempotência por (corretor, chave) e ID do provedor único', async () => {
    const sql = `INSERT INTO mensagens_whatsapp (id, corretor_id, direcao, telefone, conteudo, chave_idempotencia, provedor_mensagem_id, atualizado_em)
                 VALUES ($1,$2,'SAIDA','+5581900000003','Teste',$3,$4,now())`;
    assert.equal(await codigoErro(sql, [uid(), A, 'boas-vindas:x', 'wamid.TESTE1']), null);
    assert.equal(await codigoErro(sql, [uid(), A, 'boas-vindas:x', 'wamid.TESTE2']), '23505');
    assert.equal(await codigoErro(sql, [uid(), A, 'boas-vindas:y', 'wamid.TESTE1']), '23505');
    assert.equal(await codigoErro(sql, [uid(), B, 'boas-vindas:x', 'wamid.TESTE3']), null);
  });

  it('no máximo 1 sessão ATIVA por corretor (sentinela via trigger)', async () => {
    const sql = `INSERT INTO sessoes_portal (id, corretor_id, status, autenticada_em, atualizado_em) VALUES ($1,$2,$3,now(),now())`;
    const s1 = uid();
    assert.equal(await codigoErro(sql, [s1, A, 'ATIVA']), null);
    const r = await pg.query(`SELECT ativa_corretor_id FROM sessoes_portal WHERE id=$1`, [s1]);
    assert.equal(r.rows[0].ativa_corretor_id, A);
    assert.equal(await codigoErro(sql, [uid(), A, 'ATIVA']), '23505');
    await pg.query(`UPDATE sessoes_portal SET status='ENCERRADA' WHERE id=$1`, [s1]);
    assert.equal(await codigoErro(sql, [uid(), A, 'ATIVA']), null);
    assert.equal(await codigoErro(sql, [uid(), B, 'ATIVA']), null);
  });

  it('auditoria é somente inclusão (UPDATE/DELETE bloqueados)', async () => {
    const r = await pg.query(`INSERT INTO logs_auditoria (ator, acao, entidade) VALUES ('SISTEMA','teste','teste') RETURNING id`);
    const id = r.rows[0].id;
    assert.equal(await codigoErro(`UPDATE logs_auditoria SET acao='x' WHERE id=$1`, [id]), '42501');
    assert.equal(await codigoErro(`DELETE FROM logs_auditoria WHERE id=$1`, [id]), '42501');
  });

  it('agenda: dia da semana, intervalo e exceções sem duplicidade (NULLS NOT DISTINCT)', async () => {
    const ag = `INSERT INTO agendamentos_funcionamento (id, corretor_id, dia_semana, hora_inicio, hora_fim, atualizado_em) VALUES ($1,$2,$3,$4,$5,now())`;
    assert.equal(await codigoErro(ag, [uid(), A, 1, '08:00', '18:00']), null);
    assert.equal(await codigoErro(ag, [uid(), A, 1, '08:00', '12:00']), '23505');
    assert.equal(await codigoErro(ag, [uid(), A, 7, '08:00', '18:00']), '23514');
    assert.equal(await codigoErro(ag, [uid(), A, 2, '18:00', '08:00']), '23514');
    const ex = `INSERT INTO excecoes_agenda (id, corretor_id, data, tipo) VALUES ($1,$2,'2026-12-25','FOLGA')`;
    assert.equal(await codigoErro(ex, [uid(), A]), null);
    assert.equal(await codigoErro(ex, [uid(), A]), '23505');
  });

  it('empreendimentos: nome e variações normalizados sem duplicidade', async () => {
    const e1 = uid();
    await pg.query(`INSERT INTO empreendimentos (id, nome, nome_normalizado, atualizado_em) VALUES ($1,'Empreendimento Teste','empreendimento teste ${sufixo}',now())`, [e1]);
    assert.equal(
      await codigoErro(`INSERT INTO empreendimentos (id, nome, nome_normalizado, atualizado_em) VALUES ($1,'EMPREENDIMENTO TESTE','empreendimento teste ${sufixo}',now())`, [uid()]),
      '23505',
    );
    const al = `INSERT INTO aliases_empreendimento (id, empreendimento_id, alias, alias_normalizado) VALUES ($1,$2,$3,$4)`;
    assert.equal(await codigoErro(al, [uid(), e1, 'Emp. Teste', `emp teste ${sufixo}`]), null);
    assert.equal(await codigoErro(al, [uid(), e1, 'EMP TESTE', `emp teste ${sufixo}`]), '23505');
    assert.equal(await codigoErro(al, [uid(), e1, 'Maiúsculo', 'MAIUSCULO']), '23514');
    const bk = `INSERT INTO books_empreendimento (id, empreendimento_id, titulo, hash_arquivo, atualizado_em) VALUES ($1,$2,'Book teste',$3,now())`;
    const hash = 'a'.repeat(64);
    assert.equal(await codigoErro(bk, [uid(), e1, hash]), null);
    assert.equal(await codigoErro(bk, [uid(), e1, hash]), '23505');
  });
});

// --------------------------------------------------------------------------- repositório (Prisma)

describe('repositório idempotente (Prisma, transação com ROLLBACK)', () => {
  const prisma = getPrisma();
  after(async () => disconnectPrisma());

  it('lead, evento, fila, ocorrência e consumo sem duplicar', async () => {
    const resultado = await prisma
      .$transaction(async (tx) => {
        const [A, B] = await Promise.all([
          tx.corretor.create({ data: { nome: 'Corretor Fictício A', slug: `teste-a-${sufixo}` } }),
          tx.corretor.create({ data: { nome: 'Corretor Fictício B', slug: `teste-b-${sufixo}` } }),
        ]);
        const oppId = uid();

        // Lead: 2ª gravação atualiza sem apagar campos já preenchidos
        const l1 = await salvarLead(tx, A.id, { mdvop: 'mdvop 900100', portalOportunidadeId: oppId, nome: 'Lead Fictício', telefone: '(81) 90000-0009' });
        const l2 = await salvarLead(tx, A.id, { mdvop: 'MDVOP-900100', fase: 'LEAD', status: 'ACEITO' });
        assert.equal(l1.id, l2.id);
        assert.equal(l2.telefone, '+5581900000009');
        assert.equal(l2.nome, 'Lead Fictício');
        assert.equal(l2.status, 'ACEITO');
        assert.equal(await tx.lead.count({ where: { corretorId: A.id } }), 1);

        // Isolamento na consulta
        assert.ok(await buscarLeadPorMdvop(tx, A.id, 'MDVOP-900100'));
        assert.equal(await buscarLeadPorMdvop(tx, B.id, 'MDVOP-900100'), null);

        // Evento: SignalR e DOM da mesma oportunidade → 1 evento
        const e1 = await registrarEvento(tx, A.id, { tipo: 'Lead-aceitar', canal: 'SIGNALR', portalOportunidadeId: oppId, resumo: { campanha: 'Campanha Teste' } });
        const e2 = await registrarEvento(tx, A.id, { tipo: 'Lead-aceitar', canal: 'DOM', portalOportunidadeId: oppId.toUpperCase() });
        assert.equal(e1.novo, true);
        assert.equal(e2.novo, false);
        assert.equal(e1.evento.id, e2.evento.id);

        // Fila: mesma chave de idempotência → 1 tarefa
        const t1 = await enfileirar(tx, { corretorId: A.id, tipo: 'ENVIAR_WHATSAPP', chaveIdempotencia: 'boas-vindas:MDVOP-900100' });
        const t2 = await enfileirar(tx, { corretorId: A.id, tipo: 'ENVIAR_WHATSAPP', chaveIdempotencia: 'boas-vindas:MDVOP-900100' });
        const t3 = await enfileirar(tx, { corretorId: B.id, tipo: 'ENVIAR_WHATSAPP', chaveIdempotencia: 'boas-vindas:MDVOP-900100' });
        assert.deepEqual([t1.criada, t2.criada, t3.criada], [true, false, true]);

        // Ocorrência repetida → agregada
        const o1 = await registrarOcorrencia(tx, { corretorId: A.id, severidade: 'ERRO', categoria: 'REDE', codigo: 'TESTE', mensagem: 'Timeout de teste após 30000ms' });
        const o2 = await registrarOcorrencia(tx, { corretorId: A.id, severidade: 'ERRO', categoria: 'REDE', codigo: 'TESTE', mensagem: 'Timeout de teste após 45000ms' });
        assert.equal(o1.id, o2.id);
        assert.equal(o2.quantidade, 2);

        // Consumo: incrementos somam na mesma linha do dia
        const dia = diaUtc(new Date('2026-11-25T12:00:00Z'));
        await registrarConsumoWhatsapp(tx, A.id, dia, { enviadas: 2, custo: 0.1 });
        const c = await registrarConsumoWhatsapp(tx, A.id, dia, { enviadas: 3, falhas: 1, custo: 0.05 });
        assert.equal(c.mensagensEnviadas, 5);
        assert.equal(c.mensagensFalhas, 1);
        assert.equal(c.custoEstimado.toString(), '0.15');

        // Datas gravadas em UTC
        assert.equal(l1.criadoEm.toISOString().endsWith('Z'), true);
        throw ROLLBACK;
      }, { timeout: 60_000 })
      .catch((e) => (e === ROLLBACK ? 'ok' : Promise.reject(e)));
    assert.equal(resultado, 'ok');
  });

  it('fila concorrente: SKIP LOCKED entrega cada tarefa a um único trabalhador', async () => {
    const fila = `teste-${sufixo}-${Date.now()}`;
    try {
      for (let i = 0; i < 5; i++) await enfileirar(prisma, { tipo: 'TESTE', fila, payload: { i } });
      const reservas = await Promise.all(Array.from({ length: 10 }, (_, i) => reservarTarefa(prisma, fila, `trabalhador-${i}`)));
      const ids = reservas.filter(Boolean).map((t) => t!.id);
      assert.equal(ids.length, 5);
      assert.equal(new Set(ids).size, 5);
      await concluirTarefa(prisma, ids[0], { ok: true });
      assert.equal((await prisma.tarefaFila.findUniqueOrThrow({ where: { id: ids[0] } })).status, 'CONCLUIDA');
    } finally {
      await prisma.tarefaFila.deleteMany({ where: { fila } }); // remove somente as tarefas deste teste
    }
  });
});
