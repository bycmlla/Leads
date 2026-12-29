/**
 * Envio pelo WhatsApp da corretora: modo de teste, prévia, modo produção, limite, plantão, quedas, duplicados e respostas.
 * WhatsApp, Cloudinary e demais chamadas externas substituídos: nada sai para a rede.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { FILA_ASSISTIDO, FILA_SEGUNDA, FILA_WHATSAPP } from '../automacao/filas';
import { gerenciador } from '../automacao/manager';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { AMBIENTE } from '../servidor/ambiente';
import { criarApp } from '../servidor/app';
import { GANCHOS, parearWhatsapp, situacaoWhatsapp } from '../servicos/conexao-whatsapp';
import { criarAdmin, criarCorretor } from '../servicos/corretores';
import { detalheLead, enfileirarProntas, processarLeadCapturado } from '../servicos/leads';
import { saudacao } from '../servicos/tempo';
import { enviarMensagemGravada } from '../servicos/whatsapp';
import { conexoesWhatsapp } from '../whatsapp/baileys/conexao';
import { ligarProducao, processarFila } from './ajudantes';
import { esperar, JPG, usarWhatsappFalso, WhatsappFalso } from './whatsapp-falso';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:baileys');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

const TESTE = AMBIENTE.whatsappTesteNumero!;
const NUMERO = '+5571988880001';
const foto = (n: string) => `https://res.cloudinary.com/exemplo/image/upload/v1/empreendimentos/${n}.jpg`;
const site = (s: string) => `https://exemplo.test/#empreendimento/${s}`;

describe('WhatsApp da corretora (Baileys)', { timeout: 120_000 }, () => {
  const db = getPrisma();
  const w = new WhatsappFalso();
  const fetchReal = globalThis.fetch;
  const baixadas: string[] = [];
  let imagensForaDoAr = false;
  let servidor: Server;
  let api = '';
  let corretorId = '';
  let usuarioId = '';
  const emp: Record<string, string> = {};
  const tok = { admin: '', lia: '', outra: '' };
  let n = 0;

  const captar = async (x: { emp?: string; telefone?: string; aceito?: boolean } = {}) => {
    const mdvop = `MDVOP-${900000 + ++n}`;
    await processarLeadCapturado(corretorId, { mdvop, portalOportunidadeId: crypto.randomUUID(), nome: 'Caio Sigiloso', email: 'caio@sigilo.test', telefone: x.telefone ?? `7199${String(1000000 + n)}`, empreendimentoTexto: x.emp ?? 'Rive', criadoNoPortalEm: new Date(), aceitoEm: x.aceito === false ? null : new Date() }, new Date(Date.now() - 60_000));
    return db.lead.findUniqueOrThrow({ where: { corretorId_mdvop: { corretorId, mdvop } } });
  };
  const msg = (leadId: string) => db.mensagemWhatsapp.findFirstOrThrow({ where: { leadId, direcao: 'SAIDA' } });
  const tarefa = (leadId: string) => db.tarefaFila.findUnique({ where: { chaveIdempotencia: `${corretorId}:primeiro-contato:${leadId}` } });
  const historico = async (leadId: string) => (await db.interacaoLead.findMany({ where: { leadId }, orderBy: { ocorridoEm: 'asc' } })).map((i) => i.descricao).join('\n');
  const pedir = async (metodo: string, caminho: string, token: string, corpo?: unknown) => {
    const r = await fetchReal(api + caminho, { method: metodo, headers: { Authorization: `Bearer ${token}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
    return { status: r.status, corpo: (await r.json().catch(() => null)) as any };
  };
  const testeAtual = async () => (await situacaoWhatsapp(corretorId)).ultimoTeste;
  /** Tudo o que não pode mudar durante um teste. */
  const retrato = async () => JSON.stringify([await db.lead.findMany({ orderBy: { id: 'asc' } }), await db.mensagemWhatsapp.findMany({ orderBy: { id: 'asc' } }), await db.interacaoLead.count(), await db.tarefaFila.findMany({ orderBy: { id: 'asc' } }), await db.statusMensagemHistorico.count()]);
  const segundaTarefa = async (leadId: string) => db.tarefaFila.findUnique({ where: { chaveIdempotencia: `${corretorId}:segunda-mensagem:${(await msg(leadId)).id}` } });
  const liberarFila = () => db.tarefaFila.updateMany({ where: { fila: { in: [FILA_WHATSAPP, FILA_SEGUNDA] }, status: 'PENDENTE' }, data: { disponivelEm: new Date(Date.now() - 1_000) } });
  const modoTeste = () => db.conexaoWhatsapp.update({ where: { corretorId }, data: { producaoDesde: null } });

  before(async () => {
    globalThis.fetch = (async (url: string | URL) => {
      const u = String(url);
      assert.equal(new URL(u).hostname, 'res.cloudinary.com', 'nenhuma outra chamada externa');
      if (imagensForaDoAr) return new Response('', { status: 503 });
      baixadas.push(u);
      return new Response(new Uint8Array(JPG));
    }) as typeof fetch;
    const admin = await criarAdmin({ nome: 'Admin Teste', email: 'admin.baileys@teste.local' }, null);
    const lia = await criarCorretor({ nome: 'Lia Fictícia', email: 'lia.baileys@teste.local' }, null);
    const outra = await criarCorretor({ nome: 'Outra Fictícia', email: 'outra.baileys@teste.local' }, null);
    corretorId = lia.corretor.id;
    usuarioId = admin.usuario.id;
    await db.configuracaoCorretor.update({ where: { corretorId }, data: { operacaoAtiva: true } });
    await db.automacaoCorretor.updateMany({ where: { corretorId, chave: { in: ['armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'envio_whatsapp'] } }, data: { habilitada: true } });
    for (const [nome, slug, imagens] of [['Rive', 'rive', 2], ['Salvador 220', 'salvador-220', 1], ['Sem Imagem', 'sem-imagem', 0], ['Sem Link', 'sem-link', 2]] as const) {
      const e = await db.empreendimento.create({
        data: {
          nome, nomeNormalizado: normalizarNome(nome), slug, cidade: 'Salvador', statusRevisao: 'APROVADO', linkSite: slug === 'sem-link' ? null : site(slug),
          imagens: { create: Array.from({ length: imagens }, (_, i) => ({ url: foto(`${slug}-0${i + 1}`), cloudinaryPublicId: `empreendimentos/${slug}-0${i + 1}`, principal: i === 0, ordem: i })) },
          infosComerciais: { create: [{ categoria: 'LAZER', chave: 'rooftop', valorTexto: 'Rooftop', statusRevisao: 'APROVADO' }] },
        } as never,
      });
      emp[slug] = e.id;
    }
    usarWhatsappFalso(w);
    conexoesWhatsapp.ganchos = GANCHOS;
    conexoesWhatsapp.iniciar();
    servidor = criarApp().listen(0, '127.0.0.1');
    await new Promise((ok) => servidor.once('listening', ok));
    api = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const entrar = async (email: string, senha: string, papel: string) => ((await (await fetchReal(`${api}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha, papel }) })).json()) as { token: string }).token;
    tok.admin = await entrar('admin.baileys@teste.local', admin.senhaInicial, 'ADMIN');
    tok.lia = await entrar('lia.baileys@teste.local', lia.senhaInicial, 'CORRETOR');
    tok.outra = await entrar('outra.baileys@teste.local', outra.senhaInicial, 'CORRETOR');
    await parearWhatsapp(corretorId, 'qr', null, { id: usuarioId, nome: 'Admin Teste' });
    await w.atual.aceitar(NUMERO);
    await esperar('conectar', async () => (await situacaoWhatsapp(corretorId)).conexao === 'CONECTADO' && (await situacaoWhatsapp(corretorId)).provedor === 'baileys');
  });
  beforeEach(async () => {
    AMBIENTE.whatsappEnvioReal = false;
    imagensForaDoAr = false;
    baixadas.length = 0;
    Object.assign(w, { enviadas: [], resposta: 'ok', semRede: false, restricao: null });
    w.semWhatsapp.clear();
    await esperar('estar conectado', () => conexoesWhatsapp.conectado(corretorId));
    await db.tarefaFila.deleteMany({ where: { fila: { in: [FILA_WHATSAPP, FILA_SEGUNDA, FILA_ASSISTIDO] } } });
    await db.mensagemWhatsapp.updateMany({ where: { enviadaEm: { not: null } }, data: { enviadaEm: new Date(Date.now() - 3 * 86_400_000) } }); // cada teste começa com o limite do dia livre
    await modoTeste();
  });
  after(async () => {
    await conexoesWhatsapp.encerrar();
    globalThis.fetch = fetchReal;
    AMBIENTE.whatsappEnvioReal = false;
    servidor.closeAllConnections();
    servidor.close();
    await disconnectPrisma();
  });

  // ------------------------------------------------------------------- modo de teste

  it('modo de teste: a mensagem do lead aceito fica só preparada, e nenhum caminho alcança o cliente', async () => {
    AMBIENTE.whatsappEnvioReal = true; // nem com o envio real liberado no servidor
    const l = await captar();
    const m = await msg(l.id);
    assert.equal(m.status, 'PENDENTE');
    assert.equal(await tarefa(l.id), null, 'não entra na fila');
    assert.equal((await enviarMensagemGravada(m.id)).erroCodigo, 'BLOQUEADO');
    const direto = await conexoesWhatsapp.preparar(corretorId, m.telefone, [{ texto: 'oi', imagem: null }]);
    assert.equal('recusa' in direto && direto.recusa.codigo, 'BLOQUEADO');
    // Mesmo que uma tarefa apareça na fila (ex.: voltaram para o modo de teste), ela não envia.
    await db.tarefaFila.create({ data: { corretorId, fila: FILA_WHATSAPP, tipo: 'primeiro_contato', payload: { mensagemId: m.id } } });
    await processarFila(FILA_WHATSAPP);
    assert.equal(w.enviadas.length, 0);
    assert.equal((await msg(l.id)).status, 'PENDENTE');
    assert.match((await gerenciador.calcularEstados(corretorId)).envio_whatsapp.detalhe, /Modo de teste/);
  });

  it('prévia: último lead aceito como referência, sem dados do cliente e com o número de teste como destino', async () => {
    const l = await captar();
    const { corpo: p } = await pedir('GET', `/api/whatsapp/teste/previa?corretorId=${corretorId}`, tok.admin);
    assert.deepEqual([p.pronto, p.destinatario, p.proprioNumero, p.referencia.mdvop, p.referencia.empreendimento], [true, TESTE, false, l.mdvop, 'Rive']);
    assert.deepEqual(p.imagens, [foto('rive-01'), foto('rive-02')]);
    assert.equal(p.link, site('rive'));
    assert.ok(p.texto.includes('Olá, Cliente!') && !p.texto.includes(site('rive')));
    assert.equal(p.segunda, `Confira mais detalhes do empreendimento 👇\n\n${site('rive')}`);
    const tudo = JSON.stringify({ ...p, cliente: null });
    for (const pessoal of ['Caio', 'Sigiloso', l.telefone!, l.telefone!.slice(-8), 'sigilo.test']) assert.ok(!tudo.includes(pessoal), pessoal);
    for (const t of [tok.lia, tok.outra]) {
      assert.equal((await pedir('GET', '/api/whatsapp/teste/previa', t)).status, 403, 'só o administrador vê o teste');
      assert.equal((await pedir('POST', '/api/whatsapp/teste/enviar', t, { assinatura: p.assinatura })).status, 403, 'só o administrador envia o teste');
    }
    assert.equal(w.enviadas.length, 0);
  });

  it('teste: envia só ao número de teste, a mensagem com as imagens e depois o link, sem tocar no histórico', async () => {
    await captar();
    const { corpo: p } = await pedir('GET', `/api/whatsapp/teste/previa?corretorId=${corretorId}`, tok.admin);
    const antes = await retrato();
    assert.equal((await pedir('POST', `/api/whatsapp/teste/enviar?corretorId=${corretorId}`, tok.admin, { assinatura: 'x'.repeat(43) })).status, 409, 'só envia o que foi mostrado na prévia');
    assert.equal(w.enviadas.length, 0);
    const r = await pedir('POST', `/api/whatsapp/teste/enviar?corretorId=${corretorId}`, tok.admin, { assinatura: p.assinatura });
    assert.deepEqual([r.status, r.corpo.ok, r.corpo.status], [200, true, 'ENVIADA']);
    assert.match(r.corpo.mensagem, /aceitou as duas mensagens/);
    assert.deepEqual(w.enviadas.map((e) => [e.telefone, e.de]), [[TESTE, NUMERO], [TESTE, NUMERO], [TESTE, NUMERO]]);
    assert.deepEqual(w.enviadas.map((e) => [e.parte.texto, !!e.parte.imagem]), [[p.texto, true], [null, true], [p.segunda, false]]);
    assert.equal((await testeAtual())!.segunda, 'ENVIADA');
    assert.deepEqual([w.enviadas[0].parte.imagem!.largura, w.enviadas[0].parte.imagem!.altura], [40, 30]);
    assert.ok(baixadas.every((u) => /\/image\/upload\/c_limit,w_/.test(u)), 'o Cloudinary já entrega no tamanho certo');
    // Entrega e leitura, fora de ordem e repetidas.
    const id = w.enviadas[0].id;
    for (const status of ['LIDA', 'ENTREGUE', 'ENVIADA', 'LIDA'] as const) w.atual.o.ouvinte.aoStatus({ mensagemId: id, status });
    await esperar('leitura', async () => (await testeAtual())?.status === 'LIDA' && !!(await testeAtual())?.entregueEm);
    assert.equal(await retrato(), antes, 'lead, mensagens, histórico e filas ficam intactos');
    assert.equal((await pedir('POST', `/api/whatsapp/teste/enviar?corretorId=${corretorId}`, tok.admin, { assinatura: p.assinatura })).status, 409, 'toque duplo não repete');
    assert.equal(w.enviadas.length, 3);
  });

  it('teste com o próprio número conectado, sem confirmação e recusado', async () => {
    const numero = AMBIENTE.whatsappTesteNumero;
    AMBIENTE.whatsappTesteNumero = NUMERO;
    try {
      const enviar = async () => {
        await db.$executeRaw`UPDATE "conexoes_whatsapp" SET "ultimo_teste" = NULL`;
        const { corpo: p } = await pedir('GET', `/api/whatsapp/teste/previa?corretorId=${corretorId}`, tok.admin);
        return { p, r: (await pedir('POST', `/api/whatsapp/teste/enviar?corretorId=${corretorId}`, tok.admin, { assinatura: p.assinatura })).corpo };
      };
      const ok = await enviar();
      assert.deepEqual([ok.p.proprioNumero, ok.r.ok, w.enviadas[0].telefone, w.enviadas[0].de], [true, true, NUMERO, NUMERO]);
      assert.match(ok.r.mensagem, /conversa com você mesma, sem notificação/);
      w.resposta = 'mudo';
      const antes = w.enviadas.length;
      assert.equal((await enviar()).r.status, 'INCERTO');
      assert.equal(w.enviadas.length, antes + 1, 'sem confirmação da primeira, a segunda não sai');
      w.atual.o.ouvinte.aoStatus({ mensagemId: w.enviadas.at(-1)!.id, status: 'ENVIADA' });
      await esperar('confirmação atrasada', async () => (await testeAtual())?.status === 'ENVIADA');
      w.resposta = 463;
      assert.match((await enviar()).r.mensagem, /limitando conversas novas/);
    } finally {
      AMBIENTE.whatsappTesteNumero = numero;
    }
  });

  it('teste indisponível: sem número de teste, sem conexão ou com a imagem fora do ar, explica e não envia', async () => {
    const numero = AMBIENTE.whatsappTesteNumero;
    AMBIENTE.whatsappTesteNumero = null;
    const semNumero = (await pedir('GET', `/api/whatsapp/teste/previa?corretorId=${corretorId}`, tok.admin)).corpo;
    AMBIENTE.whatsappTesteNumero = numero;
    assert.equal(semNumero.pronto, false);
    assert.match(semNumero.impedimentos[0], /WHATSAPP_TESTE_NUMERO/);
    const { corpo: p } = await pedir('GET', `/api/whatsapp/teste/previa?corretorId=${corretorId}`, tok.admin);
    imagensForaDoAr = true;
    await db.$executeRaw`UPDATE "conexoes_whatsapp" SET "ultimo_teste" = NULL`;
    const r = await pedir('POST', `/api/whatsapp/teste/enviar?corretorId=${corretorId}`, tok.admin, { assinatura: p.assinatura });
    assert.deepEqual([r.status, w.enviadas.length], [409, 0]);
    assert.match(r.corpo.erro ?? r.corpo.mensagem ?? JSON.stringify(r.corpo), /Nada foi enviado/);
  });

  // ------------------------------------------------------------------- botão da ficha

  const enviarDaFicha = (leadId: string, t = tok.lia) => pedir('POST', `/api/leads/${leadId}/mensagem/enviar`, t);

  it('ficha: o clique manda para o celular do cliente, com as imagens, mesmo em modo de teste; o automático continua parado', async () => {
    const [l, outro] = [await captar(), await captar()];
    assert.equal((await enviarDaFicha(l.id, tok.outra)).status, 404, 'outra corretora não envia');
    assert.equal(w.enviadas.length, 0);
    const r = await enviarDaFicha(l.id);
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.deepEqual(w.enviadas.map((e) => [e.telefone, e.parte.texto, !!e.parte.imagem]), [[l.telefone, (await msg(l.id)).conteudo, true], [l.telefone, null, true]]);
    assert.ok(!w.enviadas.some((e) => e.telefone === TESTE), 'nada vai para o número de teste');
    const m = await msg(l.id);
    assert.equal(m.status, 'ENVIADA');
    for (const status of ['ENTREGUE', 'LIDA'] as const) w.atual.o.ouvinte.aoStatus({ mensagemId: m.provedorMensagemId!, status });
    await esperar('leitura', async () => (await msg(l.id)).status === 'LIDA');
    assert.match(await historico(l.id), /enviada pela ficha/);
    assert.equal((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).etapa, 'AGUARDANDO_CONTATO');
    assert.equal((await enviarDaFicha(l.id)).status, 409, 'não repete');
    // O link é a continuação do clique: sai mesmo em modo de teste.
    await processarFila(FILA_SEGUNDA);
    assert.deepEqual(w.enviadas.slice(2).map((e) => [e.telefone, e.parte.texto, e.parte.imagem]), [[l.telefone, (await msg(l.id)).segundaTexto, null]]);
    // O clique vale só para a mensagem clicada: o outro cliente e a fila seguem travados.
    assert.equal((await enviarMensagemGravada((await msg(outro.id)).id)).erroCodigo, 'BLOQUEADO');
    await db.tarefaFila.create({ data: { corretorId, fila: FILA_WHATSAPP, tipo: 'primeiro_contato', payload: { mensagemId: (await msg(outro.id)).id } } });
    await processarFila(FILA_WHATSAPP);
    await liberarFila();
    await processarFila(FILA_SEGUNDA);
    assert.equal(w.enviadas.length, 3);
  });

  it('testar com o último lead aceito: mostra e envia a mensagem da ficha ao próprio cliente, uma vez; descartado não conta', async () => {
    const previa = async () => (await pedir('GET', `/api/whatsapp/teste/previa?corretorId=${corretorId}`, tok.admin)).corpo.cliente;
    const [l, descartado] = [await captar(), await captar()];
    await db.lead.update({ where: { id: descartado.id }, data: { status: 'DESCARTADO' } });
    const p = await previa();
    assert.deepEqual(p, { leadId: l.id, nome: l.nome, telefone: l.telefone, texto: (await msg(l.id)).conteudo, segunda: `Confira mais detalhes do empreendimento 👇\n\n${site('rive')}`, imagens: [foto('rive-01'), foto('rive-02')], impedimento: null });
    const r = await enviarDaFicha(p.leadId);
    assert.equal(r.status, 200);
    assert.match(r.corpo.mensagem, /O link vai logo em seguida, na segunda mensagem/);
    assert.deepEqual(w.enviadas.map((e) => [e.telefone, e.parte.texto]), [[l.telefone, p.texto], [l.telefone, null]]);
    assert.match((await previa()).impedimento, /já foi enviada/);
    assert.equal((await enviarDaFicha(p.leadId)).status, 409);
    assert.equal(w.enviadas.length, 2);
  });

  it('ficha: toque duplo manda uma vez; descartado, sem confirmação anterior e acima do limite do dia não saem', async () => {
    const antigo = await captar();
    const descartado = await captar();
    await db.lead.update({ where: { id: descartado.id }, data: { status: 'DESCARTADO' } });
    const rs = await Promise.all([enviarDaFicha(antigo.id), enviarDaFicha(antigo.id)]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual(w.enviadas.map((e) => e.telefone), [antigo.telefone, antigo.telefone], 'texto com a imagem e a segunda imagem');
    assert.equal((await enviarDaFicha(descartado.id)).status, 409);
    const mudo = await captar({ aceito: false });
    await db.mensagemWhatsapp.updateMany({ where: { leadId: mudo.id }, data: { status: 'FALHOU', erroCodigo: 'INCERTO' } });
    assert.match(JSON.stringify((await enviarDaFicha(mudo.id)).corpo), /não confirmou o envio anterior/);
    assert.equal(w.enviadas.length, 2);
    await db.mensagemWhatsapp.updateMany({ where: { leadId: mudo.id }, data: { status: 'CANCELADA' } }); // sem confirmação conta no limite do dia dos próximos testes
    await db.configuracaoCorretor.update({ where: { corretorId }, data: { limiteDiarioMensagens: 1 } });
    assert.match(JSON.stringify((await enviarDaFicha((await captar()).id)).corpo), /limite de 1 primeiros contatos/);
    await db.configuracaoCorretor.update({ where: { corretorId }, data: { limiteDiarioMensagens: 10 } });
    assert.equal(w.enviadas.length, 2);
  });

  // ------------------------------------------------------------------- modo produção

  it('modo produção: só o administrador liga, com o servidor liberado e o consentimento confirmado; leads antigos ficam de fora', async () => {
    const antigo = await captar();
    const ligar = (t: string, consentimento = true) => pedir('PUT', `/api/whatsapp/modo?corretorId=${corretorId}`, t, { modo: 'PRODUCAO', consentimento });
    assert.equal((await ligar(tok.lia)).status, 403);
    assert.equal((await ligar(tok.admin)).status, 409, 'bloqueado no servidor');
    AMBIENTE.whatsappEnvioReal = true;
    assert.equal((await ligar(tok.admin, false)).status, 400);
    const r = await ligar(tok.admin);
    assert.deepEqual([r.status, r.corpo.modo], [200, 'PRODUCAO']);
    await db.tarefaFila.create({ data: { corretorId, fila: FILA_WHATSAPP, tipo: 'primeiro_contato', payload: { mensagemId: (await msg(antigo.id)).id } } });
    await processarFila(FILA_WHATSAPP);
    assert.equal(w.enviadas.length, 0, 'mensagem preparada antes não sai');
    const novo = await captar();
    await processarFila(FILA_WHATSAPP);
    assert.deepEqual(w.enviadas.map((e) => e.telefone), [novo.telefone, novo.telefone]);
    assert.ok(await db.logAuditoria.count({ where: { acao: 'whatsapp_producao_ligada' } }));
    const v = await pedir('PUT', `/api/whatsapp/modo?corretorId=${corretorId}`, tok.admin, { modo: 'TESTE' });
    assert.equal(v.corpo.modo, 'TESTE');
  });

  it('todo lead aceito recebe sozinho, mesmo aceito por outro servidor ou à mão; descartado, não aceito e antigo não', async () => {
    const antigo = await captar(); // pronto antes de ligar o modo produção
    await db.mensagemWhatsapp.updateMany({ where: { status: 'PENDENTE' }, data: { criadoEm: new Date(Date.now() - 2 * 3600_000) } }); // e o que sobrou dos outros testes
    // Outro servidor (sem o envio ligado) aceita e só prepara: a mensagem nasce sem tarefa de envio.
    const [aceito, descartado, naoAceito] = [await captar(), await captar(), await captar()];
    await db.lead.update({ where: { id: descartado.id }, data: { status: 'DESCARTADO' } });
    await db.lead.update({ where: { id: naoAceito.id }, data: { aceitoEm: null, fase: 'Lead', subfase: 'Lead não aceito' } });
    assert.equal(await enfileirarProntas(corretorId), 0, 'em modo de teste nada entra na fila');
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    assert.equal(await enfileirarProntas(corretorId), 1);
    assert.equal(await enfileirarProntas(corretorId), 0, 'uma vez por lead');
    await processarFila(FILA_WHATSAPP);
    assert.deepEqual(w.enviadas.map((e) => [e.telefone, e.parte.texto]), [[aceito.telefone, (await msg(aceito.id)).conteudo], [aceito.telefone, null]]);
    assert.equal(await enfileirarProntas(corretorId), 0);
    // Aceito à mão pela corretora e já em tentativa de contato no portal.
    const mdvop = `MDVOP-${900000 + ++n}`;
    await processarLeadCapturado(corretorId, { mdvop, portalOportunidadeId: crypto.randomUUID(), nome: 'Rui Fictício', telefone: '71988887777', empreendimentoTexto: 'Rive', fase: 'Lead', subfase: 'Lead em tentativa de contato', criadoNoPortalEm: new Date() }, new Date(Date.now() - 60_000));
    await processarFila(FILA_WHATSAPP);
    assert.deepEqual(w.enviadas.slice(2).map((e) => e.telefone), ['+5571988887777', '+5571988887777']);
    for (const l of [antigo, descartado, naoAceito]) assert.equal((await msg(l.id)).status, 'PENDENTE');
  });

  it('leads simultâneos: cada um recebe o texto, o link e as imagens do próprio empreendimento, uma vez', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    const [a, b, c] = await Promise.all([captar({ emp: 'Rive' }), captar({ emp: 'Salvador 220' }), captar({ emp: 'Sem Imagem' })]);
    await Promise.all([processarFila(FILA_WHATSAPP), processarFila(FILA_WHATSAPP), processarFila(FILA_WHATSAPP), processarFila(FILA_SEGUNDA), processarFila(FILA_SEGUNDA)]);
    await liberarFila();
    await Promise.all([processarFila(FILA_WHATSAPP), processarFila(FILA_SEGUNDA), processarFila(FILA_SEGUNDA)]);
    const de = (t: string) => w.enviadas.filter((e) => e.telefone === t);
    assert.deepEqual([de(a.telefone!).length, de(b.telefone!).length, de(c.telefone!).length], [3, 2, 2]);
    for (const [l, slug] of [[a, 'rive'], [b, 'salvador-220'], [c, 'sem-imagem']] as const) {
      const { texto } = de(l.telefone!)[0].parte;
      assert.deepEqual(de(l.telefone!).filter((e) => e.parte.texto?.includes('http')).map((e) => e.parte.texto), [`Confira mais detalhes do empreendimento 👇\n\n${site(slug)}`], slug);
      assert.deepEqual([de(l.telefone!).at(-1)!.id, 'ENVIADA'], [(await msg(l.id)).segundaProvedorId, (await msg(l.id)).segundaStatus], 'o link é sempre a última');
      assert.ok(texto!.includes('Caio'));
      const m = await msg(l.id);
      assert.deepEqual([m.status, m.provedor, m.provedorMensagemId], ['ENVIADA', 'baileys', de(l.telefone!)[0].id]);
      assert.match(await historico(l.id), new RegExp(`Mensagem enviada pelo WhatsApp .* · ${l.mdvop}`));
      assert.ok(!/template/i.test(await historico(l.id)));
    }
    assert.equal(de(c.telefone!)[0].parte.imagem, null);
    const naConversa = async (l: { id: string }) => (await detalheLead(l.id))!.conversa[0].imagens;
    assert.deepEqual([await naConversa(a), await naConversa(b), await naConversa(c)], [[foto('rive-01'), foto('rive-02')], [foto('salvador-220-01')], []], 'a ficha mostra as imagens que foram');
    // Confirmações no histórico.
    const [m] = [await msg(a.id)];
    for (const status of ['ENTREGUE', 'LIDA'] as const) w.atual.o.ouvinte.aoStatus({ mensagemId: m.provedorMensagemId!, status });
    await esperar('leitura', async () => (await msg(a.id)).status === 'LIDA');
    const d = (await detalheLead(a.id))!.mensagem!;
    assert.ok(d.enviadaEm && d.entregueEm && d.lidaEm);
  });

  it('desconectado: a mensagem espera na fila e sai uma única vez quando a conexão volta', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    w.semRede = true;
    w.atual.cair(428);
    await esperar('cair', async () => (await situacaoWhatsapp(corretorId)).conexao === 'RECONECTANDO');
    const l = await captar();
    await processarFila(FILA_WHATSAPP);
    const t = (await tarefa(l.id))!;
    assert.deepEqual([t.status, t.tentativas, w.enviadas.length, (await msg(l.id)).status], ['PENDENTE', 0, 0, 'PENDENTE']);
    assert.ok(t.disponivelEm > new Date());
    assert.equal((await situacaoWhatsapp(corretorId)).pendentes, 1);
    // Dois servidores no ar (publicação): quem não está com a conexão devolve logo, para o outro enviar.
    const c = await db.conexaoWhatsapp.findUniqueOrThrow({ where: { corretorId } });
    await db.conexaoWhatsapp.update({ where: { corretorId }, data: { estado: 'CONECTADO', instanciaId: 'outro-servidor', leaseAte: new Date(Date.now() + 60_000) } });
    await liberarFila();
    await processarFila(FILA_WHATSAPP);
    assert.ok((await tarefa(l.id))!.disponivelEm.getTime() - Date.now() < 5_000);
    await db.conexaoWhatsapp.update({ where: { corretorId }, data: { estado: c.estado, instanciaId: c.instanciaId, leaseAte: c.leaseAte } });
    await liberarFila();
    await processarFila(FILA_WHATSAPP); // o outro saiu do ar: volta a esperar a conexão
    w.semRede = false;
    await esperar('liberar a fila', async () => (await tarefa(l.id))!.disponivelEm <= new Date());
    await Promise.all([processarFila(FILA_WHATSAPP), processarFila(FILA_WHATSAPP)]);
    assert.equal(w.enviadas.length, 2, 'as duas imagens de um único contato');
    assert.equal((await msg(l.id)).status, 'ENVIADA');
  });

  it('sem confirmação do WhatsApp: resultado incerto, nunca reenviado; a confirmação atrasada resolve', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    w.resposta = 'mudo';
    const l = await captar({ emp: 'Salvador 220' });
    await processarFila(FILA_WHATSAPP);
    await liberarFila();
    await processarFila(FILA_WHATSAPP);
    let m = await msg(l.id);
    assert.deepEqual([m.status, m.erroCodigo, w.enviadas.length], ['FALHOU', 'INCERTO', 1]);
    w.atual.o.ouvinte.aoStatus({ mensagemId: w.enviadas[0].id, status: 'ENTREGUE' });
    await esperar('resolver', async () => (m = await msg(l.id)).status === 'ENTREGUE');
    assert.equal(m.erroCodigo, null);
    await esperar('concluir', async () => (await db.lead.findUniqueOrThrow({ where: { id: l.id } })).etapa === 'AGUARDANDO_CONTATO');
  });

  it('limite diário: o excedente aguarda, com um único aviso, e sai se o administrador aumentar', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId, 2);
    const ls = [];
    for (let i = 0; i < 4; i++) ls.push(await captar({ emp: 'Sem Imagem' }));
    await processarFila(FILA_WHATSAPP);
    await liberarFila();
    await processarFila(FILA_WHATSAPP);
    await processarFila(FILA_SEGUNDA);
    assert.equal(w.enviadas.length, 4, 'dois contatos, de duas mensagens cada');
    assert.equal(await db.notificacao.count({ where: { corretorId, titulo: 'Limite diário de mensagens atingido' } }), 1);
    const s = await situacaoWhatsapp(corretorId);
    assert.deepEqual([s.limiteDiario, s.enviadasHoje, s.pendentes], [2, 2, 2]);
    assert.equal((await pedir('PUT', `/api/whatsapp/limite?corretorId=${corretorId}`, tok.lia, { limite: 50 })).status, 403);
    assert.equal((await pedir('PUT', `/api/whatsapp/limite?corretorId=${corretorId}`, tok.admin, { limite: 3 })).corpo.limiteDiario, 3);
    await processarFila(FILA_WHATSAPP);
    await processarFila(FILA_SEGUNDA);
    assert.equal(w.enviadas.length, 6);
    assert.equal((await situacaoWhatsapp(corretorId)).enviadasHoje, 3);
  });

  it('operação pausada segura o envio; fora do plantão, só o que acabou de ser aceito sai', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    const l = await captar({ emp: 'Sem Imagem' });
    await db.configuracaoCorretor.update({ where: { corretorId }, data: { operacaoAtiva: false } });
    await processarFila(FILA_WHATSAPP);
    assert.equal(w.enviadas.length, 0);
    await db.configuracaoCorretor.update({ where: { corretorId }, data: { operacaoAtiva: true, modoAceite: 'PLANTOES' } }); // sem nenhum plantão cadastrado
    await db.mensagemWhatsapp.update({ where: { id: (await msg(l.id)).id }, data: { criadoEm: new Date(Date.now() - 20 * 60_000) } });
    await liberarFila();
    await processarFila(FILA_WHATSAPP);
    assert.equal(w.enviadas.length, 0, 'esperou demais: só no próximo plantão');
    await captar({ emp: 'Sem Imagem' });
    await processarFila(FILA_WHATSAPP);
    assert.equal(w.enviadas.length, 1, 'aceito agora: é a continuação do aceite');
    await db.configuracaoCorretor.update({ where: { corretorId }, data: { modoAceite: 'ATIVADO_24H' } });
  });

  it('imagem trocada de empreendimento ou desmarcada depois do preparo não é enviada', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    const l = await captar({ emp: 'Rive' });
    const [principal, complementar] = await db.empreendimentoImagem.findMany({ where: { empreendimentoId: emp.rive }, orderBy: { ordem: 'asc' } });
    await db.empreendimentoImagem.update({ where: { id: principal.id }, data: { empreendimentoId: emp['salvador-220'] } });
    await db.empreendimentoImagem.update({ where: { id: complementar.id }, data: { enviarWhatsapp: false } });
    await processarFila(FILA_WHATSAPP);
    assert.deepEqual(w.enviadas.map((e) => [e.telefone, e.parte.imagem]), [[l.telefone, null]]);
    assert.equal(baixadas.length, 0);
    await db.empreendimentoImagem.update({ where: { id: principal.id }, data: { empreendimentoId: emp.rive } });
    await db.empreendimentoImagem.update({ where: { id: complementar.id }, data: { enviarWhatsapp: true } });
  });

  it('imagem fora do ar: tenta de novo e, na última tentativa, segue sem as imagens', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    imagensForaDoAr = true;
    const l = await captar({ emp: 'Rive' });
    for (let i = 0; i < 5; i++) {
      await processarFila(FILA_WHATSAPP);
      if (i < 4) assert.equal(w.enviadas.length, 0);
      await liberarFila();
    }
    await processarFila(FILA_SEGUNDA);
    assert.equal(w.enviadas.length, 2);
    assert.ok(w.enviadas[1].parte.texto!.includes(site('rive')));
    assert.equal((await msg(l.id)).status, 'ENVIADA');
  });

  // ------------------------------------------------------------------- primeiro contato em duas mensagens

  const producao = async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
  };
  const LINK = `Confira mais detalhes do empreendimento 👇\n\n${site('rive')}`;
  const para = (l: { telefone: string | null }) => w.enviadas.filter((e) => e.telefone === l.telefone).map((e) => [e.parte.texto, !!e.parte.imagem]);
  const avisar = (mensagemId: string, status: 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU') => w.atual.o.ouvinte.aoStatus({ mensagemId, status });

  it('duas mensagens: a apresentação com as imagens e depois o link; é um contato só e a ficha mostra as duas', async () => {
    await producao();
    const l = await captar();
    await processarFila(FILA_WHATSAPP);
    await processarFila(FILA_SEGUNDA);
    const agora = saudacao(new Date(), 'America/Bahia');
    const primeira = `Olá, Caio! ${agora}, tudo bem? 😊\n\nSou Lia Fictícia, do comercial da Construtora Moura Dubeux.\n\nRecebi seu cadastro de interesse no Rive e estou entrando em contato para te passar mais informações sobre o empreendimento.\n\n🏢 Em Salvador, com rooftop.`;
    assert.deepEqual(para(l), [[primeira, true], [null, true], [LINK, false]]);
    assert.equal((await situacaoWhatsapp(corretorId)).enviadasHoje, 1);
    const m = await msg(l.id);
    assert.equal(await db.mensagemWhatsapp.count({ where: { leadId: l.id } }), 1);
    // Cada uma tem a própria confirmação.
    avisar(m.segundaProvedorId!, 'LIDA');
    avisar(m.segundaProvedorId!, 'ENTREGUE');
    await esperar('leitura do link', async () => (await msg(l.id)).segundaStatus === 'LIDA');
    const d = (await detalheLead(l.id))!;
    assert.deepEqual(d.conversa.map((c) => [c.texto, c.status, c.imagens.length]), [[primeira, 'ENVIADA', 2], [LINK, 'LIDA', 0]]);
    assert.deepEqual([d.statusMensagem, d.mensagem!.segunda!.status], ['ENVIADA', 'LIDA']);
    // Nada mais sai, por nenhum caminho.
    await liberarFila();
    await Promise.all([processarFila(FILA_WHATSAPP), processarFila(FILA_SEGUNDA)]);
    assert.equal((await enviarDaFicha(l.id)).status, 409);
    assert.equal(para(l).length, 3);
  });

  it('sem link cadastrado: vai só a apresentação, com as imagens, e a pendência fica registrada', async () => {
    await producao();
    const l = await captar({ emp: 'Sem Link' });
    await processarFila(FILA_WHATSAPP);
    await liberarFila();
    await processarFila(FILA_SEGUNDA);
    assert.deepEqual(para(l).map(([, imagem]) => imagem), [true, true]);
    assert.deepEqual([(await msg(l.id)).segundaTexto, await segundaTarefa(l.id)], [null, null]);
    assert.match(await historico(l.id), /Materiais pendentes de Sem Link: link do site/);
  });

  it('a saudação é a da hora do envio, não a do preparo', async () => {
    await producao();
    const l = await captar();
    const agora = saudacao(new Date(), 'America/Bahia');
    const outra = agora === 'Bom dia' ? 'Boa noite' : 'Bom dia';
    const m = await msg(l.id);
    await db.mensagemWhatsapp.update({ where: { id: m.id }, data: { conteudo: m.conteudo.replace(agora, outra) } });
    assert.ok((await detalheLead(l.id))!.mensagem!.texto.startsWith(`Olá, Caio! ${agora}, tudo bem?`), 'a prévia da ficha já mostra a de agora');
    await processarFila(FILA_WHATSAPP);
    assert.ok(w.enviadas[0].parte.texto!.startsWith(`Olá, Caio! ${agora}, tudo bem?`));
    assert.equal((await msg(l.id)).conteudo, w.enviadas[0].parte.texto, 'o histórico guarda o que foi');
  });

  it('a conexão cai entre as duas: só o link é retomado, uma vez, e a primeira nunca se repete', async () => {
    await producao();
    const l = await captar();
    await processarFila(FILA_WHATSAPP);
    w.semRede = true;
    w.atual.cair(428);
    await esperar('cair', async () => !conexoesWhatsapp.conectado(corretorId));
    await processarFila(FILA_SEGUNDA);
    const t = (await segundaTarefa(l.id))!;
    assert.deepEqual([t.status, t.tentativas, (await msg(l.id)).segundaStatus, para(l).length], ['PENDENTE', 0, 'PENDENTE', 2]);
    assert.ok(t.disponivelEm > new Date());
    w.semRede = false;
    await esperar('liberar', async () => (await segundaTarefa(l.id))!.disponivelEm <= new Date());
    await Promise.all([processarFila(FILA_SEGUNDA), processarFila(FILA_SEGUNDA), processarFila(FILA_WHATSAPP)]);
    assert.deepEqual(para(l).slice(2), [[LINK, false]]);
  });

  it('primeira sem confirmação: o link espera; se a confirmação chega depois, ele sai', async () => {
    await producao();
    w.resposta = 'mudo';
    const l = await captar();
    await processarFila(FILA_WHATSAPP);
    w.resposta = 'ok';
    await liberarFila();
    await processarFila(FILA_SEGUNDA);
    assert.deepEqual([para(l).length, (await msg(l.id)).segundaStatus, (await segundaTarefa(l.id))!.status], [1, 'PENDENTE', 'PENDENTE']);
    avisar(w.enviadas[0].id, 'ENTREGUE');
    await esperar('liberar', async () => (await segundaTarefa(l.id))!.disponivelEm <= new Date());
    await processarFila(FILA_SEGUNDA);
    assert.deepEqual(para(l).map(([texto]) => texto).slice(1), [LINK]);
  });

  it('o servidor cai depois da primeira ou durante a segunda: retoma o que falta e não repete o que pode ter ido', async () => {
    await producao();
    // Caiu antes de gravar que a primeira foi aceita: o aviso de entrega conta, e o agendamento feito na reserva traz o link.
    const a = await captar();
    await processarFila(FILA_WHATSAPP);
    await db.mensagemWhatsapp.updateMany({ where: { leadId: a.id }, data: { status: 'ENFILEIRADA', enviadaEm: null } });
    await processarFila(FILA_SEGUNDA);
    assert.equal(para(a).length, 2, 'com a primeira em andamento o link não sai');
    avisar((await msg(a.id)).provedorMensagemId!, 'ENTREGUE');
    await esperar('entrega', async () => (await msg(a.id)).status === 'ENTREGUE');
    await liberarFila();
    await Promise.all([processarFila(FILA_WHATSAPP), processarFila(FILA_SEGUNDA)]);
    assert.deepEqual(para(a).slice(2), [[LINK, false]]);
    // Caiu com o link em andamento: pode ter chegado, então não reenvia. A confirmação atrasada resolve.
    const b = await captar();
    await processarFila(FILA_WHATSAPP);
    await db.mensagemWhatsapp.updateMany({ where: { leadId: b.id }, data: { segundaStatus: 'ENFILEIRADA', segundaProvedorId: '3EB0TESTE' } });
    await processarFila(FILA_SEGUNDA);
    await liberarFila();
    await processarFila(FILA_SEGUNDA);
    let m = await msg(b.id);
    assert.deepEqual([para(b).length, m.status, m.segundaStatus, m.segundaErroCodigo], [2, 'ENVIADA', 'FALHOU', 'INCERTO']);
    assert.equal(await db.notificacao.count({ where: { chaveDeduplicacao: `segunda-falhou:${m.id}` } }), 1);
    avisar('3EB0TESTE', 'ENTREGUE');
    await esperar('resolver', async () => (m = await msg(b.id)).segundaStatus === 'ENTREGUE');
    assert.deepEqual([m.segundaErro, !!m.segundaEnviadaEm], [null, true]);
  });

  it('link recusado ou sem confirmação: a primeira continua enviada, nada se repete e a corretora é avisada', async () => {
    await producao();
    for (const [resposta, codigo] of [[500, '500'], ['mudo', 'INCERTO']] as const) {
      w.resposta = 'ok';
      const l = await captar();
      await processarFila(FILA_WHATSAPP);
      w.resposta = resposta;
      await processarFila(FILA_SEGUNDA);
      await liberarFila();
      await Promise.all([processarFila(FILA_WHATSAPP), processarFila(FILA_SEGUNDA)]);
      const m = await msg(l.id);
      assert.deepEqual([m.status, m.segundaStatus, m.segundaErroCodigo, para(l).length], ['ENVIADA', 'FALHOU', codigo, 3]);
      assert.match(await historico(l.id), /A primeira mensagem foi enviada, mas a segunda não foi confirmada/);
    }
  });

  it('entre as duas: descartado, pedido para parar ou volta ao modo de teste cancelam o link', async () => {
    await producao();
    const casos: [string, (l: { id: string; telefone: string | null }) => Promise<unknown>][] = [
      ['descartado', (l) => db.lead.update({ where: { id: l.id }, data: { status: 'DESCARTADO' } })],
      ['parar', (l) => db.mensagemWhatsapp.create({ data: { corretorId, leadId: l.id, direcao: 'ENTRADA', telefone: l.telefone!, conteudo: 'PARAR', provedor: 'baileys', status: 'RECEBIDA', recebidaEm: new Date() } })],
      ['modo de teste', () => modoTeste()],
    ];
    for (const [caso, mudar] of casos) {
      const l = await captar();
      await processarFila(FILA_WHATSAPP);
      await mudar(l);
      await processarFila(FILA_SEGUNDA);
      assert.deepEqual([(await msg(l.id)).status, (await msg(l.id)).segundaStatus, para(l).length], ['ENVIADA', 'CANCELADA', 2], caso);
      assert.equal((await detalheLead(l.id))!.conversa.filter((c) => c.direcao === 'SAIDA').length, 1, 'a conversa só mostra o que foi');
    }
    await db.mensagemWhatsapp.deleteMany({ where: { direcao: 'ENTRADA' } });
  });

  it('conta limitada pelo WhatsApp: suspende o automático e a corretora assume; número sem WhatsApp: avisa', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    w.semWhatsapp.add('+5571977770001');
    const semConta = await captar({ emp: 'Sem Imagem', telefone: '+5571977770001' });
    const variantes = [semConta.telefone!, semConta.telefone!.replace(/^(\+55\d\d)9/, '$1')];
    variantes.forEach((v) => w.semWhatsapp.add(v));
    await processarFila(FILA_WHATSAPP);
    assert.deepEqual([(await msg(semConta.id)).erroCodigo, w.enviadas.length], ['SEM_WHATSAPP', 0]);
    w.resposta = 463;
    const l = await captar({ emp: 'Sem Imagem' });
    await processarFila(FILA_WHATSAPP);
    const m = await msg(l.id);
    assert.deepEqual([m.status, m.provedor], ['PENDENTE', 'assistido']);
    const s = await situacaoWhatsapp(corretorId);
    assert.equal(s.provedor, 'baileys');
    const antes = w.enviadas.length;
    w.resposta = 'ok';
    const outro = await captar({ emp: 'Sem Imagem' });
    await processarFila(FILA_WHATSAPP);
    assert.equal(w.enviadas.length, antes, 'com a conta suspensa nenhum outro cliente é tentado');
    assert.equal((await msg(outro.id)).provedor, 'assistido');
    await db.integracaoCorretor.updateMany({ where: { corretorId, tipo: 'WHATSAPP' }, data: { config: { provedor: 'baileys' } } });
  });

  it('o mesmo cliente em outra oportunidade do mesmo empreendimento não recebe de novo', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    const a = await captar({ emp: 'Sem Imagem', telefone: '71955550001' });
    const b = await captar({ emp: 'Sem Imagem', telefone: '71955550001' });
    await Promise.all([processarFila(FILA_WHATSAPP), processarFila(FILA_WHATSAPP)]);
    await liberarFila();
    await processarFila(FILA_WHATSAPP);
    assert.equal(w.enviadas.length, 1);
    assert.deepEqual([(await msg(a.id)).status, (await msg(b.id)).status].sort(), ['CANCELADA', 'ENVIADA']);
  });

  it('respostas: registra só que o cliente respondeu, sem o texto; conversas pessoais não deixam rastro', async () => {
    AMBIENTE.whatsappEnvioReal = true;
    await ligarProducao(corretorId);
    const l = await captar({ emp: 'Sem Imagem' });
    await processarFila(FILA_WHATSAPP);
    const receber = (de: string, texto: string) => w.atual.o.ouvinte.aoReceber({ mensagemId: crypto.randomUUID(), de, em: new Date(), texto });
    receber('+5571911112222', 'mensagem de um amigo');
    receber(l.telefone!, 'quero saber o valor, meu cpf é 000');
    await esperar('resposta', async () => (await db.lead.findUniqueOrThrow({ where: { id: l.id } })).etapa === 'CONTATADO');
    receber(l.telefone!, 'e a planta?');
    receber(l.telefone!, 'PARAR');
    await esperar('parar', async () => /pediu para não receber/.test(await historico(l.id)));
    const entradas = await db.mensagemWhatsapp.findMany({ where: { corretorId, direcao: 'ENTRADA' } });
    assert.deepEqual(entradas.map((e) => e.conteudo).sort(), ['O cliente respondeu no WhatsApp. A conversa continua no celular da corretora.', 'PARAR']);
    const banco = JSON.stringify([entradas, await db.interacaoLead.findMany(), await db.notificacao.findMany(), await db.atividade.findMany()]);
    for (const texto of ['amigo', '5571911112222', 'cpf', 'planta']) assert.ok(!banco.includes(texto), texto);
    assert.equal(w.enviadas.length, 1, 'o sistema não responde');
  });
});
