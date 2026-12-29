/**
 * Imagens da pasta "empreendimentos" do Cloudinary: associação pelo nome, ordem, repetição, dúvidas e correção manual.
 * A API do Cloudinary é simulada: nada sai para a rede.
 */
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { criarApp } from '../servidor/app';
import { criarAdmin, criarCorretor } from '../servicos/corretores';
import { salvarIntegracao } from '../servicos/integracoes';
import { detalheLead, prepararEEnviar } from '../servicos/leads';
import { lerNomeArquivo, sincronizarImagens, type ItemSincronizacao } from '../servicos/imagens-cloudinary';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:cloudinary');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

type Arquivo = { public_id: string; format?: string; versao?: number; display_name?: string; pasta?: 'nova' | 'antiga' };

describe('imagens do Cloudinary', { timeout: 120_000 }, () => {
  const db = getPrisma();
  const fetchReal = globalThis.fetch;
  let arquivos: Arquivo[] = [];
  let falha: number | null = null;
  let mensagemFalha = 'falha simulada';
  let outrasPastas: Arquivo[] = [];
  let pastaNovaIndisponivel = false;
  const chamadas: string[] = [];
  let servidor: Server;
  let api = '';
  const tok = { admin: '', lia: '' };
  const emp: Record<string, string> = {};
  let corretorId = '';

  const url = (a: Arquivo) => `https://res.cloudinary.com/exemplo/image/upload/v${a.versao ?? 1}/${a.public_id}.${a.format ?? 'jpg'}`;
  const pasta = (...nomes: string[]): Arquivo[] => nomes.map((n) => ({ public_id: `empreendimentos/${n}` }));
  const pedir = async (metodo: string, caminho: string, token: string, corpo?: unknown) => {
    const r = await fetchReal(api + caminho, { method: metodo, headers: { Authorization: `Bearer ${token}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });
    return { status: r.status, corpo: (await r.json().catch(() => null)) as any };
  };
  const de = async (slug: string) => (await db.empreendimentoImagem.findMany({ where: { empreendimentoId: emp[slug] }, orderBy: { ordem: 'asc' } })).map((i) => [i.cloudinaryPublicId!.replace('empreendimentos/', ''), i.ordem, i.principal, i.enviarWhatsapp]);
  const item = (itens: ItemSincronizacao[], arquivo: string) => itens.find((i) => i.arquivo === arquivo)!;

  before(async () => {
    Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: 'exemplo', CLOUDINARY_API_KEY: 'chave-ficticia', CLOUDINARY_API_SECRET: 'segredo-ficticio' });
    globalThis.fetch = (async (alvo: string | URL, o?: RequestInit) => {
      const u = new URL(String(alvo));
      assert.equal(u.hostname, 'api.cloudinary.com', 'nenhuma outra chamada externa');
      assert.equal(o?.method ?? 'GET', 'GET', 'a sincronização só lê: nada é apagado nem enviado ao Cloudinary');
      assert.match(new Headers(o?.headers).get('authorization') ?? '', /^Basic /);
      chamadas.push(u.pathname);
      if (u.searchParams.has('public_ids[]')) {
        const ids = u.searchParams.getAll('public_ids[]');
        assert.ok(ids.length <= 100);
        return Response.json({ resources: [...arquivos, ...outrasPastas].filter((a) => ids.includes(a.public_id)).map((a) => ({ public_id: a.public_id, secure_url: url(a) })) });
      }
      if (falha) return Response.json({ error: { message: mensagemFalha } }, { status: falha });
      const nova = u.pathname.endsWith('/by_asset_folder');
      if (nova && pastaNovaIndisponivel) return Response.json({ error: { message: 'indisponível' } }, { status: 400 });
      const lista = arquivos.filter((a) => (nova ? a.pasta === 'nova' : a.public_id.startsWith(u.searchParams.get('prefix')!)));
      const inicio = Number(u.searchParams.get('next_cursor') ?? 0);
      const pagina = lista.slice(inicio, inicio + 3); // páginas pequenas, para exercitar a continuação
      return Response.json({ resources: pagina.map((a) => ({ public_id: a.public_id, display_name: a.display_name, secure_url: url(a), resource_type: 'image', format: a.format ?? 'jpg', width: 1200, height: 800, bytes: 90_000 })), next_cursor: inicio + 3 < lista.length ? String(inicio + 3) : undefined });
    }) as typeof fetch;
    const admin = await criarAdmin({ nome: 'Admin Teste', email: 'admin.cloudinary@teste.local' }, null);
    const lia = await criarCorretor({ nome: 'Lia Fictícia', email: 'lia.cloudinary@teste.local' }, null);
    for (const [nome, slug] of [['Rive', 'rive'], ['Salvador 220', 'salvador-220'], ['Edifício Mirante', 'edificio-mirante'], ['Residencial Mirante', 'residencial-mirante'], ['Jardins do Atlântico', 'jardins-do-atlantico']])
      emp[slug] = (await db.empreendimento.create({ data: { nome, nomeNormalizado: normalizarNome(nome), slug, statusRevisao: 'APROVADO' } })).id;
    servidor = criarApp().listen(0, '127.0.0.1');
    await new Promise((ok) => servidor.once('listening', ok));
    api = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
    const entrar = async (email: string, senha: string, papel: string) => ((await (await fetchReal(`${api}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha, papel }) })).json()) as { token: string }).token;
    tok.admin = await entrar('admin.cloudinary@teste.local', admin.senhaInicial, 'ADMIN');
    corretorId = lia.corretor.id;
    tok.lia = await entrar('lia.cloudinary@teste.local', lia.senhaInicial, 'CORRETOR');
  });
  beforeEach(async () => {
    await db.empreendimentoImagem.deleteMany();
    arquivos = [];
    falha = null;
    mensagemFalha = 'falha simulada';
    outrasPastas = [];
    pastaNovaIndisponivel = false;
    chamadas.length = 0;
  });
  after(async () => {
    globalThis.fetch = fetchReal;
    servidor.closeAllConnections();
    servidor.close();
    await disconnectPrisma();
  });

  it('lê o nome do arquivo no padrão empreendimento-01', () => {
    assert.deepEqual(['rive-01.jpg', 'salvador-220-02', 'rive_01_abc123', 'rive-1', 'salvador-220', 'rive'].map(lerNomeArquivo), [{ base: 'rive', numero: 1 }, { base: 'salvador-220', numero: 2 }, { base: 'rive', numero: 1 }, null, null, null]);
    assert.deepEqual(['rive01.png', 'salvador22001', 'salvador22002_k3j2h1', 'Rivê 02.JPG', 'trairi517', 'salvador220'].map(lerNomeArquivo), [{ base: 'rive', numero: 1 }, { base: 'salvador220', numero: 1 }, { base: 'salvador220', numero: 2 }, { base: 'Rivê', numero: 2 }, null, null], 'número colado ao nome');
  });

  it('associa pelo nome, guarda public_id, URL https e ordem, e não duplica ao repetir', async () => {
    arquivos = pasta('salvador-220-02', 'rive-02', 'rive-01', 'salvador-220-01', 'jardins-do-atlantico-01');
    const antes = await pedir('GET', '/api/imagens-cloudinary', tok.admin);
    assert.deepEqual([antes.status, antes.corpo.aplicada, antes.corpo.resumo.NOVA, await db.empreendimentoImagem.count()], [200, false, 5, 0], 'consultar não grava');
    const r = await pedir('POST', '/api/imagens-cloudinary/sincronizar', tok.admin);
    assert.deepEqual([r.status, r.corpo.resumo.NOVA], [200, 5]);
    assert.deepEqual(await de('rive'), [['rive-01', 0, true, true], ['rive-02', 1, false, true]]);
    assert.deepEqual(await de('salvador-220'), [['salvador-220-01', 0, true, true], ['salvador-220-02', 1, false, true]]);
    assert.deepEqual(await de('jardins-do-atlantico'), [['jardins-do-atlantico-01', 0, true, true]]);
    const g = await db.empreendimentoImagem.findUniqueOrThrow({ where: { cloudinaryPublicId: 'empreendimentos/rive-01' } });
    assert.deepEqual([g.url, g.largura, g.altura, g.formato], ['https://res.cloudinary.com/exemplo/image/upload/v1/empreendimentos/rive-01.jpg', 1200, 800, 'jpg']);
    // De novo, inclusive ao mesmo tempo, e com um arquivo substituído.
    arquivos.find((a) => a.public_id.endsWith('rive-01'))!.versao = 2;
    const [x, y] = await Promise.all([sincronizarImagens({ aplicar: true }), sincronizarImagens({ aplicar: true })]);
    assert.deepEqual([x.resumo.ASSOCIADA, y.resumo.NOVA, await db.empreendimentoImagem.count()], [5, 0, 5]);
    const n = await db.empreendimentoImagem.findUniqueOrThrow({ where: { id: g.id } });
    assert.ok(n.url.includes('/v2/'), 'o endereço novo é guardado');
  });

  it('sincronizações simultâneas na primeira vez não duplicam', async () => {
    arquivos = pasta('rive-01', 'rive-02');
    await Promise.all([1, 2, 3].map(() => sincronizarImagens({ aplicar: true })));
    assert.deepEqual(await de('rive'), [['rive-01', 0, true, true], ['rive-02', 1, false, true]]);
  });

  it('a 01 que chega depois vira a principal', async () => {
    arquivos = pasta('rive-02');
    await sincronizarImagens({ aplicar: true });
    arquivos = pasta('rive-02', 'rive-01');
    await sincronizarImagens({ aplicar: true });
    assert.deepEqual(await de('rive'), [['rive-01', 0, true, true], ['rive-02', 1, false, true]]);
  });

  it('dúvida, repetição, nome desconhecido e arquivo fora do padrão nunca são associados sozinhos', async () => {
    arquivos = [...pasta('mirante-01', 'nao-existe-01', 'rive-03', 'capa', 'jardins-01'), { public_id: 'empreendimentos/rive-01' }, { public_id: 'empreendimentos/rive-01_abc123' }, { public_id: 'empreendimentos/rive-02', format: 'gif' }, { public_id: 'empreendimentos/antigas/rive-02' }];
    const { itens, resumo } = await sincronizarImagens({ aplicar: true });
    assert.equal(await db.empreendimentoImagem.count(), 0);
    assert.equal(resumo.NOVA, 0);
    assert.deepEqual([item(itens, 'mirante-01').situacao, item(itens, 'mirante-01').candidatos.map((c) => c.nome).sort()], ['PENDENTE', ['Edifício Mirante', 'Residencial Mirante']]);
    assert.match(item(itens, 'nao-existe-01').motivo!, /Nenhum empreendimento/);
    assert.deepEqual([item(itens, 'jardins-01').situacao, item(itens, 'jardins-01').candidatos.map((c) => c.nome)], ['PENDENTE', ['Jardins do Atlântico']]);
    assert.match(item(itens, 'rive-01').motivo!, /mais de um arquivo/);
    for (const f of ['rive-03', 'capa', 'rive-02']) assert.equal(item(itens, f).situacao, 'FORA_DO_PADRAO', f);
    assert.equal(itens.length, 8, 'subpasta não entra');
    // O nome completo desfaz a dúvida.
    arquivos = pasta('edificio-mirante-01');
    await sincronizarImagens({ aplicar: true });
    assert.deepEqual([(await de('edificio-mirante')).length, (await de('residencial-mirante')).length], [1, 0]);
  });

  it('WebP e nome sem número: vale como principal só quando o empreendimento não tem uma 01', async () => {
    arquivos = [{ public_id: 'empreendimentos/Rive', format: 'webp' }, ...pasta('salvador220', 'salvador22001', 'mirante', 'capa')];
    const { itens } = await sincronizarImagens({ aplicar: true });
    assert.deepEqual([item(itens, 'Rive').situacao, item(itens, 'Rive').numero], ['NOVA', 1]);
    assert.deepEqual(await de('rive'), [['Rive', 0, true, true]]);
    assert.deepEqual(await de('salvador-220'), [['salvador22001', 0, true, true]], 'a numerada tem preferência');
    for (const f of ['salvador220', 'mirante', 'capa']) assert.equal(item(itens, f).situacao, 'FORA_DO_PADRAO', f);
    // Com a principal já gravada, a sem número continua de fora; a 01 e a 02 que chegam depois assumem os lugares.
    assert.equal(item((await sincronizarImagens({ aplicar: true })).itens, 'salvador220').situacao, 'FORA_DO_PADRAO');
    arquivos.push(...pasta('rive-01', 'rive-02'));
    await sincronizarImagens({ aplicar: true });
    assert.deepEqual((await de('rive')).map((x) => [x[0], x[2]]), [['rive-01', true], ['rive-02', false], ['Rive', false]]);
  });

  it('correção manual: muda o empreendimento e as próximas sincronizações respeitam', async () => {
    arquivos = pasta('rive-01', 'rive-02', 'mirante-01');
    await sincronizarImagens({ aplicar: true });
    const associar = (publicId: string, slug: string, t = tok.admin) => pedir('PUT', '/api/imagens-cloudinary/associar', t, { publicId, empreendimentoId: emp[slug] });
    assert.equal((await associar('empreendimentos/mirante-01', 'residencial-mirante')).status, 200);
    const r = await associar('empreendimentos/rive-01', 'salvador-220');
    assert.equal(item(r.corpo.itens, 'rive-01').empreendimento!.nome, 'Salvador 220');
    await sincronizarImagens({ aplicar: true });
    assert.deepEqual(await de('salvador-220'), [['rive-01', 0, true, true]]);
    assert.deepEqual((await de('rive')).map((x) => [x[0], x[2]]), [['rive-02', true]], 'a que ficou assume como principal');
    assert.deepEqual((await de('residencial-mirante')).length, 1);
    assert.equal(await db.empreendimentoImagem.count(), 3);
    assert.equal((await associar('empreendimentos/inexistente-01', 'rive')).status, 404, 'só imagens que estão na pasta');
    assert.ok(await db.logAuditoria.count({ where: { acao: 'imagem_associada' } }));
  });

  it('imagem desmarcada continua desmarcada; a que sumiu da pasta deixa de ser enviada', async () => {
    arquivos = pasta('rive-01', 'rive-02');
    await sincronizarImagens({ aplicar: true });
    await db.empreendimentoImagem.updateMany({ where: { cloudinaryPublicId: 'empreendimentos/rive-02' }, data: { enviarWhatsapp: false } });
    arquivos = pasta('rive-02');
    pastaNovaIndisponivel = true;
    await sincronizarImagens({ aplicar: true });
    assert.deepEqual((await de('rive')).map((x) => x[3]), [true, false], 'com a leitura incompleta nada é dado como ausente');
    pastaNovaIndisponivel = false;
    const { itens } = await sincronizarImagens({ aplicar: true });
    assert.equal(itens.find((i) => i.publicId === 'empreendimentos/rive-01')!.situacao, 'AUSENTE');
    assert.deepEqual((await de('rive')).map((x) => x[3]), [false, false]);
  });

  it('contas novas do Cloudinary, em que a pasta não faz parte do public_id', async () => {
    arquivos = [{ public_id: 'k3j2h1', display_name: 'rive-01', pasta: 'nova' }, { public_id: 'z9y8x7', display_name: 'rive-02', pasta: 'nova' }];
    await sincronizarImagens({ aplicar: true });
    assert.deepEqual((await de('rive')).map((x) => [x[0], x[2]]), [['k3j2h1', true], ['z9y8x7', false]]);
    assert.equal((await sincronizarImagens({ aplicar: true })).resumo.ASSOCIADA, 2);
  });

  it('conta atual do Cloudinary, com o número colado ao nome: associa tudo e desmarca só o que foi apagado', async () => {
    const nova = (public_id: string, display_name = public_id): Arquivo => ({ public_id, display_name, pasta: 'nova' });
    arquivos = [nova('rive01'), nova('rive02'), nova('salvador22001'), nova('salvador22002_k3j2h1', 'salvador22002'), nova('jardinsdoatlantico01'), nova('edificiomirante01'), nova('naoexiste01'), nova('mirante01')];
    const r = await sincronizarImagens({ aplicar: true });
    assert.deepEqual([r.itens.length, r.resumo.NOVA, r.resumo.PENDENTE], [8, 6, 2]);
    assert.deepEqual(await de('rive'), [['rive01', 0, true, true], ['rive02', 1, false, true]]);
    assert.deepEqual(await de('salvador-220'), [['salvador22001', 0, true, true], ['salvador22002_k3j2h1', 1, false, true]]);
    assert.deepEqual([(await de('jardins-do-atlantico')).length, (await de('edificio-mirante')).length, (await de('residencial-mirante')).length], [1, 1, 0]);
    assert.equal((await db.empreendimentoImagem.findUniqueOrThrow({ where: { cloudinaryPublicId: 'rive01' } })).url, url(arquivos[0]), 'o endereço é o que o Cloudinary informou');
    // rive02 apagada; salvador22001 foi para outra pasta e o endereço dela continua abrindo.
    outrasPastas = [arquivos[2]];
    arquivos = arquivos.filter((a) => !['rive02', 'salvador22001'].includes(a.public_id));
    const depois = await sincronizarImagens({ aplicar: true });
    assert.deepEqual(depois.itens.filter((i) => i.situacao === 'AUSENTE').map((i) => i.arquivo), ['rive02']);
    assert.deepEqual([(await de('rive')).map((x) => x[3]), (await de('salvador-220')).map((x) => x[3])], [[true, false], [true, true]]);
  });

  it('ficha do lead: a mensagem pronta ganha as duas imagens quando elas chegam, e as perde quando saem', async () => {
    await db.automacaoCorretor.updateMany({ where: { corretorId, chave: 'geracao_mensagens' }, data: { habilitada: true } });
    await db.empreendimento.update({ where: { id: emp.rive }, data: { cidade: 'Salvador', linkSite: 'https://exemplo.test/#empreendimento/rive', infosComerciais: { create: [{ categoria: 'LAZER', chave: 'rooftop', valorTexto: 'Rooftop', statusRevisao: 'APROVADO' }] } } });
    const novo = async (n: number, slug: string | null) => {
      const l = await db.lead.create({ data: { corretorId, mdvop: `MDVOP-90000${n}`, nome: `Cliente Fictício ${n}`, telefone: `+557190000020${n}`, empreendimentoId: slug && emp[slug], status: 'ACEITO' } });
      await prepararEEnviar(corretorId, l.id, { soPreparar: true });
      return l.id;
    };
    const mensagem = async (id: string) => (await detalheLead(id))!.mensagem!;
    // Pela Meta as duas mensagens vão em uma só; pelo WhatsApp da corretora, separadas.
    const completo = (m: Awaited<ReturnType<typeof mensagem>>) => [m.texto, m.segunda?.texto].filter(Boolean).join('\n\n');
    const [pronto, naFila, enviado, outro, semEmp] = [await novo(1, 'rive'), await novo(2, 'rive'), await novo(3, 'rive'), await novo(4, 'salvador-220'), await novo(5, null)];
    const m0 = await mensagem(pronto);
    assert.deepEqual(m0.imagens, []);
    assert.match(m0.avisoImagens!, /ainda não tem imagens/);
    assert.match((await mensagem(semEmp)).avisoImagens!, /não foi identificado/);
    await db.tarefaFila.create({ data: { corretorId, fila: 'whatsapp', tipo: 'primeiro_contato', payload: {}, chaveIdempotencia: `${corretorId}:primeiro-contato:${naFila}` } });
    await db.mensagemWhatsapp.updateMany({ where: { leadId: enviado }, data: { status: 'ENVIADA', enviadaEm: new Date(), provedor: 'assistido' } });
    const antes = { naFila: completo(await mensagem(naFila)), enviado: completo(await mensagem(enviado)), outro: completo(await mensagem(outro)) };

    arquivos = pasta('rive-02', 'rive-01');
    await sincronizarImagens({ aplicar: false });
    assert.deepEqual((await mensagem(pronto)).imagens, [], 'só conferir a pasta não muda nada');
    await sincronizarImagens({ aplicar: true });
    assert.equal((await mensagem(pronto)).imagens.length, 1, 'o modelo da Meta leva só a principal');
    await salvarIntegracao(corretorId, 'WHATSAPP', { config: { provedor: 'baileys' } });
    const m1 = await mensagem(pronto);
    assert.deepEqual(m1.imagens.map((u) => u.split('/').pop()), ['rive-01.jpg', 'rive-02.jpg'], 'a principal primeiro');
    assert.equal(m1.avisoImagens, null);
    assert.deepEqual([m0.segunda, m1.segunda!.texto], [null, 'Confira mais detalhes do empreendimento 👇\n\nhttps://exemplo.test/#empreendimento/rive']);
    assert.equal(completo(m1), m0.texto, 'o texto é o mesmo com ou sem imagens');
    assert.equal(m1.status, 'PREPARADA', 'continua sem ser enviada');
    assert.deepEqual({ naFila: completo(await mensagem(naFila)), enviado: completo(await mensagem(enviado)), outro: completo(await mensagem(outro)) }, antes, 'na fila, enviada e de outro empreendimento ficam como estavam');
    assert.deepEqual((await detalheLead(enviado))!.conversa[0].imagens, [], 'enviada à mão: não dá para saber se a imagem foi');
    const registros = () => db.interacaoLead.count({ where: { leadId: pronto, descricao: { contains: 'Mensagem pronta atualizada' } } });
    await sincronizarImagens({ aplicar: true });
    assert.equal(await registros(), 1, 'sincronizar de novo não refaz o que não mudou');

    const [principal] = await db.empreendimentoImagem.findMany({ where: { empreendimentoId: emp.rive, principal: true } });
    await pedir('PATCH', `/api/empreendimentos/${emp.rive}/imagens/${principal.id}`, tok.admin, { enviarWhatsapp: false });
    assert.deepEqual((await mensagem(pronto)).imagens.map((u) => u.split('/').pop()), ['rive-02.jpg']);
    arquivos = [];
    await sincronizarImagens({ aplicar: true });
    const m2 = await mensagem(pronto);
    assert.deepEqual([m2.imagens, completo(m2)], [[], m0.texto], 'sem imagens, o texto deixa de falar delas');
    assert.equal(await db.tarefaFila.count({ where: { corretorId, tipo: 'primeiro_contato' } }), 1, 'nenhum envio foi criado');
  });

  it('só o administrador usa; falhas e falta de configuração são explicadas sem expor as chaves', async () => {
    assert.equal((await pedir('GET', '/api/imagens-cloudinary', tok.lia)).status, 403);
    assert.equal((await pedir('POST', '/api/imagens-cloudinary/sincronizar', tok.lia)).status, 403);
    falha = 401;
    const r = await pedir('POST', '/api/imagens-cloudinary/sincronizar', tok.admin);
    assert.equal(r.status, 424);
    assert.match(r.corpo.erro, /recusou as credenciais/);
    assert.ok(!JSON.stringify(r.corpo).includes('segredo-ficticio'));
    mensagemFalha = 'cloud_name mismatch';
    assert.match((await pedir('GET', '/api/imagens-cloudinary', tok.admin)).corpo.erro, /CLOUDINARY_CLOUD_NAME não é o desta conta/);
    const chave = process.env.CLOUDINARY_API_SECRET;
    process.env.CLOUDINARY_API_SECRET = '';
    assert.equal((await pedir('GET', '/api/imagens-cloudinary', tok.admin)).corpo.codigo, 'CLOUDINARY_NAO_CONFIGURADO');
    process.env.CLOUDINARY_API_SECRET = chave;
  });
});
