/**
 * Notificações pelo Telegram (Bot API oficial). Token do bot cifrado em integracoes_corretor.
 * Só envia se a integração estiver ATIVA, configurada e o evento estiver na lista escolhida.
 */
import { getPrisma } from '../db/client';
import { safeError } from '../lib/redact';
import { atualizarEstadoIntegracao, lerIntegracao, lerSegredos, salvarIntegracao } from './integracoes';

export type EventoTelegram = 'NOVO_LEAD' | 'LEAD_ACEITO' | 'MENSAGEM_ENVIADA' | 'RESPOSTA_CLIENTE' | 'ERRO' | 'SESSAO_EXPIRADA' | 'ROBO_PARADO' | 'LEMBRETE';

async function chamar<T>(token: string, metodo: string, corpo?: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
    method: corpo ? 'POST' : 'GET',
    headers: corpo ? { 'Content-Type': 'application/json' } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const dados = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!res.ok || !dados.ok) throw new Error(dados.description ?? `Telegram respondeu ${res.status}`);
  return dados.result as T;
}

/** Valida o token (getMe) e devolve o @ do bot. */
export async function testarBot(corretorId: string): Promise<{ ok: boolean; mensagem: string }> {
  const s = await lerSegredos(corretorId, 'TELEGRAM').catch(() => null);
  if (!s?.botToken) return { ok: false, mensagem: 'Cadastre o token do bot antes de testar.' };
  try {
    const me = await chamar<{ username: string }>(s.botToken, 'getMe');
    await atualizarEstadoIntegracao(corretorId, 'TELEGRAM', 'CONECTADO', `Bot @${me.username} respondeu.`);
    await salvarIntegracao(corretorId, 'TELEGRAM', { config: { nomeBot: `@${me.username}` } });
    return { ok: true, mensagem: `Bot @${me.username} conectado.` };
  } catch (e) {
    const msg = safeError(e, [s.botToken]);
    await atualizarEstadoIntegracao(corretorId, 'TELEGRAM', 'ERRO', `Falha ao validar o bot: ${msg}`);
    return { ok: false, mensagem: `O Telegram recusou o token: ${msg}` };
  }
}

export async function enviarTelegram(corretorId: string, texto: string, opcoes: { evento?: EventoTelegram; forcar?: boolean } = {}): Promise<{ ok: boolean; mensagem: string }> {
  const integ = await lerIntegracao(corretorId, 'TELEGRAM');
  const s = await lerSegredos(corretorId, 'TELEGRAM').catch(() => null);
  const chatId = integ.config.chatId as string | undefined;
  if (!s?.botToken || !chatId) return { ok: false, mensagem: 'Telegram não configurado.' };
  if (!opcoes.forcar) {
    if (!integ.ativo) return { ok: false, mensagem: 'Notificações do Telegram desativadas.' };
    const eventos = (integ.config.eventos as string[]) ?? [];
    if (opcoes.evento && !eventos.includes(opcoes.evento)) return { ok: false, mensagem: 'Evento não selecionado para o Telegram.' };
  }
  try {
    await chamar(s.botToken, 'sendMessage', { chat_id: chatId, text: texto.slice(0, 4000), disable_web_page_preview: true });
    return { ok: true, mensagem: 'Notificação enviada ao Telegram.' };
  } catch (e) {
    const msg = safeError(e, [s.botToken]);
    await atualizarEstadoIntegracao(corretorId, 'TELEGRAM', 'ERRO', `Falha no último envio: ${msg}`);
    return { ok: false, mensagem: `Falha ao enviar ao Telegram: ${msg}` };
  }
}

/** Envio condicionado à automação "notificacoes_telegram" estar habilitada (não lança erro). */
export async function notificarTelegram(corretorId: string, evento: EventoTelegram, texto: string) {
  const a = await getPrisma().automacaoCorretor.findUnique({ where: { corretorId_chave: { corretorId, chave: 'notificacoes_telegram' } } });
  if (!a?.habilitada) return { ok: false, mensagem: 'Automação de Telegram desligada.' };
  return enviarTelegram(corretorId, texto, { evento }).catch((e) => ({ ok: false, mensagem: safeError(e) }));
}
