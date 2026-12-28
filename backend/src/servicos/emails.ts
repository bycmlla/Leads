/**
 * E-mails de aviso pelo Resend (https://resend.com), sem SDK. Vão pela fila durável: o Resend fora do ar não perde o
 * aviso, e a chave de idempotência impede mandar o mesmo duas vezes.
 *
 * Só funciona com RESEND_API_KEY e EMAIL_REMETENTE no servidor. Sem elas nada é enviado (o aviso continua no painel e
 * no Telegram).
 */
import { acordarFila, FILA_EMAILS } from '../automacao/filas';
import { getPrisma } from '../db/client';
import { chaveEstavel } from '../db/normalize';
import { enfileirar, registrarOcorrencia, type TarefaReservada } from '../db/repositorio';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';

export interface Email {
  para: string;
  assunto: string;
  texto: string;
  html: string;
}

/** Depois disso o aviso não serve mais (ex.: servidor passou horas fora do ar). */
const VALIDADE_MS = 6 * 3600_000;

export const emailConfigurado = () => !!(AMBIENTE.resendChave && AMBIENTE.emailRemetente);

/** `chave` identifica o aviso: repetir a chamada não cria outro e-mail para o mesmo destinatário. */
export async function enfileirarEmail(corretorId: string, chave: string, e: Email): Promise<boolean> {
  if (!emailConfigurado()) return false;
  const { criada } = await enfileirar(getPrisma(), { corretorId, fila: FILA_EMAILS, tipo: 'email', payload: { ...e, em: Date.now() }, maxTentativas: 6, chaveIdempotencia: `email:${chave}:${chaveEstavel(e.para).slice(0, 16)}` });
  acordarFila(FILA_EMAILS);
  return criada;
}

/** Fila de e-mails. Recusa definitiva do Resend (endereço ou remetente inválido) não é repetida. */
export async function enviarEmail(t: TarefaReservada): Promise<Record<string, unknown>> {
  const p = t.payload as Email & { em: number };
  if (Date.now() - p.em > VALIDADE_MS) return { ignorado: 'aviso antigo' };
  if (!emailConfigurado()) return { ignorado: 'e-mail não configurado' };
  let res: Response;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${AMBIENTE.resendChave}`, 'Content-Type': 'application/json', 'Idempotency-Key': t.id },
      body: JSON.stringify({ from: AMBIENTE.emailRemetente, to: [p.para], subject: p.assunto, html: p.html, text: p.texto }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new Error(`Resend sem resposta: ${safeError(e, [AMBIENTE.resendChave!])}`);
  }
  const dados = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (res.ok) return { id: dados.id ?? null };
  const erro = `Resend recusou o e-mail (${res.status}): ${(dados.message ?? 'sem detalhe').slice(0, 200)}`;
  if (res.status === 429 || res.status >= 500) throw new Error(erro);
  await registrarOcorrencia(getPrisma(), { corretorId: t.corretor_id, severidade: 'ERRO', categoria: 'INTERNO', codigo: 'EMAIL_RECUSADO', mensagem: erro }).catch(() => undefined);
  console.error(`[email] ${erro}`);
  return { recusado: res.status };
}

// ----------------------------------------------------------------------------- aparência

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Monta o e-mail com a identidade do sistema. `paragrafos` são textos puros. */
export function montarEmail(o: { para: string; assunto: string; titulo: string; paragrafos: string[]; botao?: { texto: string; url: string } | null }): Email {
  const p = (t: string) => `<p style="margin:0 0 16px;font:16px/1.6 Arial,Helvetica,sans-serif;color:#3b2f33">${esc(t)}</p>`;
  const botao = o.botao
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="border-radius:8px;background:#650d27"><a href="${esc(o.botao.url)}" style="display:inline-block;padding:14px 26px;font:bold 15px Arial,Helvetica,sans-serif;color:#ffffff;text-decoration:none">${esc(o.botao.texto)}</a></td></tr></table><p style="margin:0 0 4px;font:13px/1.5 Arial,Helvetica,sans-serif;color:#7a6c70">Se o botão não abrir, copie este endereço: ${esc(o.botao.url)}</p>`
    : '';
  return {
    para: o.para,
    assunto: o.assunto,
    texto: [o.titulo, '', ...o.paragrafos.flatMap((x) => [x, '']), ...(o.botao ? [`${o.botao.texto}: ${o.botao.url}`, ''] : []), 'Dione Menezes · Portal de relacionamento'].join('\n'),
    html: `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px 12px;background:#f8f4ee"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e6d8c3;border-radius:14px"><tr><td style="padding:22px 28px;border-bottom:2px solid #c9a66b;font:600 13px Arial,Helvetica,sans-serif;letter-spacing:.12em;color:#650d27;text-transform:uppercase">Dione Menezes</td></tr><tr><td style="padding:28px"><h1 style="margin:0 0 18px;font:600 22px/1.3 Georgia,'Times New Roman',serif;color:#650d27">${esc(o.titulo)}</h1>${o.paragrafos.map(p).join('')}${botao}</td></tr></table><p style="margin:14px 0 0;font:12px Arial,Helvetica,sans-serif;color:#8d7f83">Aviso automático do Dione CRM</p></td></tr></table></body></html>`,
  };
}
