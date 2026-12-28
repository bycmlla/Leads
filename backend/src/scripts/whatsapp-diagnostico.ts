/**
 * Situação da conta do WhatsApp de cada corretor, direto no provedor. SOMENTE LEITURA: não envia mensagem e não grava
 * nada no banco. Mostra onde está o bloqueio (número, WABA, portfólio ou aplicativo) e a solução que a Meta sugere.
 * Uso: npm run whatsapp:diagnostico [-- --corretor "Nome"]
 */
import 'dotenv/config';
import { disconnectPrisma, getPrisma } from '../db/client';
import { safeError } from '../lib/redact';
import { lerIntegracao } from '../servicos/integracoes';
import { NOME_PROVEDOR, provedorDoCorretor, provedorEscolhido } from '../whatsapp/provedores';

async function main() {
  const a = process.argv.slice(2);
  const nome = a.includes('--corretor') ? a[a.indexOf('--corretor') + 1] : null;
  const corretores = await getPrisma().corretor.findMany({ where: nome ? { nome: { contains: nome, mode: 'insensitive' } } : {}, select: { id: true, nome: true }, orderBy: { nome: 'asc' } });
  for (const c of corretores) {
    const id = await provedorEscolhido(c.id);
    console.log(`\n${c.nome} — ${id === 'assistido' ? 'envio assistido (sem API)' : NOME_PROVEDOR[id]}`);
    if (id === 'assistido') continue;
    const p = await provedorDoCorretor(c.id);
    if (!p) {
      const { temSegredos } = await lerIntegracao(c.id, 'WHATSAPP');
      console.log(temSegredos ? '  Credencial incompleta ou cifrada com outra APP_ENCRYPTION_KEY: rode no servidor onde ela foi cadastrada.' : '  Nenhuma conta cadastrada no CRM. Cadastre em Conexões → WhatsApp para consultar a situação.');
      continue;
    }
    const r = await p.verificar();
    console.log(`  ${r.ok ? 'Pode enviar' : 'NÃO pode enviar'}: ${r.detalhe}`);
    for (const x of r.partes ?? []) console.log(`   • ${x}`);
  }
  console.log('\n(somente leitura: nada foi enviado nem gravado)');
}

main()
  .catch((e) => {
    console.error('Erro:', safeError(e));
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
