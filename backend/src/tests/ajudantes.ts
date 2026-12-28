/** Compartilhado pelos testes e pela simulação do WhatsApp. */
import { FILA_ASSISTIDO, FILA_WHATSAPP, Trabalhador } from '../automacao/filas';
import { getPrisma } from '../db/client';
import { avisarCorretora } from '../servicos/contato';
import { processarStatus } from '../servicos/entregas';
import { enviarPrimeiroContato } from '../servicos/leads';
import { simulador } from '../whatsapp/provedores/simulado';

/** Executa tudo o que estiver disponível na fila, como o trabalhador do servidor faria. */
export async function processarFila(fila: typeof FILA_WHATSAPP | typeof FILA_ASSISTIDO) {
  const t = new Trabalhador(fila, fila === FILA_WHATSAPP ? enviarPrimeiroContato : avisarCorretora);
  t.iniciar();
  const atual = () => (t as unknown as { atual: Promise<void> | null }).atual;
  // Sem parar() antes do fim: parar no meio devolveria a tarefa para a fila.
  while (atual()) await atual();
  await t.parar();
}

/** Operação ativa e modo produção ligado há uma hora. Sem isto vale o modo de teste, em que nenhum cliente recebe nada. */
export async function ligarProducao(corretorId: string, limiteDiarioMensagens = 200) {
  const db = getPrisma();
  const producaoDesde = new Date(Date.now() - 3600_000);
  await db.configuracaoCorretor.upsert({ where: { corretorId }, create: { corretorId, operacaoAtiva: true, limiteDiarioMensagens }, update: { operacaoAtiva: true, limiteDiarioMensagens } });
  await db.conexaoWhatsapp.upsert({ where: { corretorId }, create: { corretorId, producaoDesde }, update: { producaoDesde } });
}

/** Entrega os avisos do simulador, como o webhook faria. */
export const entregarAvisos = () => processarStatus(simulador.avisos.splice(0));
