import path from 'node:path';
import dotenv from 'dotenv';
import type { PoolConfig } from 'pg';

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env'), quiet: true });

/**
 * URL do PostgreSQL. O .env existente usa o nome `database_url` (minúsculo);
 * `DATABASE_URL` também é aceito (padrão em servidores Linux, onde env é sensível a maiúsculas).
 * O valor nunca é exibido.
 */
export function getDatabaseUrl(): string {
  const raw = process.env.DATABASE_URL ?? process.env.database_url;
  if (!raw || !raw.trim()) {
    throw new Error('Variável de banco ausente no .env: defina "database_url" (ou DATABASE_URL).');
  }
  const url = raw.trim();
  try {
    const u = new URL(url);
    if (!/^postgres(ql)?:$/.test(u.protocol)) throw new Error();
  } catch {
    throw new Error('A variável de banco do .env não contém uma URL PostgreSQL válida.');
  }
  return url;
}

/** Hosts gerenciados (Render etc.) exigem TLS; localhost não. */
export function poolConfig(): PoolConfig {
  const connectionString = getDatabaseUrl();
  const host = new URL(connectionString).hostname;
  const local = host === 'localhost' || host === '127.0.0.1';
  return {
    connectionString,
    ssl: local ? undefined : { rejectUnauthorized: true },
    max: 5,
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
    // Toda sessão em UTC: datas são gravadas/lidas em UTC; America/Sao_Paulo só na exibição.
    options: '-c timezone=UTC',
  };
}

/** Descrição segura do destino (sem usuário/senha/host completo) para logs. */
export function describeDatabase(): string {
  const u = new URL(getDatabaseUrl());
  const parts = u.hostname.split('.');
  return `${u.protocol}//***@${parts[0].slice(0, 6)}…${parts.slice(-2).join('.')}${u.pathname.replace(/^\/(.{3}).*/, '/$1…')}`;
}
