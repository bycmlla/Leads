import { defineConfig } from 'prisma/config';
import { getDatabaseUrl } from './src/db/connection';

/**
 * Prisma 7: a URL vem do .env existente (variável `database_url` ou `DATABASE_URL`)
 * via src/db/connection.ts — o .env não é alterado e o valor não é exibido.
 * Render exige TLS: garante sslmode=require para o CLI (migrate/diff).
 */
function cliUrl(): string {
  let url: string;
  try {
    url = getDatabaseUrl();
  } catch {
    // Build (prisma generate) não usa o banco: no Docker a variável só existe em execução.
    return 'postgresql://defina-DATABASE_URL@localhost:5432/ausente';
  }
  const u = new URL(url);
  if (!['localhost', '127.0.0.1'].includes(u.hostname) && !u.searchParams.has('sslmode')) {
    u.searchParams.set('sslmode', 'require');
  }
  return u.toString();
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: cliUrl() },
});
