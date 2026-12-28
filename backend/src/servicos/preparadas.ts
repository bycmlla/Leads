/**
 * Mensagens prontas e ainda não enviadas: as imagens que o cliente recebe junto do texto e como a mensagem acompanha as
 * imagens do empreendimento, que podem chegar (ou mudar) depois do preparo. Nada é enviado aqui.
 */
import { getPrisma } from '../db/client';
import { publicar } from '../servidor/eventos';
import { MAX_IMAGENS_ENVIO } from '../whatsapp/midia';
import { provedorEscolhido } from '../whatsapp/provedores';
import { registrarInteracao } from './atividades';
import { gerarMensagem, type ImagemEnvio, imagensParaEnvio } from './mensagens';
import { imagensConferidas, linksDasMidias } from './whatsapp';

/** O modelo aprovado pela Meta leva uma imagem só, no cabeçalho. O WhatsApp da corretora leva a principal e a complementar. */
const limiteDeImagens = async (corretorId: string) => (['meta', '360dialog'].includes(await provedorEscolhido(corretorId)) ? 1 : MAX_IMAGENS_ENVIO);

/** As imagens que saem com a mensagem, na ordem do envio, e o motivo quando não sai nenhuma. */
export async function imagensDaPrevia(m: { corretorId: string; midias: unknown }, empreendimentoId: string | null): Promise<{ imagens: string[]; aviso: string | null }> {
  const imagens = (await imagensConferidas(m.midias, empreendimentoId)).slice(0, await limiteDeImagens(m.corretorId));
  if (imagens.length) return { imagens, aviso: null };
  if (!empreendimentoId) return { imagens, aviso: 'O empreendimento deste cliente não foi identificado: a mensagem vai só com o texto.' };
  if (!(await imagensParaEnvio(getPrisma(), empreendimentoId)).length) return { imagens, aviso: 'Este empreendimento ainda não tem imagens para o WhatsApp: a mensagem vai só com o texto. Assim que as imagens forem sincronizadas, elas aparecem aqui.' };
  return { imagens, aviso: 'O modelo usado nesta mensagem não leva imagens: ela vai só com o texto.' };
}

/** O que foi de fato com uma mensagem já enviada (gravado no envio). Enviada à mão: não há como saber. */
export function imagensEnviadas(m: { provedor: string; midias: unknown; historico: { detalhe: unknown }[] }): string[] {
  if (m.provedor === 'assistido') return [];
  const gravadas = m.historico.map((h) => (h.detalhe as { imagens?: unknown } | null)?.imagens).find(Array.isArray);
  return gravadas ? linksDasMidias(gravadas.map((url: unknown) => ({ url }))) : linksDasMidias(m.midias).slice(0, 1);
}

const mesmas = (a: unknown, b: ImagemEnvio[]) => {
  const xs = Array.isArray(a) ? (a as Partial<ImagemEnvio>[]) : [];
  return xs.length === b.length && xs.every((x, i) => x?.imagemId === b[i].imagemId && x?.url === b[i].url);
};

/**
 * As imagens destes empreendimentos mudaram: refaz as mensagens que estão prontas na ficha, com o texto e as imagens de
 * agora. A que já entrou na fila de envio fica como foi preparada, e a enviada nunca muda.
 */
export async function atualizarPreparadas(empreendimentoIds: string[]): Promise<number> {
  const db = getPrisma();
  const ids = [...new Set(empreendimentoIds)];
  if (!ids.length) return 0;
  const prontas = await db.mensagemWhatsapp.findMany({
    where: { direcao: 'SAIDA', status: 'PENDENTE', chaveIdempotencia: { startsWith: 'boas-vindas:' }, lead: { empreendimentoId: { in: ids }, status: { not: 'DESCARTADO' } } },
    select: { id: true, corretorId: true, leadId: true, midias: true, lead: { select: { nome: true, empreendimentoId: true } } },
  });
  const naFila = new Set(
    (await db.tarefaFila.findMany({ where: { chaveIdempotencia: { in: prontas.map((m) => `${m.corretorId}:primeiro-contato:${m.leadId}`) }, status: { in: ['PENDENTE', 'EM_PROCESSAMENTO'] } }, select: { chaveIdempotencia: true } })).map((t) => t.chaveIdempotencia),
  );
  const corretores = new Set<string>();
  let total = 0;
  for (const m of prontas) {
    if (naFila.has(`${m.corretorId}:primeiro-contato:${m.leadId}`)) continue;
    const g = await gerarMensagem(db, { corretorId: m.corretorId, nomeCliente: m.lead!.nome, empreendimentoId: m.lead!.empreendimentoId });
    if (!g || mesmas(m.midias, g.midias)) continue;
    const { count } = await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'PENDENTE' }, data: { conteudo: g.texto, modeloId: g.modelo.id, midias: g.midias.map((x) => ({ ...x })) } });
    if (!count) continue;
    const n = Math.min(g.midias.length, MAX_IMAGENS_ENVIO);
    await registrarInteracao(db, { leadId: m.leadId!, corretorId: m.corretorId, tipo: 'MENSAGEM', descricao: n ? `Mensagem pronta atualizada com ${n === 1 ? 'a imagem' : `as ${n} imagens`} do empreendimento` : 'Mensagem pronta atualizada: o empreendimento ficou sem imagens para o WhatsApp', autor: 'Sistema' });
    corretores.add(m.corretorId);
    total++;
  }
  for (const corretorId of corretores) publicar({ tipo: 'lead', corretorId });
  return total;
}
