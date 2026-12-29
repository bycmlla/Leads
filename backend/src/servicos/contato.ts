/**
 * Primeiro contato: o que acontece depois do envio e o ENVIO ASSISTIDO.
 *
 * Envio assistido: o CRM prepara tudo e a corretora envia do WhatsApp do próprio celular, com um toque. Não usa
 * API, não automatiza o WhatsApp e não depende de aprovação. É o modo escolhido em Conexões ou o plano B quando a
 * conta da API está bloqueada. O aplicativo abre com um texto só: as duas etapas do primeiro contato vão juntas.
 *   mensagem pronta → aviso (Telegram e painel) → página com a mensagem → WhatsApp aberto e preenchido →
 *   a corretora toca em enviar → "Já enviei" registra o contato.
 * Abrir a página ou o WhatsApp não marca nada: só a confirmação de uma pessoa marca como enviada.
 */
import crypto from 'node:crypto';
import type { Lead } from '../generated/prisma/client';
import { acordarFila, FILA_ASSISTIDO, filaRegistro } from '../automacao/filas';
import { getPrisma } from '../db/client';
import { enfileirar, registrarConsumoWhatsapp, type TarefaReservada } from '../db/repositorio';
import { diaUtc } from '../lib/time';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { automacaoHabilitada, marcarExecucao, notificar, registrarAtividade, registrarInteracao } from './atividades';
import { textoCompleto, textosDeAgora } from './mensagens';
import { notificarTelegram } from './telegram';
import { contatoRepetido, linksDasMidias, pediuParaParar, travarTelefone } from './whatsapp';

// ----------------------------------------------------------------------------- depois do envio

/** Etapa do cliente, registro no GO CRM, histórico e avisos. Etapa mais avançada definida pela corretora nunca é rebaixada. */
export async function concluirPrimeiroContato(m: { corretorId: string; midias: unknown }, lead: Lead, o: { como: string; autor: string; usuarioId?: string | null; manual?: boolean; semTemplate?: boolean; extrasFalhas?: number }) {
  const db = getPrisma();
  const { corretorId } = m;
  await db.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: lead.id }, data: { primeiroContatoEm: lead.primeiroContatoEm ?? new Date() } });
    await tx.lead.updateMany({ where: { id: lead.id, etapa: 'NOVO' }, data: { etapa: 'AGUARDANDO_CONTATO' } });
    if (lead.portalOportunidadeId && (await automacaoHabilitada(corretorId, 'registro_portal')))
      await enfileirar(tx, { corretorId, fila: filaRegistro(corretorId), tipo: 'primeiro_contato', payload: { leadId: lead.id, em: Date.now() }, maxTentativas: 4, chaveIdempotencia: `registro:${lead.id}` });
    await registrarInteracao(tx, { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao: `Mensagem enviada pelo WhatsApp (${o.como})${lead.mdvop ? ` · ${lead.mdvop}` : ''}`, autor: o.autor, usuarioId: o.usuarioId });
  });
  acordarFila(filaRegistro(corretorId));
  if (!o.manual) {
    await marcarExecucao(corretorId, 'envio_whatsapp', true);
    if (o.extrasFalhas) await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao: 'A mensagem foi enviada, mas a imagem complementar não. Envie pela conversa, se quiser.', autor: 'Robô' });
    const extras = o.semTemplate ? 0 : linksDasMidias(m.midias).length - 1;
    if (extras > 0) await registrarInteracao(db, { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao: `${extras} imagem(ns) selecionada(s) além da primeira não foram enviadas: o template da Meta leva uma imagem no cabeçalho. Envie as demais pela conversa quando o cliente responder.`, autor: 'Robô' });
  }
  await registrarAtividade({ corretorId, tipo: 'MENSAGEM_ENVIADA', titulo: 'Mensagem enviada', descricao: lead.nome, gravidade: 'SUCESSO', origem: o.manual ? 'USUARIO' : 'ROBO', leadId: lead.id, evento: 'lead' });
  // Quem acabou de enviar não precisa ser avisada de que enviou.
  if (!o.manual) await notificarTelegram(corretorId, 'MENSAGEM_ENVIADA', `✅ Boas-vindas enviada para ${lead.nome ?? 'cliente'}`);
}

export async function cancelarMensagem(m: { id: string; corretorId: string }, leadId: string, motivo: string) {
  const db = getPrisma();
  const { count } = await db.mensagemWhatsapp.updateMany({ where: { id: m.id, status: 'PENDENTE' }, data: { status: 'CANCELADA', erroMensagem: motivo } });
  if (count) await registrarInteracao(db, { leadId, corretorId: m.corretorId, tipo: 'MENSAGEM', descricao: `Mensagem automática não enviada: ${motivo}`, autor: 'Robô' });
  publicar({ tipo: 'lead', corretorId: m.corretorId });
  return { cancelada: motivo };
}

/** Registra a falha e pede à corretora que faça o contato. */
export async function avisarFalha(m: { id: string; corretorId: string }, lead: Pick<Lead, 'id' | 'nome'>, erro: string) {
  const quem = lead.nome ?? 'cliente';
  const { corretorId } = m;
  await marcarExecucao(corretorId, 'envio_whatsapp', false, erro);
  await registrarInteracao(getPrisma(), { leadId: lead.id, corretorId, tipo: 'MENSAGEM', descricao: `Falha no envio pelo WhatsApp: ${erro}`, autor: 'Robô' });
  await registrarAtividade({ corretorId, tipo: 'MENSAGEM_FALHOU', titulo: 'Falha no envio da mensagem', descricao: `${quem}: ${erro}`, gravidade: 'ERRO', origem: 'ROBO', leadId: lead.id, evento: 'lead' });
  await notificar({ corretorId, tipo: 'ERRO', titulo: 'Mensagem não enviada', mensagem: `Entre em contato com ${quem}: o WhatsApp automático falhou.`, severidade: 'ERRO', chave: `envio-falhou:${m.id}`, referencia: { tipo: 'lead', id: lead.id } });
  await notificarTelegram(corretorId, 'ERRO', `⚠️ Falha ao enviar WhatsApp para ${quem}: ${erro}`);
  return { falhou: erro };
}

// ----------------------------------------------------------------------------- envio assistido

/** A API não pode enviar (conta ou modelo com problema) e nada chegou ao cliente: a corretora assume este envio. */
export async function passarParaCorretora(m: { id: string; corretorId: string }, leadId: string, motivo: string) {
  const { corretorId } = m;
  const passou = await getPrisma().$transaction(async (tx) => {
    const { count } = await tx.mensagemWhatsapp.updateMany({ where: { id: m.id, status: { in: ['PENDENTE', 'FALHOU'] } }, data: { status: 'PENDENTE', provedor: 'assistido', enviadaEm: null, erroCodigo: null, erroMensagem: null } });
    if (!count) return false;
    await registrarInteracao(tx, { leadId, corretorId, tipo: 'MENSAGEM', descricao: `Envio automático indisponível (${motivo}). A mensagem ficou pronta para a corretora enviar.`, autor: 'Robô' });
    await enfileirar(tx, { corretorId, fila: FILA_ASSISTIDO, tipo: 'avisar_corretora', payload: { mensagemId: m.id }, chaveIdempotencia: `assistido:${leadId}` });
    return true;
  });
  acordarFila(FILA_ASSISTIDO);
  publicar({ tipo: 'lead', corretorId });
  return passou ? { assistido: motivo } : { ignorada: 'mensagem já processada' };
}

const VALIDADE_LINK_MS = 48 * 3600_000;
const assinar = (dados: string) => crypto.createHmac('sha256', AMBIENTE.chaveCifra).update(`envio-assistido:${dados}`).digest().subarray(0, 16).toString('base64url');

/** Link pessoal da mensagem: abre sem login, só para esta mensagem e por 48 h. */
export function criarTokenEnvio(mensagemId: string, agora = Date.now()): string {
  const dados = `${Buffer.from(mensagemId.replace(/-/g, ''), 'hex').toString('base64url')}.${Math.floor((agora + VALIDADE_LINK_MS) / 1000).toString(36)}`;
  return `${dados}.${assinar(dados)}`;
}

export function lerTokenEnvio(token: string, agora = Date.now()): string | null {
  const m = /^([\w-]{22})\.([0-9a-z]{6,8})\.([\w-]{22})$/.exec(token);
  if (!m) return null;
  const esperado = Buffer.from(assinar(`${m[1]}.${m[2]}`));
  if (!crypto.timingSafeEqual(esperado, Buffer.from(m[3])) || parseInt(m[2], 36) * 1000 < agora) return null;
  return Buffer.from(m[1], 'base64url').toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/**
 * O wa.me não anexa arquivo. Com LINK_PREVIA_URL, o link do site é trocado por um endereço que leva à mesma página e
 * mostra a imagem do empreendimento na prévia da conversa.
 */
export function textoParaEnvioManual(texto: string, emp: { slug: string | null; linkSite: string | null } | null | undefined, temImagem: boolean): string {
  if (!AMBIENTE.linkPrevia || !emp?.slug || !emp.linkSite || !temImagem) return texto;
  return texto.split(emp.linkSite).join(`${AMBIENTE.linkPrevia}/e/${encodeURIComponent(emp.slug)}`);
}

export const linkWaMe = (telefone: string, texto: string) => `https://wa.me/${telefone.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}`;

/** Tudo o que a página de envio mostra. */
export async function carregarEnvioAssistido(mensagemId: string) {
  const m = await getPrisma().mensagemWhatsapp.findUnique({ where: { id: mensagemId }, include: { modelo: true, lead: { include: { empreendimento: { select: { nome: true, nomeComercial: true, slug: true, linkSite: true } } } } } });
  if (!m?.lead || m.direcao !== 'SAIDA') return null;
  const imagens = linksDasMidias(m.midias);
  const etapas = await textosDeAgora(getPrisma(), m);
  const completo = textoCompleto(etapas.texto, etapas.segunda);
  const texto = textoParaEnvioManual(completo, m.lead.empreendimento, imagens.length > 0);
  return {
    status: m.status,
    enviadaEm: m.enviadaEm,
    /** A API ficou sem resposta: pode ter chegado ao cliente. */
    incerto: m.status === 'FALHOU' && m.erroCodigo === 'INCERTO',
    cliente: m.lead.nome,
    telefone: m.telefone,
    empreendimento: m.lead.empreendimento?.nomeComercial ?? m.lead.empreendimento?.nome ?? m.lead.empreendimentoTexto,
    texto,
    imagem: imagens[0] ?? null,
    /** A imagem já vai na prévia do link? Se não, a corretora precisa anexá-la. */
    imagemNoLink: texto !== completo,
    whatsapp: linkWaMe(m.telefone, texto),
    repetido: m.status === 'PENDENTE' ? await contatoRepetido(getPrisma(), { ...m, empreendimentoId: m.lead.empreendimentoId }) : null,
  };
}

/** Fila do envio assistido: avisa a corretora, uma vez por cliente, com o botão que abre a mensagem pronta. */
export async function avisarCorretora(t: TarefaReservada): Promise<Record<string, unknown>> {
  const db = getPrisma();
  const m = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: (t.payload as { mensagemId: string }).mensagemId }, include: { lead: { include: { empreendimento: { select: { nome: true } } } } } });
  const { corretorId, lead } = m;
  if (!lead) return { ignorada: 'mensagem sem lead' };
  if (m.status !== 'PENDENTE') return { ignorada: `mensagem já está ${m.status}` };
  if (await pediuParaParar(corretorId, m.telefone)) return cancelarMensagem(m, lead.id, 'o cliente pediu para não receber mensagens.');
  const repetido = await contatoRepetido(db, { ...m, empreendimentoId: lead.empreendimentoId });
  if (repetido) return cancelarMensagem(m, lead.id, repetido);

  const quem = lead.nome ?? 'Cliente sem nome';
  const emp = lead.empreendimento?.nome ?? lead.empreendimentoTexto;
  const url = AMBIENTE.urlPublica ? `${AMBIENTE.urlPublica}/w/${criarTokenEnvio(m.id)}` : null;
  const tg = await notificarTelegram(corretorId, null, `📲 Mensagem pronta para ${quem}${emp ? `\n${emp}` : ''}\n\n${url ? 'Toque no botão, confira e envie pelo seu WhatsApp.' : 'Abra a ficha do cliente no painel para enviar.'}`, {
    foto: linksDasMidias(m.midias)[0],
    ...(url ? { botao: { texto: 'Enviar pelo WhatsApp', url } } : {}),
  });
  await notificar({ corretorId, tipo: 'SISTEMA', titulo: `Envie a mensagem para ${quem}`, mensagem: `${emp ? `${emp} · ` : ''}A mensagem está pronta na ficha do cliente.`, chave: `enviar-mensagem:${m.id}`, referencia: { tipo: 'lead', id: lead.id } });
  // O sino já avisou (uma vez só); o Telegram fora do ar é tentado de novo.
  if (tg.temporario && t.tentativas < t.max_tentativas) throw new Error(tg.mensagem);
  return { telegram: tg.ok, detalhe: tg.mensagem };
}

export type Confirmacao = { ok: true } | { ok: false; motivo: string };

/** A corretora informa que enviou pelo celular. Uma vez por mensagem; depois disso a API nunca mais a envia. */
export async function confirmarEnvioManual(mensagemId: string, autor: { id: string | null; nome: string } | null): Promise<Confirmacao> {
  const db = getPrisma();
  const m = await db.mensagemWhatsapp.findUnique({ where: { id: mensagemId }, include: { lead: true, modelo: true } });
  if (!m?.lead || m.direcao !== 'SAIDA') return { ok: false, motivo: 'Mensagem não encontrada.' };
  const agora = new Date();
  const etapas = await textosDeAgora(db, m);
  const confirmou = await db.$transaction(async (tx) => {
    // Mesma trava do envio automático: os dois nunca acontecem juntos.
    await travarTelefone(tx, m.corretorId, m.telefone);
    const { count } = await tx.mensagemWhatsapp.updateMany({ where: { id: m.id, status: { in: ['PENDENTE', 'FALHOU'] } }, data: { status: 'ENVIADA', provedor: 'assistido', conteudo: textoCompleto(etapas.texto, etapas.segunda), segundaTexto: null, segundaStatus: null, enviadaEm: agora, erroCodigo: null, erroMensagem: null } });
    if (count) await tx.statusMensagemHistorico.create({ data: { mensagemId: m.id, status: 'ENVIADA', ocorridoEm: agora, detalhe: { origem: 'corretora', confirmadoPor: autor?.nome ?? 'link do aviso' } } });
    return count > 0;
  });
  if (!confirmou) {
    const { status } = await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: m.id }, select: { status: true } });
    return { ok: false, motivo: status === 'ENFILEIRADA' ? 'O envio automático desta mensagem está em andamento.' : status === 'CANCELADA' ? 'Esta mensagem foi cancelada.' : 'Esta mensagem já estava registrada como enviada.' };
  }
  await registrarConsumoWhatsapp(db, m.corretorId, diaUtc(agora), { enviadas: 1 }, 'TOTAL', 'assistido');
  await concluirPrimeiroContato(m, m.lead, { como: 'confirmada pela corretora', autor: autor?.nome ?? 'Corretora', usuarioId: autor?.id, manual: true });
  publicar({ tipo: 'lead', corretorId: m.corretorId });
  return { ok: true };
}
