/**
 * Troca de provedor, duplicados, bloqueio da conta, avisos de entrega e envio assistido.
 * Provedor simulado, Telegram e 360dialog substituídos: nenhuma chamada externa.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { FILA_ASSISTIDO, FILA_WHATSAPP } from '../automacao/filas';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { criarApp } from '../servidor/app';
import { AMBIENTE } from '../servidor/ambiente';
import { confirmarEnvioManual, criarTokenEnvio, lerTokenEnvio } from '../servicos/contato';
import { criarAdmin, criarCorretor } from '../servicos/corretores';
import { salvarIntegracao } from '../servicos/integracoes';
import { detalheLead, processarLeadCapturado } from '../servicos/leads';
import { bloqueioDaConta, enviarMensagemGravada, testarWhatsapp } from '../servicos/whatsapp';
import { provedorDoCorretor, provedorEscolhido } from '../whatsapp/provedores';
import { lerSaude } from '../whatsapp/provedores/cloud-api';
import { simulador } from '../whatsapp/provedores/simulado';
import { entregarAvisos, ligarProducao, processarFila } from './ajudantes';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:provedores');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

const FOTO = 'https://res.cloudinary.com/exemplo/image/upload/v1/fachada.jpg';
const SITE = 'https://exemplo.test/#empreendimento/vista-teste';
type Chamada = { url: URL; corpo: any; cabecalhos: Record<string, string> };

describe('camada de provedores do WhatsApp', { timeout: 90_000 }, () => {
  const db = getPrisma();
  const fetchReal = globalThis.fetch;
  const externas: Chamada[] = [];
  let responder: (c: Chamada) => { status?: number; corpo: unknown } = () => ({ corpo: { ok: true, result: {} } });
  let servidor: Server;
  let api = '';
  let corretorId = '';
  let outroId = '';
  const tok = { admin: '', lia: '', outra: '' };
  let n = 0;

  const captar = async (telefone = `7191000${String(1000 + ++n)}`, nome = 'Caio Fictício') => {
    const mdvop = `MDVOP-${600000 + ++n}`;
    await processarLeadCapturado(corretorId, { mdvop, portalOportunidadeId: crypto.randomUUID(), nome, telefone, empreendimentoTexto: 'Vista Teste', criadoNoPortalEm: new Date() }, new Date(Date.now() - 60_000));
    return db.lead.findUniqueOrThrow({ where: { corretorId_mdvop: { corretorId, mdvop } } });
  };
  const msg = (leadId: string) => db.mensagemWhatsapp.findFirstOrThrow({ where: { leadId, direcao: 'SAIDA' } });
  const usar = (provedor: string) => salvarIntegracao(corretorId, 'WHATSAPP', { config: { provedor, bloqueio: null }, estado: 'CONECTADO' });
  const pedir = async (metodo: string, caminho: string, token?: string, corpo?: unknown, cab: Record<string, string> = {}) => {
    const r = await fetchReal(api + caminho, { method: metodo, redirect: 'manual', headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(corpo ? { 'Content-Type': 'application/json' } : {}), ...cab }, body: corpo ? JSON.stringify(corpo) : undefined });
    const t = await r.text();
    return { status: r.status, texto: t, cabecalhos: r.headers, corpo: (r.headers.get('content-type') ?? '').includes('json') && t ? JSON.parse(t) : null };
  };

  before(async () => {
    AMBIENTE.whatsappSimulador = true;
    AMBIENTE.whatsappWebhookSegredo = 'segredo-do-webhook';
    AMBIENTE.urlPublica = 'https://api.exemplo.test';
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const c: Chamada = { url: new URL(String(url)), corpo: init?.body ? JSON.parse(String(init.body)) : null, cabecalhos: (init?.headers as Record<string, string>) ?? {} };
      externas.push(c);
      const r = responder(c);
      return new Response(JSON.stringify(r.corpo), { status: r.status ?? 200 });
    }) as typeof fetch;
    const admin = await criarAdmin({ nome: 'Admin Teste', email: 'admin.provedores@teste.local' }, null);
    const lia = await criarCorretor({ nome: 'Lia Fictícia', email: 'lia.provedores@teste.local' }, null);
    const outra = await criarCorretor({ nome: 'Outra Fictícia', email: 'outra.provedores@teste.local' }, null);
    [corretorId, outroId] = [lia.corretor.id, outra.corretor.id];
    await db.automacaoCorretor.updateMany({ where: { corretorId, chave: { in: ['armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'envio_whatsapp', 'registro_portal', 'notificacoes_telegram'] } }, data: { habilitada: true } });
    await ligarProducao(corretorId);
    await db.modeloWhatsapp.updateMany({ where: { corretorId }, data: { statusAprovacao: 'APROVADO', nomeTemplateMeta: 'boas_vindas' } });
    await salvarIntegracao(corretorId, 'TELEGRAM', { ativo: true, config: { chatId: '1', eventos: [] }, segredos: { botToken: '1:token-ficticio' } });
    await db.empreendimento.create({
      data: {
        nome: 'Vista Teste', nomeNormalizado: normalizarNome('Vista Teste'), slug: 'vista-teste', cidade: 'Salvador', statusRevisao: 'APROVADO', linkSite: SITE, resumoCurto: 'Perto do "mar" & do metrô',
        imagens: { create: [{ url: FOTO, enviarWhatsapp: true, principal: true, ordem: 0 }] },
        infosComerciais: { create: [{ categoria: 'LAZER', chave: 'rooftop', valorTexto: 'Rooftop', statusRevisao: 'APROVADO' }] },
      } as never,
    });
    servidor = criarApp().listen(0, '127.0.0.1');
    await new Promise((ok) => servidor.once('listening', ok));
    api = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const entrar = async (email: string, senha: string, papel: string) => (await pedir('POST', '/api/auth/login', undefined, { email, senha, papel })).corpo.token as string;
    tok.admin = await entrar('admin.provedores@teste.local', admin.senhaInicial, 'ADMIN');
    tok.lia = await entrar('lia.provedores@teste.local', lia.senhaInicial, 'CORRETOR');
    tok.outra = await entrar('outra.provedores@teste.local', outra.senhaInicial, 'CORRETOR');
  });
  beforeEach(async () => {
    Object.assign(simulador, { enviadas: [], avisos: [], contaBloqueada: false });
    externas.length = 0;
    responder = () => ({ corpo: { ok: true, result: {} } });
    AMBIENTE.linkPrevia = null;
    await db.tarefaFila.deleteMany({ where: { fila: { in: [FILA_ASSISTIDO, FILA_WHATSAPP] }, status: 'PENDENTE' } }); // sobras do teste anterior
    await usar('simulado');
  });
  after(async () => {
    globalThis.fetch = fetchReal;
    servidor.closeAllConnections();
    servidor.close();
    await disconnectPrisma();
  });

  it('envia mensagem, imagem e link do empreendimento e acompanha até a leitura', async () => {
    const l = await captar();
    await processarFila(FILA_WHATSAPP);
    assert.equal(simulador.enviadas.length, 1);
    const [e] = simulador.enviadas;
    assert.match(e.texto, /Caio/);
    assert.ok(e.texto.includes(SITE));
    assert.deepEqual(e.imagens, [FOTO]);
    assert.equal((await msg(l.id)).status, 'ENVIADA');
    const avisos = [...simulador.avisos].reverse(); // fora de ordem: o status só avança
    simulador.avisos.splice(0, 9, ...avisos);
    await entregarAvisos();
    const m = await msg(l.id);
    assert.deepEqual([m.status, m.provedor, !!m.entregueEm, !!m.lidaEm], ['LIDA', 'simulado', true, true]);
    assert.equal(await db.statusMensagemHistorico.count({ where: { mensagemId: m.id } }), 4);
  });

  it('duas execuções ao mesmo tempo: uma mensagem só, na mesma ficha ou em duas do mesmo cliente', async () => {
    const a = await captar('71920001101');
    const { id } = await msg(a.id);
    const rs = await Promise.all([1, 2, 3, 4].map(() => enviarMensagemGravada(id)));
    assert.equal(rs.filter((r) => r.ok).length, 1);
    assert.ok(rs.filter((r) => !r.ok).every((r) => r.erroCodigo === 'JA_PROCESSADA'));

    // Com e sem o nono dígito, é o mesmo telefone.
    const [b, c] = [await captar('71920001102'), await captar('7120001102')];
    const ids = [(await msg(b.id)).id, (await msg(c.id)).id];
    const dupla = await Promise.all(ids.map((x) => enviarMensagemGravada(x)));
    assert.deepEqual(dupla.map((r) => r.ok || r.erroCodigo).sort(), ['REPETIDA', true].sort());
    assert.equal(simulador.enviadas.length, 2);
    await processarFila(FILA_WHATSAPP); // as tarefas que sobraram não reenviam nada
    assert.equal(simulador.enviadas.length, 2);
  });

  it('conta bloqueada (131031): suspende a API, passa a mensagem para a corretora e volta quando a conta volta', async () => {
    simulador.contaBloqueada = true;
    const l = await captar();
    await processarFila(FILA_WHATSAPP);
    let m = await msg(l.id);
    assert.deepEqual([m.status, m.provedor, m.erroCodigo], ['PENDENTE', 'assistido', null]);
    assert.equal((await bloqueioDaConta(corretorId))?.codigo, '131031');
    assert.equal(await db.notificacao.count({ where: { corretorId, titulo: 'WhatsApp automático suspenso' } }), 1);
    const visao = (await pedir('GET', `/api/conexoes?corretorId=${corretorId}`, tok.admin)).corpo;
    assert.deepEqual([visao.whatsapp.estado, visao.whatsapp.bloqueio.codigo], ['ERRO', '131031']);

    // O próximo cliente nem chega à API.
    const tentativas = simulador.tentativas.size;
    const l2 = await captar();
    await processarFila(FILA_WHATSAPP);
    assert.equal(simulador.tentativas.size, tentativas);
    assert.equal((await msg(l2.id)).provedor, 'assistido');
    await processarFila(FILA_ASSISTIDO);
    assert.ok(await db.notificacao.findFirst({ where: { corretorId, chaveDeduplicacao: `enviar-mensagem:${m.id}` } }));

    // Conta liberada: na próxima reavaliação o envio automático volta sozinho; o que está com a corretora fica com ela.
    simulador.contaBloqueada = false;
    await salvarIntegracao(corretorId, 'WHATSAPP', { config: { bloqueio: { ...(await bloqueioDaConta(corretorId)), reavaliarEm: new Date(0).toISOString() } } });
    const l3 = await captar();
    await processarFila(FILA_WHATSAPP);
    assert.equal((await msg(l3.id)).status, 'ENVIADA');
    assert.equal(await bloqueioDaConta(corretorId), null);
    m = await msg(l.id);
    assert.deepEqual([m.status, m.provedor], ['PENDENTE', 'assistido']);
  });

  it('sem resposta da API: não reenvia e o aviso de entrega resolve depois', async () => {
    const l = await captar('71930000002');
    await processarFila(FILA_WHATSAPP);
    assert.deepEqual([(await msg(l.id)).status, (await msg(l.id)).erroCodigo], ['FALHOU', 'INCERTO']);
    // Outra oportunidade do mesmo cliente, enquanto não há confirmação: não arrisca.
    const l2 = await captar('71930000002');
    await processarFila(FILA_WHATSAPP);
    assert.equal((await msg(l2.id)).status, 'CANCELADA');
    assert.equal(simulador.enviadas.length, 1);
    const repetidos = [...simulador.avisos];
    await entregarAvisos();
    const m = await msg(l.id);
    assert.deepEqual([m.status, m.erroCodigo, !!m.enviadaEm, !!m.provedorMensagemId], ['LIDA', null, true, true]);
    assert.equal((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).etapa, 'AGUARDANDO_CONTATO');
    simulador.avisos.push(...repetidos);
    assert.equal(await entregarAvisos(), 0, 'aviso repetido não conta duas vezes');
    assert.equal(await db.tarefaFila.count({ where: { chaveIdempotencia: `${corretorId}:registro:${l.id}` } }), 1);
  });

  it('aceita pela API e recusada depois: suspende a conta e a corretora assume', async () => {
    const l = await captar('71930000005');
    await processarFila(FILA_WHATSAPP);
    assert.equal((await msg(l.id)).status, 'ENVIADA');
    await entregarAvisos();
    const m = await msg(l.id);
    assert.deepEqual([m.status, m.provedor, m.enviadaEm], ['PENDENTE', 'assistido', null]);
    assert.equal((await bloqueioDaConta(corretorId))?.codigo, '131031');
  });

  it('envio assistido: avisa com imagem e botão, abrir não marca nada e a confirmação vale uma vez', async () => {
    await usar('assistido');
    const l = await captar('71940000001', 'Zoé <script>alert(1)</script>');
    await processarFila(FILA_WHATSAPP);
    await processarFila(FILA_ASSISTIDO);
    assert.equal(simulador.enviadas.length, 0);
    const aviso = externas.at(-1)!;
    assert.match(aviso.url.pathname, /sendPhoto$/);
    assert.equal(aviso.corpo.photo, FOTO);
    const link = new URL(aviso.corpo.reply_markup.inline_keyboard[0][0].url);
    assert.equal(link.origin, 'https://api.exemplo.test');

    const pagina = await pedir('GET', link.pathname);
    assert.equal(pagina.status, 200);
    assert.match(pagina.cabecalhos.get('content-security-policy')!, /default-src 'none'/);
    assert.ok(!pagina.texto.includes('<script>'), 'o nome do cliente é escapado');
    assert.ok(pagina.texto.includes(`https://wa.me/5571940000001?text=`));
    assert.ok(pagina.texto.includes(FOTO));
    assert.equal((await msg(l.id)).status, 'PENDENTE', 'abrir a página não registra envio');

    assert.equal((await pedir('POST', `${link.pathname}/enviado`)).status, 303);
    const m = await msg(l.id);
    assert.deepEqual([m.status, m.provedor, m.provedorMensagemId], ['ENVIADA', 'assistido', null]);
    assert.equal((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).etapa, 'AGUARDANDO_CONTATO');
    assert.match((await pedir('GET', link.pathname)).texto, /registrada como enviada/);
    await pedir('POST', `${link.pathname}/enviado`);
    assert.equal(await db.interacaoLead.count({ where: { leadId: l.id, descricao: { startsWith: 'Mensagem enviada pelo WhatsApp' } } }), 1);

    // O mesmo cliente de novo: a corretora nem é incomodada.
    const l2 = await captar('71940000001');
    externas.length = 0;
    await processarFila(FILA_ASSISTIDO);
    assert.equal((await msg(l2.id)).status, 'CANCELADA');
    assert.equal(externas.length, 0);
  });

  it('confirmações simultâneas registram um contato; outra corretora não confirma', async () => {
    await usar('assistido');
    const l = await captar();
    const { id } = await msg(l.id);
    const rs = await Promise.all([1, 2, 3].map(() => confirmarEnvioManual(id, null)));
    assert.equal(rs.filter((r) => r.ok).length, 1);
    const l2 = await captar();
    const rota = `/api/leads/${l2.id}/mensagem/confirmar-envio`;
    assert.equal((await pedir('POST', rota)).status, 401);
    assert.equal((await pedir('POST', rota, tok.outra)).status, 404);
    const r = await pedir('POST', rota, tok.lia);
    assert.deepEqual([r.status, r.corpo.mensagem.status, r.corpo.mensagem.provedor], [200, 'ENVIADA', 'assistido']);
    assert.equal((await pedir('POST', rota, tok.lia)).status, 409);
  });

  it('Telegram: sem a imagem se ela for recusada; fora do ar, tenta de novo sem repetir o sino', async () => {
    await usar('assistido');
    responder = (c) => (c.url.pathname.endsWith('/sendPhoto') ? { status: 400, corpo: { ok: false, description: 'wrong file' } } : { corpo: { ok: true, result: {} } });
    await captar();
    await processarFila(FILA_ASSISTIDO);
    assert.deepEqual(externas.map((c) => c.url.pathname.split('/').at(-1)), ['sendPhoto', 'sendMessage']);
    assert.ok(externas[1].corpo.reply_markup);

    responder = () => ({ status: 502, corpo: {} });
    const l = await captar();
    await processarFila(FILA_ASSISTIDO);
    const tarefa = await db.tarefaFila.findFirstOrThrow({ where: { chaveIdempotencia: `${corretorId}:assistido:${l.id}` } });
    assert.equal(tarefa.status, 'PENDENTE');
    responder = () => ({ corpo: { ok: true, result: {} } });
    await db.tarefaFila.update({ where: { id: tarefa.id }, data: { disponivelEm: new Date() } });
    await processarFila(FILA_ASSISTIDO);
    assert.equal((await db.tarefaFila.findUniqueOrThrow({ where: { id: tarefa.id } })).status, 'CONCLUIDA');
    assert.equal(await db.notificacao.count({ where: { chaveDeduplicacao: `enviar-mensagem:${(await msg(l.id)).id}` } }), 1);
  });

  it('link da mensagem: adulterado, vencido ou de outra mensagem não abre', async () => {
    const id = crypto.randomUUID();
    const token = criarTokenEnvio(id);
    assert.equal(lerTokenEnvio(token), id);
    assert.equal(lerTokenEnvio(token, Date.now() + 49 * 3600_000), null);
    const [a, b, c] = token.split('.');
    const outro = criarTokenEnvio(crypto.randomUUID()).split('.');
    for (const ruim of [`${outro[0]}.${b}.${c}`, `${a}.zzzzzzz.${c}`, `${a}.${b}.${'A'.repeat(22)}`, 'x', '']) assert.equal(lerTokenEnvio(ruim), null);
    assert.equal((await pedir('GET', `/w/${a}.${b}.${'A'.repeat(22)}`)).status, 404);
    assert.equal((await pedir('POST', '/w/invalido/enviado')).status, 404);
  });

  it('link com prévia: mostra a imagem do empreendimento e leva ao site', async () => {
    const r = await pedir('GET', '/e/vista-teste');
    assert.equal(r.status, 200);
    assert.ok(r.texto.includes(`<meta property="og:image" content="${FOTO.replace('/upload/', '/upload/w_1200,h_630,c_fill,q_auto,f_jpg/')}">`));
    assert.ok(r.texto.includes(`content="0;url=${SITE}"`));
    assert.ok(r.texto.includes('&#34;mar&#34; &#38; do metrô'));
    assert.equal((await pedir('GET', '/e/nao-existe')).status, 404);
    await usar('assistido');
    const l = await captar();
    assert.ok((await detalheLead(l.id))!.mensagem!.textoEnvio.includes(SITE), 'sem LINK_PREVIA_URL, vai o link do site');
    AMBIENTE.linkPrevia = 'https://link.exemplo.test';
    const d = (await detalheLead(l.id))!.mensagem!;
    assert.ok(d.textoEnvio.includes('https://link.exemplo.test/e/vista-teste') && !d.textoEnvio.includes(SITE));
    assert.ok(d.texto.includes(SITE), 'o texto gravado não muda');
  });

  it('troca de provedor pelo painel: as credenciais de cada um continuam salvas', async () => {
    responder = (c) => ({ corpo: c.url.hostname === 'graph.facebook.com' ? { display_phone_number: '+55 71 90000-0001', verified_name: 'Conta Meta' } : { display_phone_number: '+55 71 90000-0002', verified_name: 'Conta 360' } });
    const salvar = (d: object) => pedir('PUT', `/api/conexoes/whatsapp/config?corretorId=${corretorId}`, tok.admin, d);
    const meta = await salvar({ phoneNumberId: '555000111', wabaId: '555000222', accessToken: 'token-meta-ficticio' });
    assert.deepEqual([meta.status, meta.corpo.whatsapp.provedor, meta.corpo.whatsapp.numero], [200, 'meta', '+55 71 90000-0001'], 'painel antigo, sem o campo provedor');
    const d360 = await salvar({ provedor: '360dialog', phoneNumberId: '777000111', chaveApi: 'chave-360-ficticia' });
    assert.deepEqual([d360.corpo.whatsapp.provedor, d360.corpo.whatsapp.numero, d360.corpo.whatsapp.webhookUrl], ['360dialog', '+55 71 90000-0002', 'https://api.exemplo.test/api/webhooks/whatsapp/360dialog']);
    assert.ok(!JSON.stringify(d360.corpo).includes('ficticia'), 'segredos nunca voltam');
    const ultima = externas.at(-1)!;
    assert.deepEqual([ultima.url.hostname, ultima.cabecalhos['D360-API-KEY']], ['waba-v2.360dialog.io', 'chave-360-ficticia']);
    const assistido = await salvar({ provedor: 'assistido' });
    assert.deepEqual([assistido.corpo.whatsapp.estado, await provedorDoCorretor(corretorId)], ['CONECTADO', null]);
    const volta = await salvar({ provedor: 'meta', phoneNumberId: '555000111', wabaId: '555000222' });
    assert.equal(volta.corpo.whatsapp.numero, '+55 71 90000-0001', 'voltou sem cadastrar o token de novo');
    assert.equal((await salvar({ provedor: 'whatsapp-web' })).status, 400);
    AMBIENTE.whatsappSimulador = false;
    try {
      assert.equal((await salvar({ provedor: 'simulado' })).status, 400);
      await usar('simulado');
      assert.equal(await provedorEscolhido(corretorId), 'meta', 'fora dos testes, o simulador nunca é usado');
    } finally {
      AMBIENTE.whatsappSimulador = true;
    }
  });

  it('360dialog: envia no formato da Cloud API, recebe avisos e respostas, e exige o segredo no webhook', async () => {
    await salvarIntegracao(corretorId, 'WHATSAPP', { config: { provedor: '360dialog', phoneNumberId360: '777000111', bloqueio: null }, segredos: { chave360dialog: 'chave-360-ficticia' } });
    AMBIENTE.whatsappEnvioReal = true; // o fetch está substituído
    try {
      responder = (c) => ({ corpo: c.url.pathname === '/messages' ? { messages: [{ id: 'wamid.360' }] } : { data: [{ name: 'boas_vindas', language: 'pt_BR', components: [{ type: 'HEADER', format: 'IMAGE' }] }], ok: true, result: {} } });
      const l = await captar('71950000001');
      await processarFila(FILA_WHATSAPP);
      const m = await msg(l.id);
      assert.deepEqual([m.status, m.provedor, m.provedorMensagemId], ['ENVIADA', '360dialog', 'wamid.360']);
      const envio = externas.find((c) => c.url.pathname === '/messages')!;
      assert.equal(envio.corpo.to, '5571950000001');
      assert.deepEqual(envio.corpo.template.components[0].parameters[0].image, { link: FOTO });
      assert.equal(envio.corpo.biz_opaque_callback_data, m.id);
      const agora = String(Math.floor(Date.now() / 1000));
      const aviso = { entry: [{ changes: [{ value: { metadata: { phone_number_id: '777000111' }, statuses: [{ id: 'wamid.360', status: 'delivered', timestamp: agora }], messages: [{ id: 'wamid.resp', from: '557150000001', timestamp: agora, type: 'text', text: { body: 'Quero visitar' } }] } }] }] };
      assert.equal((await pedir('POST', '/api/webhooks/whatsapp/360dialog', undefined, aviso)).status, 401);
      const r = await pedir('POST', '/api/webhooks/whatsapp/360dialog', 'segredo-do-webhook', aviso);
      assert.deepEqual([r.status, r.corpo.processados], [200, 2]);
      assert.equal((await msg(l.id)).status, 'ENTREGUE');
      assert.equal((await detalheLead(l.id))!.conversa.at(-1)!.texto, 'Quero visitar');
    } finally {
      AMBIENTE.whatsappEnvioReal = false;
    }
  });

  it('conta com dados legíveis mas bloqueada não aparece como conectada', async () => {
    const health_status = { can_send_message: 'BLOCKED', entities: [{ entity_type: 'PHONE_NUMBER', can_send_message: 'AVAILABLE' }, { entity_type: 'WABA', can_send_message: 'BLOCKED', errors: [{ error_code: 131031, error_description: 'Account locked.', possible_solution: 'Request a review.' }] }] };
    assert.equal(lerSaude(health_status).partes.length, 2);
    await salvarIntegracao(corretorId, 'WHATSAPP', { config: { provedor: 'meta', phoneNumberId: '555000111', wabaId: '555000222', bloqueio: null }, segredos: { accessToken: 'token-ficticio' } });
    responder = () => ({ corpo: { display_phone_number: '+55 71 90000-0001', health_status } });
    const r = await testarWhatsapp(corretorId);
    assert.equal(r.ok, false);
    assert.match(r.mensagem, /WABA.*Request a review/);
    assert.equal((await bloqueioDaConta(corretorId))?.codigo, '131031');
    assert.equal(await provedorEscolhido(outroId), 'meta', 'a escolha é de cada corretora');
  });
});
