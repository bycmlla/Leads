/**
 * Prepara a mensagem de boas-vindas dos leads recentes que entraram sem ela (ex.: aceitos à mão enquanto o
 * robô estava fora). Só PREPARA: a mensagem fica na ficha para a corretora enviar; nada entra na fila de envio.
 *
 *   npm run leads:mensagens                       → SIMULAÇÃO: mostra o modelo que seria usado, não grava nada
 *   npm run leads:mensagens -- --aplicar          → grava as mensagens preparadas
 *   npm run leads:mensagens -- --horas=48         → janela (padrão: 24 h desde a chegada no portal)
 *
 * Idempotente: lead que já tem mensagem é ignorado, e a chave de cada mensagem impede duplicar.
 */
import { disconnectPrisma, getPrisma } from '../db/client';
import { prepararEEnviar } from '../servicos/leads';
import { atualizarModelosPadrao, gerarMensagem } from '../servicos/mensagens';

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const horas = Number(process.argv.find((a) => a.startsWith('--horas='))?.slice('--horas='.length) ?? 24);
  if (!Number.isFinite(horas) || horas <= 0 || horas > 24 * 7) throw new Error('--horas deve ficar entre 1 e 168.');
  const db = getPrisma();
  if (aplicar) await atualizarModelosPadrao(db);
  const leads = await db.lead.findMany({
    where: { detectadoEm: { gte: new Date(Date.now() - horas * 3600_000) }, telefone: { not: null }, mensagens: { none: { direcao: 'SAIDA' } } },
    orderBy: { detectadoEm: 'asc' },
    select: { id: true, corretorId: true, mdvop: true, nome: true, empreendimentoId: true, empreendimentoTexto: true, empreendimento: { select: { nome: true } } },
  });
  console.log(aplicar ? '\nMensagens PREPARADAS (nenhuma foi enviada).\n' : '\nSIMULAÇÃO (nada foi gravado). Use --aplicar para preparar.\n');
  for (const l of leads) {
    const g = await gerarMensagem(db, { corretorId: l.corretorId, nomeCliente: l.nome, empreendimentoId: l.empreendimentoId });
    const emp = l.empreendimento?.nome ?? `${l.empreendimentoTexto ?? 'sem empreendimento'} (não reconhecido)`;
    console.log(`  • ${l.mdvop} · ${emp} → ${g ? g.modelo.nome : 'nenhum modelo coube'}${g?.pendencias.length ? ` · falta: ${g.pendencias.join(', ')}` : ''}`);
    if (aplicar && g) await prepararEEnviar(l.corretorId, l.id, { soPreparar: true });
  }
  console.log(`\nLeads sem mensagem nas últimas ${horas} h: ${leads.length}.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
