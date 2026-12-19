/**
 * books:status — resultado da última importação e situação da revisão comercial.
 * Uso: npm run books:status -- [--detalhes]
 */
import { disconnectPrisma, getPrisma } from '../db/client';
import { formatarDataHora } from '../lib/time';

async function main() {
  const prisma = getPrisma();
  const detalhes = process.argv.includes('--detalhes');
  const ultima = await prisma.importacaoBooks.findFirst({ orderBy: { iniciadaEm: 'desc' }, include: { itens: { orderBy: { arquivo: 'asc' } } } });
  if (!ultima) console.log('Nenhuma importação registrada ainda.');
  else {
    console.log(`Última importação: ${formatarDataHora(ultima.iniciadaEm)} (America/Sao_Paulo) — ${ultima.status}`);
    console.log(`  arquivos ${ultima.totalArquivos} | criados ${ultima.criados} | atualizados ${ultima.atualizados} | inalterados ${ultima.inalterados} | ignorados ${ultima.ignorados} | erros ${ultima.erros}`);
    for (const i of ultima.itens.filter((x) => detalhes || x.resultado === 'ERRO' || x.resultado === 'IGNORADO')) {
      const d = i.detalhes as { motivo?: string; divergencias?: string[] };
      console.log(`  ${i.resultado.padEnd(10)} ${i.arquivo}${i.erro ? ' — ' + i.erro : d.motivo ? ' — ' + d.motivo : ''}${d.divergencias?.length ? ` — ${d.divergencias.length} divergência(s)` : ''}`);
    }
  }
  const porStatus = await prisma.empreendimento.groupBy({ by: ['statusRevisao'], _count: true });
  console.log('\nEmpreendimentos por revisão:', Object.fromEntries(porStatus.map((s) => [s.statusRevisao, s._count])));
  const [tip, tipConf, inf, infConf, books, corr] = await Promise.all([
    prisma.tipologia.groupBy({ by: ['statusRevisao'], _count: true }),
    prisma.tipologia.count({ where: { conferir: true, statusRevisao: 'PENDENTE' } }),
    prisma.infoComercial.groupBy({ by: ['statusRevisao'], _count: true }),
    prisma.infoComercial.count({ where: { conferir: true, statusRevisao: 'PENDENTE' } }),
    prisma.bookEmpreendimento.count({ where: { vigente: true } }),
    prisma.correspondenciaPortal.groupBy({ by: ['status'], _count: true }),
  ]);
  console.log('Tipologias:', Object.fromEntries(tip.map((s) => [s.statusRevisao, s._count])), `| marcadas para conferir: ${tipConf}`);
  console.log('Itens comerciais:', Object.fromEntries(inf.map((s) => [s.statusRevisao, s._count])), `| marcados para conferir: ${infConf}`);
  console.log(`Books vigentes: ${books}`);
  console.log('Correspondências do portal:', corr.length ? Object.fromEntries(corr.map((s) => [s.status, s._count])) : 'nenhuma ainda');
  if (detalhes) {
    const emps = await prisma.empreendimento.findMany({ orderBy: { nome: 'asc' }, include: { _count: { select: { tipologias: true, infosComerciais: true } } } });
    console.log('\nEmpreendimento | cidade | tipologias | itens | status');
    for (const e of emps) console.log(`  ${e.nome} | ${e.cidade ?? '—'}/${e.estado ?? '—'} | ${e._count.tipologias} | ${e._count.infosComerciais} | ${e.statusRevisao}`);
  }
  await disconnectPrisma();
}

main().catch(async (e) => {
  console.error('Erro:', e instanceof Error ? e.message : e);
  await disconnectPrisma();
  process.exit(1);
});
