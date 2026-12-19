/**
 * Aceite de leads contra um PORTAL FALSO local (nunca o Portal GO): mesmas janelas, ids, SignalR e PATCH do
 * código do portal (MD.Portal.SignalRNewLead.js). Prova a lógica do robô; não substitui a validação ao vivo.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { SessaoPortalRobo } from '../automacao/portal';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { criarCorretor } from '../servicos/corretores';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:portal');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

const CONTATO = crypto.randomUUID();
interface Opp { id: string; mdvop: string; nome: string; emp: string; criado: Date; aceita: boolean; visivel: boolean; recusar?: boolean }
const opps: Opp[] = [];
const patches: string[] = [];
const online: string[] = [];
const sockets = new Set<Duplex>();

const dataPortal = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
};

const COMUM = `
window.Microsoft={Dynamic365:{Portal:{User:{contactId:'${CONTATO}'}}}};
window.MD={Portal:{SignalRNewLead:{connection:{connectionState:'Connected'}}}};
async function aceitar(modal,id){
  const r=await fetch('/_api/opportunities('+id+')',{method:'PATCH',body:'{}'});
  if(r.ok) document.getElementById(modal)?.remove();
}
function janela(prefixo,titulo,id,texto,acao){
  const m=prefixo+id, d=document.createElement('div'); d.id=m; d.className='modal md-modal-newLead fade in';
  d.style.cssText='position:fixed;inset:0;background:#fff';
  d.innerHTML='<h1 class="modal-title-alerta">'+titulo+'</h1><button type="button" id="md-proximo">'+texto+'</button><button type="button" id="md-registrar">Recusar</button>';
  d.querySelector('#md-proximo').onclick=()=>acao(m,id); d.querySelector('#md-registrar').onclick=()=>fetch('/recusou',{method:'POST'});
  document.body.appendChild(d);
}`;
const HOME = `<html><body><a id="md-inicio" title="Offline">.</a><script>${COMUM}
if(!sessionStorage.getItem('firstLogin')){sessionStorage.setItem('firstLogin','true');
  fetch('/api/contato-atualizar-disponibilidade?disponibilidade=true',{method:'POST'}).then(r=>{if(r.ok)document.getElementById('md-inicio').title='Online'}).catch(()=>{});}
else document.getElementById('md-inicio').title='Online';
const ws=new WebSocket('ws://'+location.host+'/client/');
ws.onmessage=e=>{for(const p of e.data.split('\\x1e').filter(Boolean)){const m=JSON.parse(p).arguments[0];
  if(m.usuarioid!=='${CONTATO}')continue;
  if(m.tipomensagem==='Lead-aceitar') setTimeout(()=>janela('md-modal-openLead-00','Novo Lead para ser aceito!',m.leadid,'Aceitar',aceitar),200);
  if(m.tipomensagem==='Lead-atender') janela('md-modal-openLead-00','Aonde deseja abrir o novo Lead!',m.leadid,'Abrir na Aba Atual',()=>fetch('/abriu-errado',{method:'POST'}));
}};</script></body></html>`;

const grade = () => `<html><body><script>${COMUM}</script><div class="entity-grid entitylist"><table><tbody>${opps
  .filter((o) => o.visivel)
  .map((o) => `<tr data-id="${o.id}">${Object.entries({ md_id_oportunidade: o.mdvop, customerid: o.nome, md_empreendimentoid: o.emp, md_canaldeorigemid: 'Site', md_telefone_contato: '(71) 90000-0001', md_etapa: 'LEAD', createdon: dataPortal(o.criado) })
    .map(([k, v]) => `<td data-attribute="${k}">${v}</td>`)
    .join('')}<td><a href="/oportunidades/detalhes-oportunidade/?id=${o.id}">abrir</a></td></tr>`)
  .join('')}</tbody></table></div></body></html>`;
const ficha = (o: Opp) => `<html><body><input id="md_id_oportunidade" value="${o.mdvop}"><input id="md_nomecontato" value="${o.nome}"><input id="md_telefonecontato" value="71900000001"><input id="md_emailcontato" value="cliente@exemplo.test"><script>${COMUM}
${o.aceita ? '' : `setTimeout(()=>janela('md-modal-newLead-00','Lead ainda não aceito!','${o.id}','Aceitar',aceitar),300);`}</script></body></html>`;

const servidor = http.createServer((req, res) => {
  const u = new URL(req.url!, 'http://x');
  const html = (c: string) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(c);
  const patch = /^\/_api\/opportunities\((.+)\)$/.exec(u.pathname);
  if (req.method === 'PATCH' && patch) {
    const o = opps.find((x) => x.id === patch[1])!;
    patches.push(o.mdvop);
    if (o.recusar) return res.writeHead(403).end();
    o.aceita = o.visivel = true;
    return res.writeHead(204).end();
  }
  if (req.method === 'POST') {
    online.push(u.pathname);
    return res.writeHead(200).end();
  }
  if (u.pathname.startsWith('/oportunidades/detalhes')) return html(ficha(opps.find((o) => o.id === u.searchParams.get('id'))!));
  if (u.pathname.startsWith('/oportunidades')) return html(grade());
  return html(HOME);
});
servidor.on('upgrade', (req, s) => {
  const chave = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${chave}\r\n\r\n`);
  sockets.add(s);
  s.on('close', () => sockets.delete(s)).on('error', () => sockets.delete(s));
});
function ofertar(tipomensagem: string, leadid: string, usuarioid = CONTATO) {
  const b = Buffer.from(JSON.stringify({ type: 1, target: 'newMessage', arguments: [{ tipomensagem, leadid, usuarioid }] }) + '\x1e');
  const cab = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]);
  for (const s of sockets) s.write(Buffer.concat([cab, b]));
}
const nova = (n: number, x: Partial<Opp> = {}): Opp => {
  const o: Opp = { id: crypto.randomUUID(), mdvop: `MDVOP-80000${n}`, nome: `Cliente Fictício ${n}`, emp: 'Mood BA Teste Sol', criado: new Date(), aceita: false, visivel: false, ...x };
  opps.push(o);
  return o;
};
async function ate<T>(fn: () => Promise<T | null | undefined | false>, ms = 25_000): Promise<T> {
  const fim = Date.now() + ms;
  for (;;) {
    const r = await fn();
    if (r) return r;
    if (Date.now() > fim) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 250));
  }
}

describe('aceite de leads (portal falso)', { timeout: 120_000 }, () => {
  let corretorId = '';
  let liberado = true;
  let sessao: SessaoPortalRobo;
  const lead = (o: Opp) => getPrisma().lead.findUnique({ where: { corretorId_mdvop: { corretorId, mdvop: o.mdvop } }, include: { mensagens: true, empreendimento: true } });
  const pronto = (o: Opp) => ate(async () => ((await lead(o))?.mensagens.length ? lead(o) : null));

  before(async () => {
    const db = getPrisma();
    corretorId = (await criarCorretor({ nome: 'Lia Fictícia', email: 'lia@teste.local' }, null)).corretor.id;
    await db.automacaoCorretor.updateMany({ where: { corretorId, chave: { in: ['armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'captura_dados'] } }, data: { habilitada: true } });
    const nome = 'Mood Teste Sol';
    await db.empreendimento.create({
      data: {
        nome, nomeNormalizado: normalizarNome(nome), cidade: 'Salvador', estado: 'BA', statusRevisao: 'APROVADO',
        tipologias: { create: [{ chave: 't', rotulo: '2q', tipo: 'Apartamento', quartos: 2, areaPrivativaM2: 60, statusRevisao: 'APROVADO' }] },
        infosComerciais: { create: [{ categoria: 'LAZER', chave: 'rooftop', valorTexto: 'Rooftop', statusRevisao: 'APROVADO' }] },
      } as never,
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    sessao = new SessaoPortalRobo({
      corretorId,
      credenciais: { url: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/SignIn`, login: 'ficticio', senha: 'ficticia' },
      permitirPresenca: true,
      aceiteLiberado: async () => liberado,
      capturaLigada: async () => true,
      aoMudar: () => undefined,
    });
    await sessao.iniciar();
    await ate(async () => sockets.size > 0);
  });
  after(async () => {
    await sessao?.parar('fim do teste');
    for (const s of sockets) s.destroy();
    servidor.closeAllConnections();
    servidor.close();
    await disconnectPrisma();
  });

  it('entra, fica Online pelo próprio portal e não aceita nada sem oferta', () => {
    assert.equal(sessao.estado, 'ATIVO');
    assert.deepEqual(online, ['/api/contato-atualizar-disponibilidade']);
    assert.equal(patches.length, 0);
  });

  it('oferta ao vivo: aceita, identifica o empreendimento e prepara a mensagem com os dados do book', async () => {
    const o = nova(1, { criado: new Date(Date.now() - 5 * 3_600_000) });
    ofertar('Lead-aceitar', o.id);
    const l = await pronto(o);
    assert.deepEqual(patches, [o.mdvop]);
    assert.ok(l!.aceitoEm);
    assert.equal(l!.empreendimento?.nome, 'Mood Teste Sol');
    assert.match(l!.mensagens[0].conteudo, /Olá, Cliente! Aqui é Lia.*Mood Teste Sol\.\n\nApartamentos de 2 quartos, de 60 m², em Salvador\. Destaques: rooftop\./s);
    assert.equal(l!.mensagens[0].status, 'PENDENTE', 'envio real desligado: só preparada');
  });

  it('duas ofertas ao mesmo tempo: aceita as duas', async () => {
    const [a, b] = [nova(2), nova(3)];
    ofertar('Lead-aceitar', a.id);
    ofertar('Lead-aceitar', b.id);
    await Promise.all([pronto(a), pronto(b)]);
    assert.ok(a.aceita && b.aceita);
  });

  it('oferta perdida (robô fora do ar): recupera pela ficha e aceita', async () => {
    const o = nova(4, { visivel: true });
    await ate(async () => (sessao.agendarLeitura(0), await new Promise((ok) => setTimeout(ok, 1500)), o.aceita));
    assert.ok((await pronto(o))!.aceitoEm);
  });

  it('oferta de outra pessoa e janela "Aonde deseja abrir" não são clicadas', async () => {
    const antes = patches.length;
    ofertar('Lead-aceitar', nova(5).id, crypto.randomUUID());
    ofertar('Lead-atender', nova(6).id);
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.equal(patches.length, antes);
    assert.ok(!online.includes('/abriu-errado') && !online.includes('/recusou'));
  });

  it('portal recusa o aceite: registra a falha, não grava cliente nem mensagem', async () => {
    const o = nova(7, { recusar: true });
    ofertar('Lead-aceitar', o.id);
    await ate(() => getPrisma().ocorrencia.findFirst({ where: { corretorId, codigo: 'ACEITE_FALHOU' } }));
    assert.equal(await lead(o), null);
  });

  it('aceite desligado: não aceita e não trata a oferta pendente como cliente', async () => {
    liberado = false;
    const antes = patches.length;
    const o = nova(8, { visivel: true });
    ofertar('Lead-aceitar', o.id);
    await ate(async () => !(sessao as unknown as { lendo: boolean }).lendo);
    await sessao.reconciliar();
    assert.equal(patches.length, antes);
    assert.equal(await lead(o), null);
  });
});
