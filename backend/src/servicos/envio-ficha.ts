/**
 * Botão "Enviar pelo WhatsApp" da ficha: a mensagem pronta sai na hora para o celular do cliente, pelo WhatsApp
 * conectado, com as imagens, sem abrir o aplicativo; o link segue logo depois, na segunda mensagem. Vale no modo de teste e no modo produção, porque é uma pessoa que
 * manda, um cliente por vez. O resto segue as regras do envio automático: descartado, pedido para parar e limite do dia.
 * "Testar envio com último lead aceito", em Conexões (administração), usa este mesmo envio: o cliente nunca recebe duas vezes.
 */
import { getPrisma } from '../db/client';
import { variantesTelefone } from '../db/normalize';
import { conflito, ErroHttp } from '../servidor/http';
import { conexoesWhatsapp } from '../whatsapp/baileys/conexao';
import { MAX_IMAGENS_ENVIO } from '../whatsapp/midia';
import { provedorEscolhido, semTemplate } from '../whatsapp/provedores';
import { concluirPrimeiroContato } from './contato';
import { textosDeAgora } from './mensagens';
import { contaSuspensa, enviarMensagemGravada, imagensConferidas, pediuParaParar, registrarBloqueio, usoDoDia } from './whatsapp';

const mensagemDoLead = (leadId: string) => getPrisma().mensagemWhatsapp.findFirst({ where: { leadId, direcao: 'SAIDA' }, orderBy: { criadoEm: 'desc' }, include: { lead: true, modelo: true } });

/** Pode sair agora para o cliente? Se não, o erro diz por quê. */
async function conferirEnvio(m: Awaited<ReturnType<typeof mensagemDoLead>>) {
  if (!m?.lead) throw new ErroHttp(404, 'Este lead ainda não tem mensagem pronta.', 'NAO_ENCONTRADO');
  const { corretorId, lead } = m;
  if (m.status !== 'PENDENTE' && m.status !== 'FALHOU') throw conflito(m.status === 'CANCELADA' ? 'Esta mensagem foi cancelada.' : 'Esta mensagem já foi enviada ou está sendo enviada.', 'JA_PROCESSADA');
  if (lead.status === 'DESCARTADO') throw conflito('Este lead foi descartado no Portal GO e não recebe mensagem.', 'DESCARTADO');
  if (!semTemplate(await provedorEscolhido(corretorId))) throw conflito('O envio direto pela ficha usa o WhatsApp conectado por QR Code. Conecte em "Meu WhatsApp".', 'PROVEDOR');
  if (!conexoesWhatsapp.conectado(corretorId)) throw conflito('O WhatsApp não está conectado. Conecte em "Meu WhatsApp" e tente de novo.', 'DESCONECTADO');

  if (m.status === 'FALHOU' && m.erroCodigo === 'INCERTO') throw conflito('O WhatsApp não confirmou o envio anterior. Confira a conversa no celular antes de enviar de novo.', 'INCERTO');
  if (await pediuParaParar(corretorId, m.telefone)) throw conflito('Este cliente pediu para não receber mensagens.', 'PEDIU_PARA_PARAR');
  if (lead.telefone && !variantesTelefone(lead.telefone).includes(m.telefone)) throw conflito('O telefone do cliente mudou depois que a mensagem foi preparada.', 'TELEFONE_MUDOU');
  const suspensa = await contaSuspensa(corretorId);
  if (suspensa) throw conflito(`O WhatsApp está com o envio suspenso (código ${suspensa.codigo}): ${suspensa.motivo}`, 'SUSPENSO');
  const uso = await usoDoDia(corretorId);
  if (uso.usadas >= uso.limite) throw conflito(`O limite de ${uso.limite} primeiros contatos de hoje já foi atingido.`, 'LIMITE');
  return { m, lead };
}

/** O que o cliente vai receber, para conferir antes. `impedimento`: por que não dá para enviar agora (null = dá). */
export async function previaParaCliente(leadId: string) {
  const m = await mensagemDoLead(leadId);
  const impedimento = await conferirEnvio(m).then(() => null, (e: unknown) => {
    if (e instanceof ErroHttp) return e.message;
    throw e;
  });
  const etapas = m ? await textosDeAgora(getPrisma(), m) : null;
  return {
    leadId,
    nome: m?.lead?.nome ?? null,
    telefone: m?.telefone ?? null,
    texto: etapas?.texto ?? null,
    /** Vai logo depois, em outra mensagem. */
    segunda: etapas?.segunda ?? null,
    imagens: m?.lead ? (await imagensConferidas(m.midias, m.lead.empreendimentoId)).slice(0, MAX_IMAGENS_ENVIO) : [],
    impedimento,
  };
}

export async function enviarPelaFicha(leadId: string, usuario: { id: string; nome: string }): Promise<{ mensagem: string }> {
  const db = getPrisma();
  const { m, lead } = await conferirEnvio(await mensagemDoLead(leadId));
  // Falhou antes, com resposta clara do WhatsApp: nada chegou, então pode tentar de novo.
  if (m.status === 'FALHOU') await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'FALHOU', NOT: { erroCodigo: 'INCERTO' } }, data: { status: 'PENDENTE', erroCodigo: null, erroMensagem: null } });
  const r = await enviarMensagemGravada(m.id, { porPessoa: true });
  if (!r.ok) {
    if (r.escopo === 'conta') await registrarBloqueio(m.corretorId, r.erroCodigo ?? 'CONTA', r.erro ?? 'conta impedida de enviar');
    throw conflito(r.erro ?? 'O WhatsApp não aceitou a mensagem.', r.erroCodigo ?? 'NAO_ENVIADA');
  }
  await concluirPrimeiroContato(m, lead, { como: 'enviada pela ficha', autor: usuario.nome, usuarioId: usuario.id, manual: true });
  return { mensagem: `Mensagem enviada para ${lead.nome ?? 'o cliente'}${r.extrasFalhas ? ', mas a segunda imagem não foi' : ''}.${m.segundaTexto ? ' O link vai logo em seguida, na segunda mensagem.' : ''} A entrega e a leitura aparecem na ficha do cliente.` };
}
