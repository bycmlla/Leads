/**
 * books:revisao — exporta data/books/revisao.csv (uma linha por empreendimento) para revisão em massa.
 * books:aprovar — aplica o CSV preenchido.
 *
 * Uso:
 *   npm run books:revisao -- [--pendentes]
 *   npm run books:aprovar -- --revisor "Nome" [--arquivo data/books/revisao.csv] [--incluir-conferir]
 *   npm run books:aprovar -- --revisor "Nome" --todos-pendentes   (aprova TODOS os pendentes; use com cuidado)
 */
import { aplicarRevisao, aprovarTodosPendentes, ARQUIVO_REVISAO, exportarRevisao } from '../books/revisao';
import { disconnectPrisma, getPrisma } from '../db/client';
import { safeError } from '../lib/redact';

async function main() {
  const [modo, ...a] = process.argv.slice(2);
  const prisma = getPrisma();
  const arg = (n: string) => (a.includes(n) ? a[a.indexOf(n) + 1] : undefined);
  if (modo === 'exportar') {
    const r = await exportarRevisao(prisma, a.includes('--pendentes'));
    console.log(`${r.total} empreendimento(s) exportado(s) para ${r.arquivo}`);
    console.log('Preencha a coluna "decisao" com APROVAR ou REJEITAR (vazio = manter) e rode: npm run books:aprovar -- --revisor "Seu nome"');
  } else if (modo === 'aplicar') {
    const revisor = arg('--revisor');
    if (!revisor) throw new Error('Informe --revisor "Nome" (fica registrado na auditoria).');
    if (a.includes('--todos-pendentes')) {
      const n = await aprovarTodosPendentes(prisma, { revisor, incluirConferir: a.includes('--incluir-conferir') });
      console.log(`${n} empreendimento(s) aprovado(s) em massa.`);
    } else {
      const r = await aplicarRevisao(prisma, arg('--arquivo') ?? ARQUIVO_REVISAO, { revisor, incluirConferir: a.includes('--incluir-conferir') });
      console.log(JSON.stringify(r, null, 2));
    }
  } else {
    throw new Error('Uso: books-revisao.ts exportar|aplicar');
  }
  await disconnectPrisma();
}

main().catch(async (e) => {
  console.error('Erro:', safeError(e));
  await disconnectPrisma();
  process.exit(1);
});
