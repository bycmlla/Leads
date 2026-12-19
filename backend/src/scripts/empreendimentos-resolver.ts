/**
 * Correspondência nome do portal → cadastro.
 * Uso:
 *   npm run emp:resolver -- "Mood BA Sol Bahia"                  (avalia e registra como pendente)
 *   npm run emp:resolver -- "Mood BA Sol Bahia" --simular        (só avalia, não grava)
 *   npm run emp:confirmar -- "Mood BA Sol Bahia" mood-sol-bahia --por "Nome"
 *   npm run emp:rejeitar -- "Texto do portal" --por "Nome"
 */
import { disconnectPrisma, getPrisma } from '../db/client';
import { confirmarCorrespondencia, rejeitarCorrespondencia, resolverEmpreendimento } from '../empreendimentos/correspondencia';
import { safeError } from '../lib/redact';

async function main() {
  const [modo, texto, ...resto] = process.argv.slice(2);
  const prisma = getPrisma();
  const por = resto.includes('--por') ? resto[resto.indexOf('--por') + 1] : undefined;
  if (!texto) throw new Error('Informe o nome do empreendimento como veio do portal.');
  if (modo === 'resolver') {
    const r = await resolverEmpreendimento(prisma, texto, { registrar: !resto.includes('--simular') });
    console.log(`"${texto}" → ${r.status}${r.utilizavel ? ' (UTILIZÁVEL em mensagens)' : ' (não utilizável automaticamente)'}`);
    for (const c of r.candidatos) console.log(`  ${c.pontuacao.toFixed(3)}  ${c.nome}  — ${c.motivo}`);
  } else if (modo === 'confirmar') {
    const slug = resto[0];
    if (!slug || !por) throw new Error('Uso: confirmar "<texto do portal>" <slug-do-empreendimento> --por "Nome"');
    const emp = await prisma.empreendimento.findUnique({ where: { slug } });
    if (!emp) throw new Error(`Empreendimento com slug "${slug}" não encontrado.`);
    await confirmarCorrespondencia(prisma, texto, emp.id, por);
    console.log(`"${texto}" confirmado como ${emp.nome} (variação aprovada criada).`);
  } else if (modo === 'rejeitar') {
    if (!por) throw new Error('Informe --por "Nome".');
    await rejeitarCorrespondencia(prisma, texto, por);
    console.log(`"${texto}" marcado como REJEITADO (nunca será associado automaticamente).`);
  } else throw new Error('modo inválido');
  await disconnectPrisma();
}

main().catch(async (e) => {
  console.error('Erro:', safeError(e));
  await disconnectPrisma();
  process.exit(1);
});
