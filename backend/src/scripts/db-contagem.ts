/** Contagem de linhas das tabelas principais (conferência antes/depois de migrações). */
import { disconnectPrisma, getPrisma } from '../db/client';

async function main() {
  const db = getPrisma();
  const tabelas = ['usuarios', 'corretores', 'empreendimentos', 'infos_comerciais', 'tipologias', 'books_empreendimento', 'aliases_empreendimento', 'leads', 'modelos_whatsapp', 'logs_auditoria', 'importacoes_books', 'itens_importacao_book', 'correspondencias_portal'];
  const r: Record<string, number> = {};
  for (const t of tabelas) {
    const [{ n }] = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM "${t}"`);
    r[t] = Number(n);
  }
  console.log(JSON.stringify(r));
  await disconnectPrisma();
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
