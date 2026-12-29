/**
 * Aceite automático por modo e plantões, mensagens automáticas da corretora, materiais comerciais
 * (link do site, imagens no Cloudinary) e importação dos links — contra um PostgreSQL local descartável.
 * Nada aqui fala com o Portal GO, a Meta ou o Cloudinary reais: as chamadas externas são substituídas.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { gerenciador } from '../automacao/manager';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { AMBIENTE } from '../servidor/ambiente';
import { criarApp } from '../servidor/app';
import { assinar, lerUrlCloudinary } from '../servicos/cloudinary';
import { criarAdmin, criarCorretor } from '../servicos/corretores';
import { importarLinks, slugDoLink } from '../servicos/materiais';
import { CORPO_PADRAO, gerarMensagem, NOME_RESERVA, SEGUNDA_PADRAO, textoCompleto } from '../servicos/mensagens';
import { saudacao } from '../servicos/tempo';
import { FUSO_PLANTOES } from '../servicos/plantoes';
import { diaLocal, somarDias } from '../servicos/tempo';
import { parametrosDaMensagem } from '../servicos/whatsapp';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:aceite');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1', 'aceite.test.ts só pode rodar no banco local');

let servidor: Server;
let base = '';
const tok = { admin: '', ana: '', bia: '' };
const id = { ana: '', bia: '', emp: '', outro: '' };
const db = getPrisma();

async function pedir(metodo: string, caminho: string, token?: string, corpo?: unknown) {
  const r = await fetch(base + caminho, {
    method: metodo,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const t = await r.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let dados: any = t;
  try {
    dados = t ? JSON.parse(t) : null;
  } catch {
    /* texto */
  }
  return { status: r.status, corpo: dados };
}
const entrar = async (email: string, senha: string, papel: 'CORRETOR' | 'ADMIN' = 'CORRETOR') => (await pedir('POST', '/api/auth/login', undefined, { email, senha, papel })).corpo.token as string;
const hoje = () => diaLocal(new Date(), FUSO_PLANTOES);
const hhmm = (d: Date) => d.toLocaleTimeString('pt-BR', { timeZone: FUSO_PLANTOES, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const novoEmp = (nome: string, extra: Record<string, unknown> = {}) =>
  db.empreendimento.create({ data: { nome, nomeNormalizado: normalizarNome(nome), cidade: 'Salvador', statusRevisao: 'APROVADO', infosComerciais: { create: [{ categoria: 'LAZER', chave: 'rooftop', valorTexto: 'Rooftop', statusRevisao: 'APROVADO' }] }, ...extra } as never });

before(async () => {
  const admin = await criarAdmin({ nome: 'Admin Teste', email: 'admin.aceite@teste.local' }, null);
  const a = await criarCorretor({ nome: 'Ana Fictícia', email: 'ana.aceite@teste.local' }, null);
  const b = await criarCorretor({ nome: 'Bia Fictícia', email: 'bia.aceite@teste.local' }, null);
  Object.assign(id, { ana: a.corretor.id, bia: b.corretor.id });
  id.emp = (await novoEmp('Rivê', { slug: 'rive' })).id;
  id.outro = (await novoEmp('Mood Club', { slug: 'mood-club' })).id;
  servidor = criarApp().listen(0, '127.0.0.1');
  await new Promise((ok) => servidor.once('listening', ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  tok.admin = await entrar('admin.aceite@teste.local', admin.senhaInicial, 'ADMIN');
  tok.ana = await entrar('ana.aceite@teste.local', a.senhaInicial);
  tok.bia = await entrar('bia.aceite@teste.local', b.senhaInicial);
});

after(async () => {
  servidor.closeAllConnections();
  servidor.close();
  await disconnectPrisma();
});

describe('aceite automático e plantões', () => {
  it('a corretora escolhe o modo; ativar liga monitoramento, Online e aceite', async () => {
    (AMBIENTE as { portalAcoesReais: boolean }).portalAcoesReais = true;
    try {
      const r = await pedir('PUT', '/api/aceite/modo', tok.ana, { modo: 'ATIVADO_24H' });
      assert.equal(r.status, 200, JSON.stringify(r.corpo));
      assert.equal(r.corpo.modo, 'ATIVADO_24H');
      const ligadas = await db.automacaoCorretor.findMany({ where: { corretorId: id.ana, habilitada: true }, select: { chave: true } });
      assert.deepEqual(ligadas.map((x) => x.chave).sort(), ['aceite_automatico', 'manter_online', 'monitoramento_portal']);
      // Nada técnico para a corretora: só estado e mensagem simples.
      assert.ok(!('motivoPausa' in r.corpo) && !('instancia' in r.corpo));
      assert.equal(r.corpo.estado, 'PAUSADO_SUPORTE', 'operação ainda não iniciada pelo suporte');
    } finally {
      (AMBIENTE as { portalAcoesReais: boolean }).portalAcoesReais = false;
    }
  });

  it('sem liberação do servidor, a escolha fica salva e nada é ativado', async () => {
    const r = await pedir('PUT', '/api/aceite/modo', tok.bia, { modo: 'ATIVADO_24H' });
    assert.equal(r.status, 200);
    assert.match(r.corpo.mensagem, /ainda não foi liberado/);
    assert.equal(await db.automacaoCorretor.count({ where: { corretorId: id.bia, habilitada: true } }), 0);
  });

  it('desativado e fora dos plantões o robô fica pausado; dentro do plantão pode rodar', async () => {
    await db.configuracaoCorretor.update({ where: { corretorId: id.ana }, data: { operacaoAtiva: true } });
    await pedir('PUT', '/api/aceite/modo', tok.ana, { modo: 'DESATIVADO' });
    assert.match((await gerenciador.situacao(id.ana)).motivoPausa ?? '', /desativado pela corretora/);

    await pedir('PUT', '/api/aceite/modo', tok.ana, { modo: 'PLANTOES' });
    assert.match((await gerenciador.situacao(id.ana)).motivoPausa ?? '', /Nenhum plantão/);

    const agora = new Date();
    const ini = new Date(agora.getTime() - 30 * 60_000);
    const fim = new Date(agora.getTime() + 60 * 60_000);
    const criado = await pedir('POST', '/api/plantoes', tok.ana, { data: diaLocal(ini, FUSO_PLANTOES), horaInicio: hhmm(ini), horaFim: hhmm(fim) });
    assert.equal(criado.status, 200, JSON.stringify(criado.corpo));
    assert.equal((await gerenciador.situacao(id.ana)).motivoPausa, null, 'dentro do plantão o robô pode rodar');
    assert.ok(criado.corpo.plantaoAtual, 'mostra o plantão em andamento');

    // Plantão sobreposto é recusado.
    const sob = await pedir('POST', '/api/plantoes', tok.ana, { data: diaLocal(ini, FUSO_PLANTOES), horaInicio: hhmm(ini), horaFim: hhmm(fim) });
    assert.equal(sob.status, 409);
    await pedir('DELETE', `/api/plantoes/${criado.corpo.plantaoAtual.id}`, tok.ana);
    assert.match((await gerenciador.situacao(id.ana)).motivoPausa ?? '', /Nenhum plantão/);
  });

  it('plantão que atravessa a meia-noite termina no dia seguinte (horário de Brasília)', async () => {
    const amanha = somarDias(hoje(), 1);
    const r = await pedir('POST', '/api/plantoes', tok.ana, { data: amanha, horaInicio: '22:00', horaFim: '06:00', observacao: 'Plantão noturno' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    const p = r.corpo.proximosPlantoes.find((x: { data: string }) => x.data === amanha);
    assert.ok(p.atravessaMeiaNoite);
    assert.equal((new Date(p.fim).getTime() - new Date(p.inicio).getTime()) / 3600_000, 8);
    assert.equal(new Date(p.inicio).toISOString(), new Date(`${amanha}T22:00:00-03:00`).toISOString());
    assert.match((await gerenciador.situacao(id.ana)).motivoPausa ?? '', /Fora dos plantões. Próximo plantão/);
    // Editar e validar dados inválidos.
    assert.equal((await pedir('PATCH', `/api/plantoes/${p.id}`, tok.ana, { data: amanha, horaInicio: '20:00', horaFim: '23:30' })).status, 200);
    assert.equal((await pedir('POST', '/api/plantoes', tok.ana, { data: '2020-01-01', horaInicio: '08:00', horaFim: '12:00' })).status, 400, 'plantão no passado');
    assert.equal((await pedir('POST', '/api/plantoes', tok.ana, { data: amanha, horaInicio: '25:00', horaFim: '12:00' })).status, 400, 'hora inválida');
  });

  it('cada corretora só vê e altera os próprios plantões; o admin acessa pelo corretorId', async () => {
    const meus = (await pedir('GET', '/api/aceite', tok.ana)).corpo.proximosPlantoes;
    assert.ok(meus.length >= 1);
    assert.equal((await pedir('DELETE', `/api/plantoes/${meus[0].id}`, tok.bia)).status, 404);
    assert.equal((await pedir('GET', `/api/aceite?corretorId=${id.ana}`, tok.bia)).status, 403);
    assert.equal((await pedir('GET', '/api/aceite', tok.admin)).status, 400, 'admin precisa escolher a corretora');
    assert.equal((await pedir('GET', `/api/aceite?corretorId=${id.ana}`, tok.admin)).corpo.proximosPlantoes.length, meus.length);
  });
});

describe('mensagens automáticas da corretora', () => {
  const modelos = async (corretorId: string) => (await pedir('GET', `/api/modelos?corretorId=${corretorId}`, tok.admin)).corpo as { id: string; nome: string; escopo: string; corpo: string; segundaMensagem: string | null; statusMeta: string; versao: number; edicao: { corpo: string; segundaMensagem: string | null; statusMeta: string } | null; comImagens: boolean }[];

  it('nasce com o modelo do primeiro contato (com imagens e link), o com link, o de reserva e o genérico', async () => {
    const ms = await modelos(id.ana);
    const padrao = ms.find((m) => m.escopo === 'PADRAO')!;
    assert.equal(padrao.corpo, CORPO_PADRAO);
    assert.ok(padrao.comImagens);
    assert.equal(padrao.segundaMensagem, SEGUNDA_PADRAO, 'o link vai na segunda mensagem');
    assert.deepEqual(ms.map((m) => m.escopo).sort(), ['GENERICA', 'PADRAO', 'RESERVA', 'RESERVA']);
    assert.ok(ms.some((m) => m.nome === 'Boas-vindas com link (sem imagens)' && m.segundaMensagem === SEGUNDA_PADRAO && !m.comImagens));
  });

  it('só a administração vê e edita: a corretora recebe 403 em tudo', async () => {
    const [m] = await modelos(id.ana);
    const { status } = await pedir('GET', '/api/modelos', tok.ana);
    assert.equal(status, 403);
    for (const [metodo, caminho] of [['POST', ''], ['POST', '/previa'], ['PATCH', `/${m.id}`], ['DELETE', `/${m.id}`], ['POST', `/${m.id}/padrao`], ['POST', `/${m.id}/duplicar`], ['DELETE', `/${m.id}/edicao`], ['POST', `/${m.id}/sincronizar-meta`]])
      assert.equal((await pedir(metodo, `/api/modelos${caminho}`, tok.ana, { ...m, corpo: 'texto da corretora' })).status, 403, `${metodo} ${caminho}`);
    assert.ok(!(await modelos(id.ana)).some((x) => x.corpo === 'texto da corretora'));
  });

  it('criar, duplicar e excluir; nunca mexe no modelo de outra corretora', async () => {
    const novo = await pedir('POST', `/api/modelos?corretorId=${id.ana}`, tok.admin, { nome: 'Rivê especial', corpo: 'Olá, {primeiro_nome}! Conheça o {empreendimento}: {link_empreendimento} Até já!', escopo: 'EMPREENDIMENTO', empreendimentoId: id.emp, statusMeta: 'RASCUNHO', nomeTemplateMeta: null, ativo: true, comImagens: false });
    assert.equal(novo.status, 200, JSON.stringify(novo.corpo));
    const copia = await pedir('POST', `/api/modelos/${novo.corpo.id}/duplicar?corretorId=${id.ana}`, tok.admin);
    assert.equal(copia.corpo.nome, 'Rivê especial (cópia)');
    assert.equal(copia.corpo.ativo, false, 'a cópia nasce inativa');
    assert.equal((await pedir('POST', `/api/modelos/${novo.corpo.id}/duplicar?corretorId=${id.bia}`, tok.admin)).status, 404);
    assert.equal((await pedir('PATCH', `/api/modelos/${novo.corpo.id}?corretorId=${id.bia}`, tok.admin, { ...novo.corpo, nome: 'invasão' })).status, 404);
    assert.equal((await pedir('DELETE', `/api/modelos/${copia.corpo.id}?corretorId=${id.ana}`, tok.admin)).status, 200);
    assert.ok(!(await modelos(id.ana)).some((m) => m.id === copia.corpo.id));
    const padrao = (await modelos(id.ana)).find((m) => m.escopo === 'PADRAO')!;
    assert.equal((await pedir('DELETE', `/api/modelos/${padrao.id}?corretorId=${id.ana}`, tok.admin)).status, 400, 'o padrão não pode ser excluído');
    assert.equal((await pedir('POST', `/api/modelos?corretorId=${id.ana}`, tok.admin, { nome: 'x', corpo: '{primeiro_nome}, olá', escopo: 'GENERICA', empreendimentoId: null, statusMeta: 'PENDENTE', nomeTemplateMeta: null, ativo: true })).status, 400, 'Meta recusa começar com variável');
    assert.equal((await pedir('DELETE', `/api/modelos/${novo.corpo.id}?corretorId=${id.ana}`, tok.admin)).status, 200);
  });

  it('a segunda mensagem é editada à parte, pode ser retirada, e ausente no pedido fica como está', async () => {
    const url = async () => { const m = (await modelos(id.ana)).find((x) => x.nome === 'Boas-vindas com link (sem imagens)')!; return { m, caminho: `/api/modelos/${m.id}?corretorId=${id.ana}` }; };
    const { m, caminho } = await url();
    const { segundaMensagem: _, ...semSegunda } = m;
    const salvar = async (x: object) => (await pedir('PATCH', caminho, tok.admin, { ...m, ...x })).corpo;
    assert.deepEqual([(await salvar({ segundaMensagem: 'Veja aqui: {link_empreendimento}' })).segundaMensagem, (await url()).m.corpo], ['Veja aqui: {link_empreendimento}', m.corpo]);
    assert.equal((await pedir('PATCH', caminho, tok.admin, semSegunda)).corpo.segundaMensagem, 'Veja aqui: {link_empreendimento}', 'painel antigo não apaga');
    assert.equal((await salvar({ segundaMensagem: '  ' })).segundaMensagem, null);
    assert.equal((await pedir('PATCH', caminho, tok.admin, { ...m, segundaMensagem: 'Oi {preco}' })).status, 400, 'variável desconhecida');
    const meta = await pedir('PATCH', caminho, tok.admin, { ...m, statusMeta: 'PENDENTE', nomeTemplateMeta: 'com_link' });
    assert.equal(meta.status, 400, 'na Meta as duas são um modelo só, que não pode terminar com variável');
    assert.match(JSON.stringify(meta.corpo), /as duas mensagens vão juntas/);
    assert.equal((await salvar({})).segundaMensagem, SEGUNDA_PADRAO);
    const copia = (await pedir('POST', `/api/modelos/${m.id}/duplicar?corretorId=${id.ana}`, tok.admin)).corpo;
    assert.equal(copia.segundaMensagem, SEGUNDA_PADRAO);
    await pedir('DELETE', `/api/modelos/${copia.id}?corretorId=${id.ana}`, tok.admin);
  });

  it('cliente sem nome: a saudação continua natural', async () => {
    const g = (await gerarMensagem(db, { corretorId: id.bia, nomeCliente: null, empreendimentoId: null }))!;
    assert.match(g.texto, /^Olá! (Bom dia|Boa tarde|Boa noite), tudo bem\? 😊\n\nSou /);
    assert.deepEqual([g.modelo.escopo, g.segunda], ['GENERICA', null]);
  });

  it('editar um modelo aprovado não interrompe o envio: a versão aprovada continua em uso até a nova ser aprovada', async () => {
    const reserva = (await modelos(id.ana)).find((m) => m.nome === NOME_RESERVA)!;
    const base = { nome: reserva.nome, escopo: 'RESERVA', empreendimentoId: null, ativo: true, comImagens: false };
    // O texto padrão termina com {informacoes}: para a Meta é preciso um texto fixo no fim.
    assert.equal((await pedir('PATCH', `/api/modelos/${reserva.id}?corretorId=${id.ana}`, tok.admin, { ...base, corpo: reserva.corpo, statusMeta: 'APROVADO', nomeTemplateMeta: 'boas_vindas_reserva' })).status, 400);
    reserva.corpo += '\n\nAté já!';
    const aprovado = await pedir('PATCH', `/api/modelos/${reserva.id}?corretorId=${id.ana}`, tok.admin, { ...base, corpo: reserva.corpo, statusMeta: 'APROVADO', nomeTemplateMeta: 'boas_vindas_reserva' });
    assert.equal(aprovado.corpo.statusMeta, 'APROVADO');
    const novoTexto = reserva.corpo.replace('tudo bem?', 'tudo bem com você?');
    // Mesmo pedindo "APROVADO", texto recém-alterado entra como rascunho da nova versão.
    const editado = await pedir('PATCH', `/api/modelos/${reserva.id}?corretorId=${id.ana}`, tok.admin, { ...base, corpo: novoTexto, statusMeta: 'APROVADO', nomeTemplateMeta: 'boas_vindas_reserva_v2' });
    assert.equal(editado.corpo.corpo, reserva.corpo, 'texto em uso não muda');
    assert.equal(editado.corpo.statusMeta, 'APROVADO');
    assert.deepEqual([editado.corpo.edicao.corpo, editado.corpo.edicao.statusMeta], [novoTexto, 'RASCUNHO']);
    const g = await gerarMensagem(db, { corretorId: id.ana, nomeCliente: 'Caio Teste', empreendimentoId: id.emp });
    assert.ok(!g!.texto.includes('tudo bem com você?'), 'o envio usa a versão aprovada');
    // Pendente na Meta e depois aprovada: passa a valer como versão 2.
    await pedir('PATCH', `/api/modelos/${reserva.id}?corretorId=${id.ana}`, tok.admin, { ...base, corpo: novoTexto, statusMeta: 'PENDENTE', nomeTemplateMeta: 'boas_vindas_reserva_v2' });
    const v2 = await pedir('PATCH', `/api/modelos/${reserva.id}?corretorId=${id.ana}`, tok.admin, { ...base, corpo: novoTexto, statusMeta: 'APROVADO', nomeTemplateMeta: 'boas_vindas_reserva_v2' });
    // Mudar só a segunda mensagem também é uma versão nova.
    const v3 = await pedir('PATCH', `/api/modelos/${reserva.id}?corretorId=${id.ana}`, tok.admin, { ...base, corpo: novoTexto, segundaMensagem: 'Qualquer dúvida, é só chamar.', statusMeta: 'PENDENTE', nomeTemplateMeta: 'boas_vindas_reserva_v2' });
    assert.deepEqual([v3.corpo.segundaMensagem, v3.corpo.edicao.segundaMensagem], [null, 'Qualquer dúvida, é só chamar.']);
    assert.equal((await pedir('DELETE', `/api/modelos/${reserva.id}/edicao?corretorId=${id.ana}`, tok.admin)).corpo.edicao, null);
    assert.deepEqual([v2.corpo.corpo, v2.corpo.versao, v2.corpo.edicao, v2.corpo.nomeTemplateMeta], [novoTexto, 2, null, 'boas_vindas_reserva_v2']);
  });

  it('sincronizar com a Meta sem WhatsApp conectado responde de forma clara', async () => {
    const reserva = (await modelos(id.ana)).find((m) => m.nome === NOME_RESERVA)!;
    const r = await pedir('POST', `/api/modelos/${reserva.id}/sincronizar-meta?corretorId=${id.ana}`, tok.admin);
    assert.equal(r.status, 409);
    assert.match(r.corpo.erro ?? r.corpo.mensagem ?? JSON.stringify(r.corpo), /WhatsApp oficial ainda não foi conectado/);
  });
});

describe('materiais comerciais dos empreendimentos', () => {
  it('sem link e sem imagens: usa o modelo de reserva, só com o que está confirmado, e registra a pendência', async () => {
    const g = (await gerarMensagem(db, { corretorId: id.bia, nomeCliente: 'Caio Teste', empreendimentoId: id.emp }))!;
    assert.equal(g.modelo.escopo, 'RESERVA');
    assert.deepEqual(g.midias, []);
    assert.deepEqual(g.pendencias.sort(), ['imagens para o WhatsApp', 'link do site']);
    assert.ok(!/https?:/.test(g.texto) && !/imagens/.test(g.texto));
  });

  it('com link e imagens selecionadas: mensagem completa, só com materiais do próprio empreendimento, na ordem escolhida', async () => {
    const r = await pedir('PATCH', `/api/empreendimentos/${id.emp}`, tok.admin, { linkSite: 'https://mdioneimoveis.com.br/#empreendimento/rive', descricaoWhatsapp: 'Apartamentos de 2 e 3 quartos\ncom vista mar.' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal((await db.empreendimento.findUniqueOrThrow({ where: { id: id.emp } })).statusRevisao, 'APROVADO', 'editar materiais não devolve o cadastro à revisão');
    const url = (n: string) => `https://res.cloudinary.com/demo/image/upload/v1/dione-crm/empreendimentos/rive/${n}.jpg`;
    for (const n of ['fachada', 'piscina', 'planta']) assert.equal((await pedir('POST', `/api/empreendimentos/${id.emp}/imagens/url`, tok.admin, { url: url(n) })).status, 200);
    assert.equal((await pedir('POST', `/api/empreendimentos/${id.outro}/imagens/url`, tok.admin, { url: url('fachada') })).status, 409, 'a mesma imagem não pode ir para outro empreendimento');
    await pedir('POST', `/api/empreendimentos/${id.outro}/imagens/url`, tok.admin, { url: 'https://res.cloudinary.com/demo/image/upload/mood/club.jpg' });
    let imgs = (await pedir('GET', `/api/empreendimentos/${id.emp}/imagens`, tok.admin)).corpo as { id: string; url: string; principal: boolean }[];
    assert.ok(imgs[0].principal);
    // Tira a "planta" do envio e coloca a "piscina" como principal.
    await pedir('PATCH', `/api/empreendimentos/${id.emp}/imagens/${imgs[2].id}`, tok.admin, { enviarWhatsapp: false });
    imgs = (await pedir('PATCH', `/api/empreendimentos/${id.emp}/imagens/${imgs[1].id}`, tok.admin, { principal: true })).corpo;
    assert.deepEqual(imgs.map((i) => i.principal), [false, true, false]);
    assert.equal((await pedir('PUT', `/api/empreendimentos/${id.emp}/imagens/ordem`, tok.admin, { ids: [imgs[0].id] })).status, 400, 'a ordem precisa ter todas as imagens');

    const g = (await gerarMensagem(db, { corretorId: id.bia, nomeCliente: 'Caio Teste', empreendimentoId: id.emp }))!;
    assert.equal(g.modelo.escopo, 'PADRAO');
    assert.deepEqual(g.midias.map((m) => m.url), [url('piscina'), url('fachada')]);
    assert.equal(g.segunda, 'Confira mais detalhes do empreendimento 👇\n\nhttps://mdioneimoveis.com.br/#empreendimento/rive', 'link preservado exatamente');
    assert.ok(!g.texto.includes('http'));
    assert.ok(g.texto.includes('Apartamentos de 2 e 3 quartos com vista mar.'), 'descrição para WhatsApp em uma linha');
    assert.ok(!g.texto.includes('club'));
    assert.deepEqual(g.pendencias, []);
    const { nome, fusoHorario } = await db.corretor.findUniqueOrThrow({ where: { id: id.bia } });
    assert.equal(
      g.texto,
      `Olá, Caio! ${saudacao(new Date(), fusoHorario)}, tudo bem? 😊\n\nSou ${nome}, do comercial da Construtora Moura Dubeux.\n\nRecebi seu cadastro de interesse no Rivê e estou entrando em contato para te passar mais informações sobre o empreendimento.\n\n🏢 Apartamentos de 2 e 3 quartos com vista mar.`,
    );
    // Parâmetros do template sem quebra de linha (exigência da Meta).
    const params = parametrosDaMensagem(textoCompleto(g.texto, g.segunda), textoCompleto(g.modelo.corpo, g.modelo.segundaMensagem));
    assert.equal(params.length, 6);
    assert.ok(params.every((p) => !/\n/.test(p)));

    const previa = await pedir('POST', `/api/modelos/previa?corretorId=${id.bia}`, tok.admin, { corpo: CORPO_PADRAO, segundaMensagem: SEGUNDA_PADRAO, empreendimentoId: id.emp, comImagens: true });
    assert.equal(previa.corpo.segunda, g.segunda);
    assert.ok(!previa.corpo.texto.includes('http'));
    const semLink = await pedir('POST', `/api/modelos/previa?corretorId=${id.bia}`, tok.admin, { corpo: CORPO_PADRAO, segundaMensagem: SEGUNDA_PADRAO, empreendimentoId: id.outro });
    assert.deepEqual([semLink.corpo.segunda, semLink.corpo.faltandoSegunda, semLink.corpo.faltando], [null, ['link_empreendimento'], []]);
    assert.deepEqual(previa.corpo.imagens, [url('piscina'), url('fachada')]);
    assert.equal(previa.corpo.link, 'https://mdioneimoveis.com.br/#empreendimento/rive');
  });

  it('remover a imagem principal promove a próxima', async () => {
    const imgs = (await pedir('GET', `/api/empreendimentos/${id.emp}/imagens`, tok.admin)).corpo as { id: string; principal: boolean }[];
    const principal = imgs.find((i) => i.principal)!;
    const depois = (await pedir('DELETE', `/api/empreendimentos/${id.emp}/imagens/${principal.id}`, tok.admin)).corpo as { principal: boolean }[];
    assert.equal(depois.length, 2);
    assert.equal(depois.filter((i) => i.principal).length, 1);
  });

  it('sem Cloudinary configurado o envio de arquivo avisa claramente', async () => {
    const form = new FormData();
    form.append('imagem', new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])], { type: 'image/jpeg' }), 'x.jpg');
    const r = await fetch(`${base}/api/empreendimentos/${id.emp}/imagens`, { method: 'POST', headers: { Authorization: `Bearer ${tok.admin}` }, body: form });
    assert.equal(r.status, 409);
  });

  it('assinatura e leitura de URL do Cloudinary', () => {
    // Exemplo da documentação da Cloudinary (assinatura de upload).
    assert.equal(assinar({ eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop', public_id: 'sample_image', timestamp: 1315060510 }, 'abcd'), 'bfd09f95f331f558cbd1320e67aa8d488770583e');
    assert.deepEqual(lerUrlCloudinary('https://res.cloudinary.com/demo/image/upload/c_fill,w_300/v1712/pasta/foto%201.png'), { cloudName: 'demo', publicId: 'pasta/foto 1', formato: 'png' });
    assert.equal(lerUrlCloudinary('http://res.cloudinary.com/demo/image/upload/a.jpg'), null);
    assert.equal(lerUrlCloudinary('https://exemplo.com/a.jpg'), null);
  });
});

describe('importação dos links do site', () => {
  const link = (s: string) => `https://mdioneimoveis.com.br/#empreendimento/${s}`;

  it('associa só correspondências exatas, sem sobrescrever, e é idempotente', async () => {
    await novoEmp('Beach Class Bahia', { slug: 'beach-class-bahia' });
    await novoEmp('Mirat Martins de Sá', { slug: 'mirat-martins-de-sa' });
    await novoEmp('Líbano', { slug: 'libano' });
    const urls = [link('beachclassbahia'), link('rive'), link('miratmartins'), link('edificio-libano'), link('cyano'), link('mood-club'), 'https://outro.site/x'];
    const simulado = await importarLinks(db, urls, { aplicar: false });
    assert.equal(await db.empreendimento.count({ where: { linkSite: link('beachclassbahia') } }), 0, 'simulação não grava');
    const r = await importarLinks(db, urls, { aplicar: true });
    assert.deepEqual(r.map((x) => x.situacao), simulado.map((x) => x.situacao));
    const sit = Object.fromEntries(r.map((x) => [x.slugSite, x.situacao]));
    assert.equal(sit.beachclassbahia, 'ASSOCIADO');
    assert.equal(sit.rive, 'JA_ASSOCIADO', 'link igual já cadastrado');
    assert.equal(sit.miratmartins, 'PENDENTE', 'parecido não é associado sem confirmação');
    assert.equal(sit['edificio-libano'], 'ASSOCIADO', '"Edifício" é termo genérico');
    assert.equal(sit.cyano, 'NAO_ENCONTRADO');
    assert.equal(sit['mood-club'], 'ASSOCIADO');
    assert.equal(r.at(-1)!.situacao, 'PENDENTE', 'link fora do formato');
    assert.equal((await db.empreendimento.findFirstOrThrow({ where: { slug: 'beach-class-bahia' } })).linkSite, link('beachclassbahia'));

    // De novo: nada muda.
    const de_novo = await importarLinks(db, urls, { aplicar: true });
    assert.equal(de_novo.filter((x) => x.situacao === 'ASSOCIADO').length, 0);

    // Link diferente para quem já tem link: preserva o existente.
    const outro = await importarLinks(db, [link('beach-class-bahia')], { aplicar: true });
    assert.equal(outro[0].situacao, 'PENDENTE');
    assert.equal((await db.empreendimento.findFirstOrThrow({ where: { slug: 'beach-class-bahia' } })).linkSite, link('beachclassbahia'));

    // Confirmação humana resolve a pendência.
    const conf = await importarLinks(db, [link('miratmartins')], { aplicar: true, confirmacoes: { miratmartins: 'mirat-martins-de-sa' } });
    assert.equal(conf[0].situacao, 'ASSOCIADO');
    assert.equal(slugDoLink(link('Rive')), 'rive');
  });
});
