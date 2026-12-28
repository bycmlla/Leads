/**
 * Demonstração do fluxo inteiro sem a Meta: npm run whatsapp:simular
 * Banco descartável, clientes fictícios e provedor simulado. Nenhuma chamada externa.
 */
import assert from 'node:assert/strict';
import { FILA_ASSISTIDO, FILA_WHATSAPP } from '../automacao/filas';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { criarCorretor } from '../servicos/corretores';
import { confirmarEnvioManual, criarTokenEnvio } from '../servicos/contato';
import { bloqueioDaConta } from '../servicos/whatsapp';
import { salvarIntegracao } from '../servicos/integracoes';
import { processarLeadCapturado } from '../servicos/leads';
import { AMBIENTE } from '../servidor/ambiente';
import { simulador } from '../whatsapp/provedores/simulado';
import { entregarAvisos, ligarProducao, processarFila } from './ajudantes';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run whatsapp:simular');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

async function main() {
  AMBIENTE.whatsappSimulador = true;
  const db = getPrisma();
  const corretorId = (await criarCorretor({ nome: 'Corretora Fictícia', email: 'simulacao@teste.local' }, null)).corretor.id;
  await db.automacaoCorretor.updateMany({ where: { corretorId, chave: { in: ['armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'envio_whatsapp'] } }, data: { habilitada: true } });
  await ligarProducao(corretorId);
  await db.modeloWhatsapp.updateMany({ where: { corretorId }, data: { statusAprovacao: 'APROVADO', nomeTemplateMeta: 'boas_vindas' } });
  await db.empreendimento.create({
    data: {
      nome: 'Residencial Simulado', nomeNormalizado: normalizarNome('Residencial Simulado'), slug: 'residencial-simulado', cidade: 'Salvador', statusRevisao: 'APROVADO', linkSite: 'https://exemplo.test/#empreendimento/residencial-simulado',
      imagens: { create: [{ url: 'https://res.cloudinary.com/exemplo/image/upload/v1/fachada.jpg', enviarWhatsapp: true, principal: true, ordem: 0 }] },
      infosComerciais: { create: [{ categoria: 'LAZER', chave: 'piscina', valorTexto: 'Piscina', statusRevisao: 'APROVADO' }] },
    } as never,
  });
  let n = 0;
  const captar = async (nome: string, telefone: string) => {
    const mdvop = `MDVOP-${800000 + ++n}`;
    await processarLeadCapturado(corretorId, { mdvop, nome, telefone, empreendimentoTexto: 'Residencial Simulado', criadoNoPortalEm: new Date() }, new Date(Date.now() - 60_000));
    return db.mensagemWhatsapp.findFirstOrThrow({ where: { lead: { mdvop } } });
  };
  const cenario = async (titulo: string, nome: string, telefone: string) => {
    const { id } = await captar(nome, telefone);
    const antes = simulador.enviadas.length;
    await processarFila(FILA_WHATSAPP);
    // Tentativa adiada por falha passageira: adianta o relógio em vez de esperar.
    await db.tarefaFila.updateMany({ where: { fila: FILA_WHATSAPP, status: 'PENDENTE' }, data: { disponivelEm: new Date() } });
    await processarFila(FILA_WHATSAPP);
    const envio = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id } });
    await entregarAvisos();
    await processarFila(FILA_ASSISTIDO);
    const fim = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id } });
    const dono = fim.provedor === 'assistido' ? ' — com a corretora' : '';
    console.log(`\n${titulo}\n  chamadas aceitas pela API: ${simulador.enviadas.length - antes} · depois do envio: ${envio.status}${envio.erroCodigo ? ` (${envio.erroCodigo})` : ''} · depois dos avisos: ${fim.status}${fim.erroCodigo ? ` (${fim.erroCodigo})` : ''}${dono}`);
    return fim;
  };
  /** Cada cenário começa com a conta funcionando. */
  const liberar = () => salvarIntegracao(corretorId, 'WHATSAPP', { config: { provedor: 'simulado', bloqueio: null }, estado: 'CONECTADO' });

  await liberar();
  const ok = await cenario('1. Envio normal', 'Ana Exemplo', '71900000100');
  const [enviada] = simulador.enviadas;
  console.log(`\n  Mensagem:\n${enviada.texto.split('\n').map((l) => `  | ${l}`).join('\n')}\n  Imagem: ${enviada.imagens[0] ?? 'nenhuma'}\n`);
  await cenario('2. O mesmo cliente chega de novo pelo mesmo empreendimento', 'Ana Exemplo', '71900000100');
  await cenario('3. A API não responde e o aviso de entrega chega depois', 'Bento Exemplo', '71900000002');
  await cenario('4. Número sem WhatsApp', 'Célia Exemplo', '71900000003');
  await cenario('5. Limite de envio na primeira tentativa', 'Davi Exemplo', '71900000004');
  await cenario('6. Aceita, mas a entrega falha por conta bloqueada', 'Elisa Exemplo', '71900000005');
  await liberar();
  const presa = await cenario('7. Conta bloqueada (131031)', 'Fábio Exemplo', '71900000001');
  console.log(`  conta suspensa: ${(await bloqueioDaConta(corretorId))?.motivo}`);
  await cenario('8. Próximo cliente com a conta ainda suspensa', 'Gil Exemplo', '71900000101');
  console.log(`\n  Link da mensagem pronta: /w/${criarTokenEnvio(presa.id)}`);
  const [a, b] = [await confirmarEnvioManual(presa.id, null), await confirmarEnvioManual(presa.id, null)];
  console.log(`  corretora toca em "Já enviei": ${a.ok ? 'registrado' : a.motivo}\n  toca de novo: ${b.ok ? 'registrado' : b.motivo}`);
  assert.equal((await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: ok.id } })).status, 'LIDA');
  console.log('\n(simulação: nenhuma mensagem saiu de verdade)');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
