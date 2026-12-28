/**
 * Código novo com o banco ainda na versão anterior (sem as tabelas do WhatsApp por QR Code): os painéis abrem, o terminal
 * não se enche de erros, conectar explica o que falta e tudo passa a funcionar quando a atualização é aplicada.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, before, it } from 'node:test';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { criarApp } from '../servidor/app';
import { verificarQuedas } from '../servicos/conexao-whatsapp';
import { previaTeste } from '../servicos/envio-teste';
import { criarCorretor } from '../servicos/corretores';
import { conexoesWhatsapp } from '../whatsapp/baileys/conexao';
import { tabelasProntas } from '../whatsapp/estado';
import { destinoBloqueado } from '../whatsapp/trava';
import { usarWhatsappFalso, WhatsappFalso } from './whatsapp-falso';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:conexao');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

const db = getPrisma();
const TABELAS = ['conexoes_whatsapp', 'sessao_whatsapp'];
const servidor = criarApp().listen(0, '127.0.0.1');
/** Erros do banco que apareceriam no terminal (o Prisma escreve direto na saída, sem passar por um console substituível). */
const erros: string[] = [];
const restaurar = [process.stdout, process.stderr].map((saida) => {
  const original = saida.write;
  saida.write = function (this: typeof saida, ...a: Parameters<typeof original>) {
    const texto = typeof a[0] === 'string' ? a[0] : Buffer.from(a[0]).toString('utf8');
    if (/does not exist/.test(texto)) erros.push(texto);
    return original.apply(this, a);
  } as typeof original;
  return () => (saida.write = original);
});
let token = '';
let corretorId = '';

const api = async (metodo: string, caminho: string, corpo?: unknown) => {
  const r = await fetch(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}${caminho}`, { method: metodo, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: r.status, corpo: (await r.json()) as Record<string, any> };
};

before(async () => {
  for (const t of TABELAS) await db.$executeRawUnsafe(`ALTER TABLE "${t}" RENAME TO "${t}_guardada"`);
  const c = await criarCorretor({ nome: 'Rita Fictícia', email: 'rita.antiga@teste.local' }, null);
  corretorId = c.corretor.id;
  token = (await api('POST', '/api/auth/login', { email: 'rita.antiga@teste.local', senha: c.senhaInicial })).corpo.token;
  assert.ok(token);
  usarWhatsappFalso(new WhatsappFalso());
});
after(async () => {
  for (const r of restaurar) r();
  await conexoesWhatsapp.encerrar();
  for (const t of TABELAS) await db.$executeRawUnsafe(`ALTER TABLE IF EXISTS "${t}_guardada" RENAME TO "${t}"`);
  servidor.close();
  await disconnectPrisma();
});

it('sem a atualização do banco: painel aberto, sem erros repetidos e sem envio a clientes', async () => {
  for (const caminho of ['/api/operacao/status', '/api/whatsapp/conexao']) assert.equal((await api('GET', caminho)).status, 200, caminho);
  assert.equal((await api('GET', '/api/whatsapp/teste/previa')).status, 403, 'só na administração');
  assert.equal((await previaTeste(corretorId)).pronto, false, 'a prévia responde sem erro');
  const { corpo } = await api('GET', '/api/whatsapp/conexao');
  assert.equal(corpo.conexao, 'NAO_CONFIGURADO');
  assert.match(corpo.indisponivel, /banco de dados ainda não recebeu a atualização/);
  conexoesWhatsapp.iniciar();
  await conexoesWhatsapp.ciclo();
  await verificarQuedas();
  assert.match((await destinoBloqueado(corretorId, '+5571977776666'))!, /Modo de teste/);
  assert.deepEqual(erros, []);
  await db.conexaoWhatsapp.count().catch(() => undefined);
  assert.match(erros.join(''), /does not exist/, 'a checagem acima enxerga os erros do Prisma');
});

it('conectar explica o que falta, sem erro do banco no terminal', async () => {
  erros.length = 0;
  for (const [acao, corpo] of [['parear', { modo: 'qr' }], ['reconectar', {}], ['desconectar', {}]] as const) {
    const r = await api('POST', `/api/whatsapp/conexao/${acao}`, corpo);
    assert.deepEqual([r.status, r.corpo.codigo], [503, 'BANCO_DESATUALIZADO'], acao);
    assert.match(r.corpo.erro, /banco de dados ainda não recebeu a atualização/);
  }
  assert.deepEqual(erros, []);
});

it('atualização aplicada com o servidor no ar: funciona sem reiniciar', { timeout: 30_000 }, async () => {
  for (const t of TABELAS) await db.$executeRawUnsafe(`ALTER TABLE "${t}_guardada" RENAME TO "${t}"`);
  while (!(await tabelasProntas())) await new Promise((ok) => setTimeout(ok, 500));
  const r = await api('POST', '/api/whatsapp/conexao/parear', { modo: 'qr' });
  assert.equal(r.status, 200);
  assert.match(r.corpo.pareamento.qr, /^qr-de-teste/);
  assert.equal(r.corpo.indisponivel, null);
});
