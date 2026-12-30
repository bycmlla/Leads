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
import { chromium, type BrowserContext } from 'playwright';
import { ensureLoggedIn } from '../auth/session';
import { acordarFila, filaRegistro } from '../automacao/filas';
import { ANOTACAO, SessaoPortalRobo } from '../automacao/portal';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { enfileirar } from '../db/repositorio';
import { EventLogger } from '../lib/logger';
import { criarCorretor } from '../servicos/corretores';
import { listarLeads } from '../servicos/clientes';
import { prepararEEnviar } from '../servicos/leads';
import { dashboard } from '../servicos/painel';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:portal');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

const CONTATO = crypto.randomUUID();
interface Opp { id: string; mdvop: string; nome: string; emp: string; criado: Date; aceita: boolean; visivel: boolean; recusar?: boolean; deOutro?: boolean; cliente: string; emMeusLeads?: 'lista' | 'pesquisa'; telefoneCadastro: string; etapa: string; sub: string; anotacoes: { anotacao: string; descricao: string }[]; descarte?: { motivo: string; em: Date } }
const opps: Opp[] = [];
const patches: string[] = [];
const online: string[] = [];
const fases: string[] = [];
/** Estado do portal falso. */
const portal = { disponivel: false, sessaoValida: true, logins: 0, instavel: 0, recusarSenha: false, lento: false, ignorarOnline: 0 };
const ACEITO = 'Lead sem contato (Lead aceito)';
const CONTATO_FEITO = 'Lead em tentativa de contato';
const sockets = new Set<Duplex>();

const dataPortal = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
};

const COMUM = `
window.Microsoft={Dynamic365:{Portal:{User:{contactId:'${CONTATO}'}}}};
window.MD={Portal:{SignalRNewLead:{connection:{connectionState:'Connected'}},
  Repositorio:{QuerySelectFetchFromAction:(acao,id)=>fetch('/repository/?acao='+acao+'&id='+id).then(r=>r.json())}}};
async function aceitar(modal,id){
  const opp=await (await fetch('/api/obter-oportunidade-por-id?opportunideid='+id)).json();
  if(opp.deOutro){ document.getElementById(modal).remove();
    document.getElementById('md-toast').innerHTML='<div class="md-toast"><span class="md-toast-danger-text">Ops! A oportunidade já foi associada a outro usuário.</span></div>'; return; }
  const r=await fetch('/_api/opportunities('+id+')',{method:'PATCH',body:'{}'});
  if(r.ok) document.getElementById(modal)?.remove();
}
function janela(prefixo,titulo,id,texto,acao,nome){
  const m=prefixo+id, d=document.createElement('div'); d.id=m; d.className='modal md-modal-newLead fade in';
  d.style.cssText='position:fixed;inset:0;background:#fff';
  d.innerHTML='<h1 class="modal-title-alerta">'+titulo+'</h1>'+(nome?'<div class="md-lead-info"><h2>'+nome+'</h2></div>':'')+'<button type="button" id="md-proximo">'+texto+'</button><button type="button" id="md-registrar">Recusar</button>';
  d.querySelector('#md-proximo').onclick=()=>acao(m,id); d.querySelector('#md-registrar').onclick=()=>fetch('/recusou',{method:'POST'});
  document.body.appendChild(d);
}`;
const HOME = `<html><body><a id="md-inicio" title="Online">.</a><a id="md-online" href="#">Online</a><a id="md-offline" href="#">Offline</a><div id="md-toast"></div><script>${COMUM}
addEventListener('load',()=>{document.getElementById('md-online').onclick=()=>fetch('/api/contato-atualizar-disponibilidade?disponibilidade=true',{method:'POST'});
  document.getElementById('md-offline').onclick=()=>fetch('/api/contato-atualizar-disponibilidade?disponibilidade=false',{method:'POST'});});
if(!sessionStorage.getItem('firstLogin')){sessionStorage.setItem('firstLogin','true');
  fetch('/api/contato-atualizar-disponibilidade?disponibilidade=true',{method:'POST'}).catch(()=>{});}
const ws=new WebSocket('ws://'+location.host+'/client/');
ws.onmessage=e=>{for(const p of e.data.split('\\x1e').filter(Boolean)){const m=JSON.parse(p).arguments[0];
  if(m.usuarioid!=='${CONTATO}')continue;
  if(m.tipomensagem==='Lead-aceitar') setTimeout(()=>janela('md-modal-openLead-00','Novo Lead para ser aceito!',m.leadid,'Aceitar',aceitar,m.nome),200);
  if(m.tipomensagem==='Lead-atender') janela('md-modal-openLead-00','Aonde deseja abrir o novo Lead!',m.leadid,'Abrir na Aba Atual',()=>fetch('/abriu-errado',{method:'POST'}));
}};</script></body></html>`;

/** "Oportunidades perdidas": outra visão da mesma lista, 10 por página, da alteração mais recente para a mais antiga. */
const perdidas = (pagina: number) => {
  const xs = opps.filter((o) => o.descarte).sort((a, b) => b.descarte!.em.getTime() - a.descarte!.em.getTime());
  paginasPerdidas.push(pagina);
  return `<table><thead><tr><th>ID Oportunidade</th><th>Motivo de Descarte/Expiração</th></tr></thead><tbody>${xs
    .slice((pagina - 1) * 10, pagina * 10)
    .map((o) => `<tr data-id="${o.id}"><td data-attribute="md_id_oportunidade">${o.mdvop}</td><td data-attribute="modifiedon"><time datetime="${o.descarte!.em.toISOString()}">${dataPortal(o.descarte!.em)}</time></td><td data-attribute="md_motivo_descarte">${o.descarte!.motivo}</td></tr>`)
    .join('')}</tbody></table><ul class="pagination">${Array.from({ length: Math.ceil(xs.length / 10) }, (_, i) => `<li><a href="#" data-page="${i + 1}" onclick="ver(${i + 1})">${i + 1}</a></li>`).join('')}</ul>`;
};
const paginasPerdidas: number[] = [];
const grade = () => `<html><body><script>${COMUM}
const ver=(p)=>fetch('/oportunidades-perdidas?pagina='+p).then(r=>r.text()).then(h=>{document.querySelector('.view-grid').innerHTML=h});</script>
<div class="entity-grid entitylist"><a href="#" data-viewid="1">Oportunidades abertas</a><a href="#" data-viewid="4" onclick="ver(1)">Oportunidades perdidas</a><div class="view-grid"><table><tbody>${opps
  .filter((o) => o.visivel && !o.descarte)
  .map((o) => `<tr data-id="${o.id}">${Object.entries({ md_id_oportunidade: o.mdvop, customerid: o.nome, md_empreendimentoid: o.emp, md_canaldeorigemid: 'Site', md_telefone_contato: '(71) 90000-0001', md_etapa: o.etapa, md_sub_etapa: o.sub, createdon: dataPortal(o.criado) })
    .map(([k, v]) => `<td data-attribute="${k}">${v}</td>`)
    .join('')}<td><a href="/oportunidades/detalhes-oportunidade/?id=${o.id}">abrir</a></td></tr>`)
  .join('')}</tbody></table></div></div></body></html>`;
/** "Meus Leads": a 1ª página tem um homônimo com outro código; o cliente certo só aparece pesquisando. */
const meusLeads = (busca: string | null) => {
  const linha = (id: string, nome: string, tel: string) => `<tr data-id="${id}" data-entity="contact"><td data-attribute="fullname"><a href="/leads/detalhes-leads/?id=${id}">${nome}</a></td><td data-attribute="address1_telephone1">${tel}</td><td data-attribute="emailaddress1">meuslead@exemplo.test</td></tr>`;
  const linhas = opps.filter((o) => o.emMeusLeads && (busca === null) === (o.emMeusLeads === 'lista') && (busca === null || o.nome === busca)).map((o) => linha(o.cliente, o.nome, o.telefoneCadastro));
  return `<html><body><script>${COMUM}</script><div class="entity-grid entitylist"><form action="/leads/"><input class="query" name="q"></form><table><tbody>${opps.map((o) => linha(crypto.randomUUID(), o.nome, '(71) 98888-8888')).join('')}${linhas.join('')}</tbody></table></div></body></html>`;
};
/** Como a ficha real: nome/telefone/e-mail "de contato" vazios; os preenchidos são outros campos. */
const ficha = (o: Opp) => `<html><body><input id="md-contactid" value="${o.cliente}"><input id="md_id_oportunidade" value="${o.mdvop}"><input id="md_nomecontato" value=""><input id="md_telefonecontato" value=""><input id="md_emailcontato" value="">
<input id="customerid_name" value="Nome Da Ficha"><input id="mobilephone" value="+55 (71) 90000-0001"><input id="emailaddress2" value="cliente@exemplo.test">
<input id="md-status" value="0"><input id="md_etapaname" value="${o.etapa}"><input id="md_sub_etapaname" value="${o.sub}">
<select id="md-faselead"><option value="">Selecione</option><option value="1">${ACEITO}</option><option value="2">${CONTATO_FEITO}</option></select>
<button id="md-novaatividade">+</button><div id="lado" style="display:none"><input id="md-assunto"><textarea id="md-descricao"></textarea><button id="md-modside-save">Salvar</button></div><div id="md-toast"></div><script>${COMUM}
const id='${o.id}', $=(s)=>document.querySelector(s);
/* Como no portal real (DetalhesOportunidade.OnLoad): os campos só passam a responder depois de uma consulta ao servidor; a lista de anotações vem por último. */
fetch('/repository/?acao=parametros').then(()=>new Promise((r)=>setTimeout(r,700))).then(()=>{
$('#md-faselead').onchange=(e)=>fetch('/_api/opportunities('+id+')',{method:'PATCH',body:JSON.stringify({sub:e.target.selectedOptions[0].text})});
$('#md-novaatividade').onclick=()=>$('#lado').style.display='block';
fetch('/api/obter-lista-observacoes-por-oportunidade?opportunideid='+id);});
$('#md-modside-save').onclick=()=>fetch('/_api/annotations',{method:'POST',body:JSON.stringify({subject:$('#md-assunto').value+' - Criada por: X',notetext:$('#md-descricao').value,'objectid_opportunity@odata.bind':'/opportunities('+id+')'})});
${o.aceita ? '' : `setTimeout(()=>janela('md-modal-newLead-00','Lead ainda não aceito!','${o.id}','Aceitar',aceitar),300);`}</script></body></html>`;
const LOGIN = () => `<html><body><form method="post" action="/SignIn"><input id="Username" name="u"><input id="PasswordValue" name="p" type="password"><button id="submit-signin-local">Entrar</button>${portal.recusarSenha && portal.logins ? '<div class="validation-summary-errors">Usuário ou senha inválidos.</div>' : ''}</form></body></html>`;

/** Fichas e listas de "Meus Leads" que o robô abriu. */
const abertas: string[] = [];
const servidor = http.createServer(async (req, res) => {
  const u = new URL(req.url!, 'http://x');
  const html = (c: string) => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(c);
  const json = (c: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(c));
  let corpo = '';
  for await (const p of req) corpo += p;
  const patch = /^\/_api\/opportunities\((.+)\)$/.exec(u.pathname);
  if (req.method === 'PATCH' && patch) {
    const o = opps.find((x) => x.id === patch[1])!;
    const nova = (JSON.parse(corpo) as { sub?: string }).sub;
    if (nova) {
      fases.push(`${o.mdvop}:${nova}`);
      o.sub = nova;
      return res.writeHead(204).end();
    }
    patches.push(o.mdvop);
    if (o.recusar) return res.writeHead(403).end();
    o.aceita = o.visivel = true;
    o.sub = ACEITO;
    return res.writeHead(204).end();
  }
  if (req.method === 'POST' && u.pathname === '/_api/annotations') {
    const a = JSON.parse(corpo);
    opps.find((o) => a['objectid_opportunity@odata.bind'].includes(o.id))!.anotacoes.push({ anotacao: a.subject, descricao: a.notetext });
    return res.writeHead(204).end();
  }
  if (req.method === 'POST' && u.pathname === '/SignIn') {
    portal.logins++;
    portal.sessaoValida = !portal.recusarSenha;
    return res.writeHead(302, { Location: portal.sessaoValida ? '/' : '/SignIn' }).end();
  }
  if (req.method === 'POST') {
    online.push(u.pathname);
    if (u.pathname.endsWith('atualizar-disponibilidade') && u.searchParams.get('disponibilidade') === 'false') portal.disponivel = false;
    else if (u.pathname.endsWith('atualizar-disponibilidade') && portal.ignorarOnline-- <= 0) portal.disponivel = true;
    return res.writeHead(200).end();
  }
  if (u.pathname === '/repository/') return json({ md_disponibilidade: String(portal.disponivel) });
  if (u.pathname === '/api/obter-oportunidade-por-id') return json({ deOutro: !!opps.find((o) => o.id === u.searchParams.get('opportunideid'))?.deOutro });
  if (u.pathname === '/api/obter-lista-observacoes-por-oportunidade') return json(opps.find((o) => o.id === u.searchParams.get('opportunideid'))!.anotacoes);
  if (portal.instavel > 0) {
    portal.instavel--;
    return res.writeHead(503, { 'Content-Type': 'text/html' }).end('<html><title>Service Unavailable</title></html>');
  }
  if (!portal.sessaoValida) return u.pathname === '/SignIn' ? html(LOGIN()) : res.writeHead(302, { Location: '/SignIn' }).end();
  if (/^\/(oportunidades\/detalhes|leads)/.test(u.pathname)) abertas.push(u.pathname + u.search);
  if (u.pathname.startsWith('/oportunidades/detalhes')) return html(ficha(opps.find((o) => o.id === u.searchParams.get('id'))!));
  if (u.pathname === '/oportunidades-perdidas') return html(perdidas(Number(u.searchParams.get('pagina'))));
  if (u.pathname.startsWith('/oportunidades')) return html(grade());
  if (u.pathname.startsWith('/leads')) return html(meusLeads(u.searchParams.get('q')));
  if (u.pathname === '/lento.js') return void setTimeout(() => res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(''), 4_000);
  return html(portal.lento ? HOME.replace('</body>', '<script async src="/lento.js"></script></body>') : HOME);
});
servidor.on('upgrade', (req, s) => {
  const chave = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${chave}\r\n\r\n`);
  sockets.add(s);
  s.on('close', () => sockets.delete(s)).on('error', () => sockets.delete(s));
});
function ofertar(tipomensagem: string, leadid: string, usuarioid = CONTATO, nome?: string) {
  const b = Buffer.from(JSON.stringify({ type: 1, target: 'newMessage', arguments: [{ tipomensagem, leadid, usuarioid, nome }] }) + '\x1e');
  const cab = b.length < 126 ? Buffer.from([0x81, b.length]) : Buffer.from([0x81, 126, b.length >> 8, b.length & 255]);
  for (const s of sockets) s.write(Buffer.concat([cab, b]));
}
const nova = (n: number, x: Partial<Opp> = {}): Opp => {
  const o: Opp = { id: crypto.randomUUID(), mdvop: `MDVOP-8000${String(n).padStart(2, '0')}`, nome: `Cliente Fictício ${n}`, emp: 'Mood BA Teste Sol', criado: new Date(), aceita: false, visivel: false, cliente: crypto.randomUUID(), telefoneCadastro: '', etapa: 'LEAD', sub: '', anotacoes: [], ...x };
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

describe('aceite de leads (portal falso)', { timeout: 240_000 }, () => {
  let corretorId = '';
  let liberado = true;
  let whatsapp = true;
  let sessao: SessaoPortalRobo;
  const lead = (o: Opp) => getPrisma().lead.findUnique({ where: { corretorId_mdvop: { corretorId, mdvop: o.mdvop } }, include: { mensagens: true, empreendimento: true } });
  const pronto = (o: Opp) => ate(async () => ((await lead(o))?.mensagens.length ? lead(o) : null));

  before(async () => {
    const db = getPrisma();
    corretorId = (await criarCorretor({ nome: 'Lia Fictícia', email: 'lia.portal@teste.local' }, null)).corretor.id;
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
    sessao = await abrir();
  });
  const credenciais = () => ({ url: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/SignIn`, login: 'ficticio', senha: 'ficticia' });
  async function abrir() {
    const s = new SessaoPortalRobo({
      corretorId,
      credenciais: credenciais(),
      permitirPresenca: true,
      aceiteLiberado: async () => liberado,
      capturaLigada: async () => whatsapp,
      registroLigado: async () => true,
      aoMudar: () => undefined,
    });
    await s.iniciar();
    await ate(async () => sockets.size > 0);
    return s;
  }
  after(async () => {
    await sessao?.parar('fim do teste');
    for (const s of sockets) s.destroy();
    servidor.closeAllConnections();
    servidor.close();
    await disconnectPrisma();
  });

  it('entra, fica Online pelo próprio portal e não aceita nada sem oferta', () => {
    assert.equal(sessao.estado, 'ATIVO');
    assert.equal(sessao.presenca, 'ONLINE', 'disponibilidade consultada no portal');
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
    assert.match(l!.mensagens[0].conteudo, /^Olá, Cliente! (Bom dia|Boa tarde|Boa noite), tudo bem\? 😊\n\nSou Lia.*, do comercial da Construtora Moura Dubeux\.\n\nRecebi seu cadastro de interesse no Mood Teste Sol e estou entrando em contato para te passar mais informações sobre o empreendimento\.\n\n🏢 Apartamentos de 2 quartos, de 60 m², em Salvador, com rooftop\.$/);
    assert.equal(l!.mensagens[0].status, 'PENDENTE', 'envio real desligado: só preparada');
  });

  it('avisa quem foi aceito: terminal com a lista do dia e painel com horário e nome', async () => {
    const linhas: string[] = [];
    const original = console.log;
    console.log = (...a: unknown[]) => void linhas.push(a.join(' '));
    try {
      const [a, b] = [nova(17, { nome: 'Maria Joana Fictícia' }), nova(18, { nome: 'José Fictício' })];
      ofertar('Lead-aceitar', a.id, CONTATO, a.nome);
      await pronto(a);
      // Janela sem o nome: o terminal completa quando a lista do portal é lida.
      ofertar('Lead-aceitar', b.id);
      await pronto(b);
      await ate(async () => linhas.some((l) => /hoje:[^]*Maria Joana Fictícia[^]*José Fictício/.test(l)));
    } finally {
      console.log = original;
    }
    assert.ok(linhas.some((l) => /^\[aceite\] Lead aceito às \d{2}:\d{2} - Maria Joana Fictícia$/.test(l)), linhas.join('\n'));
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
    const d = await dashboard(corretorId, hoje, hoje);
    assert.equal(d.indicadores.aceitosHoje, d.leadsAceitosHoje.length);
    const m = d.leadsAceitosHoje.find((x) => x.nome === 'Maria Joana Fictícia');
    assert.ok(m?.leadId && m.empreendimento === 'Mood Teste Sol');
    assert.ok(await getPrisma().atividade.findFirst({ where: { corretorId, tipo: 'LEAD_ACEITO', titulo: { endsWith: '- Maria Joana Fictícia' } } }));
  });

  it('WhatsApp desligado: aceita e avisa sem abrir a ficha nem "Meus Leads"', async () => {
    whatsapp = false;
    try {
      const antes = abertas.length;
      const o = nova(19);
      ofertar('Lead-aceitar', o.id, CONTATO, o.nome);
      const l = await pronto(o);
      assert.ok(l!.aceitoEm && l!.telefone, 'telefone vem da lista de oportunidades');
      assert.equal(abertas.length, antes);
    } finally {
      whatsapp = true;
    }
  });

  it('ficha com nome e telefone em branco (visto no portal real): mantém os da lista', async () => {
    const o = nova(9);
    ofertar('Lead-aceitar', o.id);
    const l = await pronto(o);
    assert.equal(l!.nome, o.nome);
    assert.equal(l!.telefone, '+5571900000001');
    assert.equal(l!.email, 'cliente@exemplo.test', 'e-mail vem da ficha');
  });

  it('depois do aceite, usa o telefone de "Meus Leads" — pelo código do cliente, nunca pelo nome', async () => {
    const a = nova(15, { emMeusLeads: 'lista', telefoneCadastro: '(71) 97777-1111' });
    const b = nova(16, { emMeusLeads: 'pesquisa', telefoneCadastro: '(71) 97777-2222' });
    ofertar('Lead-aceitar', a.id);
    ofertar('Lead-aceitar', b.id);
    const [la, lb] = await Promise.all([pronto(a), pronto(b)]);
    assert.deepEqual([la!.telefone, lb!.telefone], ['+5571977771111', '+5571977772222']);
    assert.deepEqual([la!.mensagens[0].telefone, la!.portalClienteId, la!.email], ['+5571977771111', a.cliente, 'meuslead@exemplo.test']);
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

  it('lead que já foi para outra pessoa: registra a perda na hora, sem esperar 30 s', async () => {
    liberado = true;
    const o = nova(10, { deOutro: true });
    const t0 = Date.now();
    ofertar('Lead-aceitar', o.id);
    const oc = await ate(() => getPrisma().ocorrencia.findFirst({ where: { corretorId, codigo: 'ACEITE_PERDIDO' } }));
    assert.match(oc.mensagem, /associada a outro usuário/);
    assert.ok(Date.now() - t0 < 12_000);
    assert.ok(!patches.includes(o.mdvop));
    assert.equal(await lead(o), null);
  });

  it('portal mostra Offline: o robô aciona o Online do próprio portal', async () => {
    portal.disponivel = false;
    assert.equal(await sessao.verificar(), true);
    assert.equal(portal.disponivel, true);
    assert.equal(sessao.presenca, 'ONLINE');
  });

  it('servidor lento: espera o portal terminar de carregar e só então aciona o Online', async () => {
    Object.assign(portal, { disponivel: false, lento: true, ignorarOnline: 1 }); // o Online automático do portal não pega
    const t0 = Date.now();
    await (sessao as unknown as { recarregar(m: string): Promise<void> }).recarregar('teste');
    assert.ok(Date.now() - t0 >= 4_000, 'esperou o carregamento');
    assert.deepEqual([portal.disponivel, sessao.presenca], [true, 'ONLINE']);
    Object.assign(portal, { lento: false, ignorarOnline: 0 });
    await ate(async () => sockets.size > 0);
  });

  it('registro no GO CRM: muda a subfase e anota uma única vez; fase avançada é preservada', async () => {
    const db = getPrisma();
    const novo = opps.find((o) => o.mdvop.endsWith('01'))!;
    const avancado = opps.find((o) => o.mdvop.endsWith('02'))!;
    Object.assign(avancado, { etapa: 'ATENDIMENTO', sub: 'Em atendimento' });
    const registrar = async (o: Opp, vez: number) => {
      const l = (await lead(o))!;
      const { chaveIdempotencia } = await enfileirar(db, { corretorId, fila: filaRegistro(corretorId), tipo: 'primeiro_contato', payload: { leadId: l.id, em: Date.now() }, chaveIdempotencia: `registro:${l.id}:${vez}` });
      acordarFila(filaRegistro(corretorId));
      const t = await ate(() => db.tarefaFila.findFirst({ where: { chaveIdempotencia, status: 'CONCLUIDA' } }), 30_000);
      return t.resultado as { fase: string; anotacao: string };
    };
    assert.deepEqual(await registrar(novo, 1), { fase: CONTATO_FEITO, anotacao: 'registrada' });
    assert.equal((await registrar(novo, 2)).anotacao, 'já existia');
    assert.deepEqual(fases, [`${novo.mdvop}:${CONTATO_FEITO}`]);
    assert.deepEqual(novo.anotacoes, [{ anotacao: `${ANOTACAO.titulo} - Criada por: X`, descricao: ANOTACAO.descricao }]);
    await registrar(avancado, 1);
    assert.equal(avancado.sub, 'Em atendimento');
    assert.equal(fases.length, 1);
  });

  it('fase antes do WhatsApp: a tarefa "fase" só muda a subfase, sem anotação; a anotação vem depois do envio', async () => {
    const db = getPrisma();
    let o: Opp | undefined;
    for (const x of opps) if (x.aceita && x.sub === ACEITO && !x.anotacoes.length && (await lead(x))) { o = x; break; }
    assert.ok(o, 'há um lead aceito ainda sem contato');
    const l = (await lead(o))!;
    const antes = fases.length;
    const { chaveIdempotencia } = await enfileirar(db, { corretorId, fila: filaRegistro(corretorId), tipo: 'fase', payload: { leadId: l.id, em: Date.now() }, chaveIdempotencia: `registro-fase:${l.id}:teste` });
    acordarFila(filaRegistro(corretorId));
    const t = await ate(() => db.tarefaFila.findFirst({ where: { chaveIdempotencia, status: 'CONCLUIDA' } }), 30_000);
    assert.equal((t.resultado as { fase: string }).fase, CONTATO_FEITO);
    assert.equal(fases.length, antes + 1);
    assert.deepEqual(o.anotacoes ?? [], [], 'sem anotação antes de uma tentativa de envio');
  });

  it('aceite desligado ou fim do plantão: aciona o Offline do próprio portal', async () => {
    assert.equal(sessao.presenca, 'ONLINE');
    online.length = 0;
    assert.equal(await sessao.ficarOffline(), true);
    assert.equal(portal.disponivel, false);
    assert.deepEqual(online, ['/api/contato-atualizar-disponibilidade']);
    // Volta ao estado normal para os próximos testes.
    portal.disponivel = true;
    await (sessao as unknown as { lerEstadoPagina(): Promise<void> }).lerEstadoPagina();
    assert.equal(sessao.presenca, 'ONLINE');
  });

  it('memória: no máximo duas páginas abertas, mesmo com lista, ficha e oferta juntas; imagens não são carregadas', async () => {
    const contexto = (sessao as unknown as { contexto: BrowserContext }).contexto;
    let maximo = contexto.pages().length;
    const contar = () => (maximo = Math.max(maximo, contexto.pages().length));
    contexto.on('page', contar);
    try {
      const o = nova(20, { emMeusLeads: 'lista', telefoneCadastro: '(71) 97777-3333' });
      ofertar('Lead-aceitar', o.id);
      sessao.agendarLeitura(0);
      await ate(async () => sessao.ocupada());
      assert.ok((await pronto(o))!.aceitoEm);
    } finally {
      contexto.off('page', contar);
    }
    assert.equal(maximo, 2);
    // Janelas de testes anteriores que não deram certo continuam na página: esgotadas as tentativas, não contam.
    await ate(async () => !(await sessao.ocupada()), 60_000);
    assert.equal(contexto.pages().length, 1, 'a aba temporária é fechada');
    const tipos = await contexto.pages()[0].evaluate(async () => {
      const i = new Image();
      const r = new Promise((ok) => ((i.onload = () => ok('carregou')), (i.onerror = () => ok('bloqueada'))));
      i.src = '/foto.png';
      return r;
    });
    assert.equal(tipos, 'bloqueada');
  });

  describe('lead descartado no portal', () => {
    const lerAgora = async () => {
      await ate(async () => !(sessao as unknown as { lendo: boolean }).lendo);
      (sessao as unknown as { descartesEm: number }).descartesEm = 0;
      await sessao.reconciliar();
    };
    const naLista = async (o: Opp, etapa?: 'DESCARTADO' | 'NOVO') => (await listarLeads(corretorId, { busca: o.mdvop, etapa, pagina: 1, porPagina: 10, ordenar: 'recebidoEm', direcao: 'desc' })).itens[0];
    const registros = async (o: Opp, texto: string) => getPrisma().interacaoLead.count({ where: { leadId: (await lead(o))!.id, descricao: { contains: texto } } });
    const aceito = async (n: number) => {
      const o = nova(n, { aceita: true, visivel: true, sub: ACEITO });
      await lerAgora();
      await pronto(o);
      return o;
    };
    let o: Opp;

    it('continua na lista como descartado, com o motivo e a data; sai das etapas e do "aguardando contato"', async () => {
      o = await aceito(30);
      assert.equal((await naLista(o)).descarte, null);
      const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
      const aguardando = async () => (await dashboard(corretorId, hoje, hoje)).indicadores.aguardandoContato;
      const antes = await aguardando();
      const escritas = patches.length + fases.length + online.length;
      const em = new Date(Date.now() - 60_000);
      o.descarte = { motivo: 'Contatos inválidos', em };
      nova(31, { descarte: { motivo: 'Nunca interagiu', em: new Date() } }); // do portal, nunca passou pelo CRM
      await lerAgora();
      assert.deepEqual((await naLista(o)).descarte, { motivo: 'Contatos inválidos', em: em.toISOString() });
      assert.equal((await naLista(o, 'DESCARTADO')).mdvop, o.mdvop);
      assert.equal(await naLista(o, 'NOVO'), undefined);
      assert.equal(await aguardando(), antes - 1);
      assert.equal(patches.length + fases.length + online.length, escritas, 'nada é gravado no portal');
      assert.equal(await getPrisma().lead.count({ where: { corretorId, mdvop: 'MDVOP-800031' } }), 0, 'descartado que não estava no CRM não é importado');
    });

    it('ler de novo não repete o registro; motivo trocado no portal é atualizado', async () => {
      await lerAgora();
      assert.equal(await registros(o, 'Motivo: Contatos inválidos'), 1);
      o.descarte = { motivo: 'Parou de interagir', em: new Date() };
      await lerAgora();
      assert.equal((await naLista(o)).descarte!.motivo, 'Parou de interagir');
      assert.equal(await registros(o, 'descartado no Portal GO'), 2);
    });

    it('não prepara mensagem para lead descartado', async () => {
      const db = getPrisma();
      const l = (await lead(o))!;
      await db.mensagemWhatsapp.deleteMany({ where: { leadId: l.id } });
      await prepararEEnviar(corretorId, l.id);
      assert.equal(await db.mensagemWhatsapp.count({ where: { leadId: l.id } }), 0);
    });

    it('descarte desfeito: volta a ficar ativo, mesmo fora da primeira página das abertas', async () => {
      o.descarte = undefined;
      await lerAgora();
      assert.equal((await naLista(o)).descarte, null);
      const longe = await aceito(32);
      nova(33, { descarte: { motivo: 'Nunca interagiu', em: new Date(Date.now() - 3600_000) } });
      longe.descarte = { motivo: 'Contatos inválidos', em: new Date() };
      await lerAgora();
      assert.ok((await naLista(longe)).descarte);
      Object.assign(longe, { descarte: undefined, visivel: false });
      await lerAgora();
      assert.equal((await naLista(longe)).descarte, null);
      assert.equal(await registros(longe, 'Descarte desfeito'), 1);
    });

    it('muitos descartes de uma vez: segue para a página seguinte; no dia a dia lê só a primeira', async () => {
      const varios = Array.from({ length: 12 }, (_, i) => nova(40 + i, { aceita: true, descarte: { motivo: 'Sem intenção de compra', em: new Date(Date.now() + i) } }));
      await getPrisma().lead.createMany({ data: varios.map((x) => ({ corretorId, mdvop: x.mdvop, portalOportunidadeId: x.id, nome: x.nome, status: 'ACEITO' as const, aceitoEm: x.criado })) });
      paginasPerdidas.length = 0;
      await lerAgora();
      assert.deepEqual(paginasPerdidas, [1, 2]);
      for (const x of varios) assert.equal((await naLista(x)).descarte?.motivo, 'Sem intenção de compra', x.mdvop);
      const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
      const { leadsAceitosHoje } = await dashboard(corretorId, hoje, hoje);
      assert.deepEqual(leadsAceitosHoje.find((x) => x.nome === varios[0].nome)?.descarte, { motivo: 'Sem intenção de compra', em: varios[0].descarte!.em.toISOString() }, 'a lista de aceitos do painel também mostra o descarte');
      assert.equal(leadsAceitosHoje.find((x) => x.nome === 'Maria Joana Fictícia')!.descarte, null);
      paginasPerdidas.length = 0;
      await lerAgora();
      await sessao.reconciliar();
      assert.deepEqual(paginasPerdidas, [1], 'uma leitura a cada 10 minutos');
    });
  });

  it('sessão expirada: percebe pela lista, entra de novo sozinho e segue captando', async () => {
    portal.sessaoValida = false;
    await sessao.reconciliar();
    assert.equal(sessao.expirada, true);
    assert.equal(await sessao.verificar(), true);
    assert.deepEqual([portal.logins, sessao.estado, sessao.expirada], [1, 'ATIVO', false]);
    const o = nova(11);
    await ate(async () => sockets.size > 0);
    ofertar('Lead-aceitar', o.id);
    assert.ok((await pronto(o))!.aceitoEm);
  });

  it('reinício do servidor: não repete nada, completa o aceite manual e ignora leads antigos', async () => {
    const db = getPrisma();
    const base = sessao.linhaDeBase.getTime();
    await sessao.parar('reinício');
    const contagem = async () => [await db.lead.count({ where: { corretorId } }), await db.mensagemWhatsapp.count({ where: { corretorId } }), patches.length];
    const [leads, mensagens, aceites] = await contagem();
    const manual = nova(12, { aceita: true, visivel: true, sub: ACEITO });
    const antigo = nova(13, { aceita: true, visivel: true, sub: ACEITO, criado: new Date(Date.now() - 3 * 86_400_000) });
    const emContato = nova(14, { aceita: true, visivel: true, sub: CONTATO_FEITO });
    sessao = await abrir();
    assert.equal(sessao.linhaDeBase.getTime(), base, 'a linha de base é a da primeira ativação');
    const l = await pronto(manual);
    assert.equal(l!.aceitoEm, null);
    assert.ok(await db.interacaoLead.findFirst({ where: { leadId: l!.id, descricao: { contains: 'manualmente' } } }));
    await ate(async () => (await db.tarefaFila.count({ where: { corretorId, status: { in: ['PENDENTE', 'EM_PROCESSAMENTO'] } } })) === 0, 40_000);
    assert.ok(!abertas.some((x) => x.includes(antigo.id) || x.includes(emContato.id)), 'ficha de lead antigo não é aberta');
    assert.equal((await lead(antigo))!.mensagens.length, 0, antigo.mdvop);
    // Lead novo já em atendimento (aceito à mão): a mensagem fica pronta para a corretora, sem fila de envio.
    const lc = (await lead(emContato))!;
    assert.deepEqual(lc.mensagens.map((m) => m.status), ['PENDENTE']);
    assert.equal(await db.tarefaFila.count({ where: { chaveIdempotencia: { contains: 'primeiro-contato:' + lc.id } } }), 0);
    assert.deepEqual(await contagem(), [leads + 3, mensagens + 2, aceites]);
  });

  it('login: tela em branco/erro do portal é tentada de novo; senha recusada é informada', async () => {
    const navegador = await chromium.launch();
    const log = new EventLogger('teste-login', [], { eco: false });
    try {
      const page = await navegador.newPage();
      Object.assign(portal, { sessaoValida: false, instavel: 2, logins: 0 });
      await ensureLoggedIn(page, log, credenciais(), { aguardarIntervencao: false, esperaMs: 600 });
      assert.equal(portal.logins, 1);
      Object.assign(portal, { sessaoValida: false, recusarSenha: true });
      await assert.rejects(ensureLoggedIn(page, log, credenciais(), { aguardarIntervencao: false, esperaMs: 600 }), /Login não confirmado.*senha inválidos/);
      Object.assign(portal, { recusarSenha: false, instavel: 99 });
      await assert.rejects(ensureLoggedIn(page, log, credenciais(), { aguardarIntervencao: false, esperaMs: 400 }), /não reconhecida \(HTTP 503/);
    } finally {
      Object.assign(portal, { sessaoValida: true, recusarSenha: false, instavel: 0 });
      await navegador.close();
      await log.close();
    }
  });
});
