/**
 * books:importar — importa/atualiza os empreendimentos extraídos (tudo como PENDENTE de aprovação).
 * Uso: npm run books:importar -- [--simular] [--forcar] [--arquivo "NOME.pdf"]
 *   --simular  executa tudo e desfaz (ROLLBACK), mostrando o que mudaria
 *   --forcar   reprocessa mesmo arquivos inalterados (mesmo SHA-256 e mesma versão do extrator)
 */
import { importarBooks } from '../books/importador';
import { disconnectPrisma } from '../db/client';
import { safeError } from '../lib/redact';

async function main() {
  const a = process.argv.slice(2);
  const r = await importarBooks({
    simular: a.includes('--simular'),
    forcar: a.includes('--forcar'),
    filtro: a.includes('--arquivo') ? a[a.indexOf('--arquivo') + 1] : null,
    log: (m) => console.log(m),
  });
  console.log(`\n${a.includes('--simular') ? 'SIMULAÇÃO (nada gravado)' : `Importação ${r.importacaoId}`}:`, JSON.stringify(r.contagem));
  await disconnectPrisma();
  process.exit(r.contagem.erros ? 3 : 0);
}

main().catch(async (e) => {
  console.error('Erro:', safeError(e));
  await disconnectPrisma();
  process.exit(1);
});
