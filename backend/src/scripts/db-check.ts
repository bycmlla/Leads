/**
 * Teste de conectividade com o PostgreSQL (somente leitura).
 * Mostra versão, latência, fuso da sessão, TLS e tabelas existentes — nunca a URL/credenciais.
 */
import { Client } from 'pg';
import { describeDatabase, poolConfig } from '../db/connection';
import { safeError } from '../lib/redact';

async function main() {
  const cfg = poolConfig();
  const client = new Client(cfg);
  const t0 = Date.now();
  await client.connect();
  const connectMs = Date.now() - t0;

  const t1 = Date.now();
  const { rows } = await client.query(`
    select version() as version,
           current_database() as db,
           current_setting('TimeZone') as tz,
           now() as agora,
           (select ssl from pg_stat_ssl where pid = pg_backend_pid()) as ssl,
           (select count(*)::int from information_schema.tables where table_schema = 'public') as tabelas_public
  `);
  const queryMs = Date.now() - t1;
  const r = rows[0];
  const tables = await client.query(
    `select table_name from information_schema.tables where table_schema='public' order by 1`,
  );

  console.log(JSON.stringify(
    {
      destino: describeDatabase(),
      conectado: true,
      conexaoMs: connectMs,
      consultaMs: queryMs,
      servidor: String(r.version).split(' on ')[0],
      fusoDaSessao: r.tz,
      agoraUTC: (r.agora as Date).toISOString(),
      tls: r.ssl,
      tabelasNoSchemaPublic: r.tabelas_public,
      tabelas: tables.rows.map((t) => t.table_name),
    },
    null,
    2,
  ));
  await client.end();
}

main().catch((e) => {
  console.error('Falha de conectividade:', safeError(e));
  process.exit(1);
});
