/**
 * Prévia da mensagem automática (NÃO envia nada), com a mesma regra usada ao receber um lead.
 * Uso: npm run whatsapp:previa -- --empreendimento "Mood BA Sol Bahia" --corretor "Ana" [--cliente "Maria Silva"]
 * Use nomes fictícios: a prévia não precisa de dados reais de clientes.
 */
import { disconnectPrisma, getPrisma } from '../db/client';
import { resolverEmpreendimento } from '../empreendimentos/correspondencia';
import { safeError } from '../lib/redact';
import { CORPO_GENERICO, CORPO_PADRAO, preencher, SEGUNDA_PADRAO, valoresEmpreendimento } from '../servicos/mensagens';
import { saudacao } from '../servicos/tempo';
import { AMBIENTE } from '../servidor/ambiente';
import { primeiroNome } from '../whatsapp/mensagem-inicial';

async function main() {
  const a = process.argv.slice(2);
  const arg = (n: string) => (a.includes(n) ? a[a.indexOf(n) + 1] : null);
  const corretor = arg('--corretor');
  if (!corretor) throw new Error('Informe --corretor "Nome".');
  const db = getPrisma();
  const texto = arg('--empreendimento');
  const r = texto ? await resolverEmpreendimento(db, texto, { registrar: false }) : null;
  const emp = r?.utilizavel ? await valoresEmpreendimento(db, r.empreendimentoId) : null;
  const base = { saudacao: saudacao(new Date(), AMBIENTE.fusoPadrao), primeiro_nome: primeiroNome(arg('--cliente')), nome_corretor: corretor };
  const completa = emp ? preencher(CORPO_PADRAO, { ...base, ...emp }) : null;
  const usa = completa && !completa.faltando.length;
  console.log(`Empreendimento: ${r ? `${r.status}${emp ? ` → ${emp.empreendimento}` : ''}` : 'não informado'}`);
  console.log(`Modelo: ${usa ? 'com informações do book' : 'genérico'}`);
  console.log(`\n${usa ? completa.texto : preencher(CORPO_GENERICO, base).texto}\n`);
  if (usa && emp?.link_empreendimento) console.log(`--- segunda mensagem ---\n\n${preencher(SEGUNDA_PADRAO, { ...base, ...emp }).texto}\n`);
  console.log('(prévia com os modelos padrão — nenhuma mensagem foi enviada)');
}

main()
  .catch((e) => {
    console.error('Erro:', safeError(e));
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
