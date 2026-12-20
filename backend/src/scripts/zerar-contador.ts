/**
 * Zera o indicador "Leads recebidos hoje": a partir de agora, ele só conta os leads que chegarem depois.
 * Nada é apagado: leads, histórico e relatórios continuam como estão.
 *
 *   npm run painel:zerar-hoje                        → todas as corretoras ativas
 *   npm run painel:zerar-hoje -- --email=ana@x.com   → só a corretora com esse e-mail de acesso
 */
import { disconnectPrisma, getPrisma } from '../db/client';

async function main() {
  const db = getPrisma();
  const email = process.argv.find((a) => a.startsWith('--email='))?.slice('--email='.length).trim().toLowerCase();
  const corretores = await db.corretor.findMany({
    where: { status: 'ATIVO', ...(email ? { acessos: { some: { usuario: { email } } } } : {}) },
    select: { id: true, nome: true },
  });
  if (!corretores.length) throw new Error('Nenhuma corretora encontrada.');
  const agora = new Date();
  for (const c of corretores) {
    const cfg = await db.configuracaoCorretor.findUnique({ where: { corretorId: c.id }, select: { preferencias: true } });
    if (!cfg) continue;
    const preferencias = { ...((cfg.preferencias as Record<string, unknown> | null) ?? {}), contadorLeadsDesde: agora.toISOString() };
    await db.configuracaoCorretor.update({ where: { corretorId: c.id }, data: { preferencias } });
    console.log(`  • ${c.nome}: "Leads recebidos hoje" conta a partir de ${agora.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
