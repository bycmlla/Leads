/**
 * Páginas públicas, sem login (fora de /api):
 *
 *   GET  /w/:token          mensagem pronta para a corretora enviar (o link chega no Telegram dela)
 *   POST /w/:token/enviado  "Já enviei": o único passo que altera alguma coisa
 *   GET  /e/:slug           link do empreendimento com a imagem na prévia da conversa; leva à página do site
 *
 * Abrir um link não altera nada: aplicativos de mensagem visitam endereços sozinhos para montar a prévia.
 */
import { Router, type Response } from 'express';
import { getPrisma } from '../db/client';
import { carregarEnvioAssistido, confirmarEnvioManual, lerTokenEnvio } from '../servicos/contato';
import { imagensParaEnvio } from '../servicos/mensagens';
import { AMBIENTE } from './ambiente';
import { rota } from './http';

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CSP = "default-src 'none'; img-src https:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const ESTILO = `
:root{color-scheme:light dark;--fundo:#f4f5f7;--cartao:#fff;--texto:#16202b;--suave:#5a6672;--borda:#dde1e6;--acao:#0b7a43;--acao-texto:#fff;--aviso:#fff4d6;--aviso-texto:#5c4300}
@media(prefers-color-scheme:dark){:root{--fundo:#11161c;--cartao:#1a2129;--texto:#eef1f4;--suave:#a5b0bb;--borda:#2e3843;--acao:#2fb673;--acao-texto:#06200f;--aviso:#3a2f10;--aviso-texto:#ffe3a1}}
*{box-sizing:border-box}body{margin:0;background:var(--fundo);color:var(--texto);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:480px;margin:0 auto;padding:24px 16px 40px}h1{font-size:1.35rem;line-height:1.25;margin:0 0 4px}p{margin:0 0 12px}.suave{color:var(--suave)}
.cartao{background:var(--cartao);border:1px solid var(--borda);border-radius:12px;overflow:hidden;margin:16px 0}.cartao img{display:block;width:100%;max-height:260px;object-fit:cover}
.texto{padding:14px 16px;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}.aviso{background:var(--aviso);color:var(--aviso-texto);border-radius:10px;padding:12px 14px}
.botao{display:block;width:100%;min-height:48px;padding:12px 16px;border-radius:10px;border:1px solid var(--acao);background:var(--acao);color:var(--acao-texto);font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
.botao.secundario{background:transparent;color:var(--texto);border-color:var(--borda)}.botao:focus-visible,a:focus-visible{outline:3px solid var(--acao);outline-offset:2px}form{margin:12px 0 0}a{color:inherit}`;

function pagina(res: Response, status: number, titulo: string, corpo: string, cabeca = '') {
  res
    .status(status)
    .set({ 'Content-Security-Policy': CSP, 'X-Robots-Tag': 'noindex, nofollow' })
    .type('html')
    .send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titulo)}</title>${cabeca}<style>${ESTILO}</style></head><body><main>${corpo}</main></body></html>`);
}

const SITUACAO: Record<string, string> = {
  ENFILEIRADA: 'O envio automático desta mensagem está em andamento.',
  CANCELADA: 'Esta mensagem foi cancelada e não deve ser enviada.',
};

/** Imagem no formato da prévia dos aplicativos (1200×630). Só a Cloudinary sabe redimensionar pelo endereço. */
export const imagemDaPrevia = (url: string) => (url.startsWith('https://res.cloudinary.com/') ? url.replace('/image/upload/', '/image/upload/w_1200,h_630,c_fill,q_auto,f_jpg/') : url);

export function criarPaginas(): Router {
  const r = Router();
  const invalido = (res: Response) => pagina(res, 404, 'Link expirado', '<h1>Este link não vale mais</h1><p class="suave">Ele funciona por 48 horas. Abra a ficha do cliente no painel para enviar a mensagem.</p>');

  r.get(
    '/w/:token',
    rota(async (req, res) => {
      const id = lerTokenEnvio(String(req.params.token));
      const m = id ? await carregarEnvioAssistido(id) : null;
      if (!m) return invalido(res);
      const cliente = m.cliente ?? 'Cliente sem nome';
      const topo = `<h1>${esc(cliente)}</h1><p class="suave">${esc([m.empreendimento, m.telefone.replace(/^\+55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3')].filter(Boolean).join(' · '))}</p>`;
      if (m.status !== 'PENDENTE' && m.status !== 'FALHOU') {
        const quando = m.enviadaEm?.toLocaleString('pt-BR', { timeZone: AMBIENTE.fusoPadrao, dateStyle: 'short', timeStyle: 'short' });
        return pagina(res, 200, cliente, `${topo}<p class="aviso" role="status">${esc(SITUACAO[m.status] ?? `Mensagem registrada como enviada${quando ? ` em ${quando}` : ''}.`)}</p>`);
      }
      const avisos = [
        ...(m.repetido ? [`Atenção: ${m.repetido}`] : []),
        ...(m.incerto ? ['O envio automático ficou sem confirmação. Confira a conversa antes de enviar de novo.'] : []),
      ];
      pagina(
        res,
        200,
        cliente,
        `${topo}${avisos.map((a) => `<p class="aviso" role="status">${esc(a)}</p>`).join('')}
<div class="cartao">${m.imagem ? `<img src="${esc(m.imagem)}" alt="Imagem de ${esc(m.empreendimento ?? 'empreendimento')}">` : ''}<p class="texto">${esc(m.texto)}</p></div>
<a class="botao" href="${esc(m.whatsapp)}" target="_blank" rel="noopener noreferrer">Abrir no WhatsApp</a>
${m.imagem && !m.imagemNoLink ? `<p class="suave" style="margin-top:12px">A imagem não vai junto. <a href="${esc(m.imagem)}" target="_blank" rel="noopener noreferrer">Abra a imagem</a> para salvar e anexar na conversa.</p>` : ''}
<form method="post" action="/w/${esc(String(req.params.token))}/enviado"><button class="botao secundario" type="submit">Já enviei</button></form>
<p class="suave" style="margin-top:12px">Toque em “Já enviei” depois de enviar. Isso registra o contato e evita mensagem repetida.</p>`,
      );
    }),
  );

  r.post(
    '/w/:token/enviado',
    rota(async (req, res) => {
      const token = String(req.params.token);
      const id = lerTokenEnvio(token);
      if (!id) return invalido(res);
      await confirmarEnvioManual(id, null); // repetir não muda nada: a página mostra a situação atual
      res.redirect(303, `/w/${token}`);
    }),
  );

  r.get(
    '/e/:slug',
    rota(async (req, res) => {
      const db = getPrisma();
      const e = await db.empreendimento.findFirst({ where: { slug: String(req.params.slug), ativo: true, statusRevisao: 'APROVADO' }, select: { id: true, nome: true, nomeComercial: true, cidade: true, bairro: true, resumoCurto: true, linkSite: true } });
      if (!e?.linkSite || !/^https:\/\//i.test(e.linkSite)) return pagina(res, 404, 'Empreendimento não encontrado', '<h1>Empreendimento não encontrado</h1>');
      const nome = e.nomeComercial ?? e.nome;
      const descricao = e.resumoCurto ?? [e.bairro, e.cidade].filter(Boolean).join(', ');
      const imagem = (await imagensParaEnvio(db, e.id))[0]?.url;
      const og = (p: string, v: string | null | undefined) => (v ? `<meta property="og:${p}" content="${esc(v)}">` : '');
      res.set('Cache-Control', 'public, max-age=300');
      pagina(
        res,
        200,
        nome,
        `<h1>${esc(nome)}</h1><p><a href="${esc(e.linkSite)}">Abrir a página do empreendimento</a></p>`,
        `${og('type', 'website')}${og('title', nome)}${og('description', descricao)}${og('image', imagem && imagemDaPrevia(imagem))}${og('url', AMBIENTE.linkPrevia && `${AMBIENTE.linkPrevia}/e/${encodeURIComponent(String(req.params.slug))}`)}<meta name="twitter:card" content="summary_large_image"><meta http-equiv="refresh" content="0;url=${esc(e.linkSite)}">`,
      );
    }),
  );
  return r;
}
