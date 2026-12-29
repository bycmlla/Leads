/**
 * Testes da API contra um PostgreSQL local descartável (npm run test:api). Nunca usam o banco do .env,
 * o Portal GO, a Meta ou o Telegram.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { gerenciador } from '../automacao/manager';
import { AMBIENTE } from '../servidor/ambiente';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { criarApp } from '../servidor/app';
import { criarAdmin, criarCorretor } from '../servicos/corretores';
import { processarLeadCapturado } from '../servicos/leads';
import { valoresEmpreendimento } from '../servicos/mensagens';

// Trava: estes testes gravam dados. Só rodam no banco local criado por com-banco-local.ts.
assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:api');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1', 'api.test.ts só pode rodar no banco local');

let servidor: Server;
let base = '';
const tok = { admin: '', ana: '', bia: '' };
const id = { ana: '', bia: '', emp: '' };
const senha = { admin: '', ana: '', bia: '' };

type Resp = { status: number; corpo: any };
async function pedir(metodo: string, caminho: string, token?: string, corpo?: unknown): Promise<Resp> {
  const r = await fetch(base + caminho, {
    method: metodo,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const t = await r.text();
  let dados: unknown = t;
  try {
    dados = t ? JSON.parse(t) : null;
  } catch {
    /* texto puro */
  }
  return { status: r.status, corpo: dados };
}
const entrar = async (email: string, s: string, papel: 'CORRETOR' | 'ADMIN' = 'CORRETOR') => (await pedir('POST', '/api/auth/login', undefined, { email, senha: s, papel })).corpo.token as string;

before(async () => {
  senha.admin = (await criarAdmin({ nome: 'Admin Teste', email: 'admin@teste.local' }, null)).senhaInicial;
  const a = await criarCorretor({ nome: 'Ana Fictícia', email: 'ana@teste.local', telefone: '71988880001' }, null);
  const b = await criarCorretor({ nome: 'Bia Fictícia', email: 'bia@teste.local' }, null);
  id.ana = a.corretor.id;
  id.bia = b.corretor.id;
  senha.ana = a.senhaInicial;
  senha.bia = b.senhaInicial;
  const nome = 'Residencial Teste';
  const e = await getPrisma().empreendimento.create({
    data: {
      nome,
      nomeNormalizado: normalizarNome(nome),
      cidade: 'Salvador',
      bairro: 'Barra',
      statusRevisao: 'APROVADO',
      tipologias: { create: [{ chave: 't1', rotulo: '2 quartos', quartos: 2, areaPrivativaM2: 60, statusRevisao: 'APROVADO' }, { chave: 't2', rotulo: '9 quartos', quartos: 9, areaPrivativaM2: 999, statusRevisao: 'PENDENTE' }] },
      infosComerciais: { create: [{ categoria: 'LAZER', chave: 'piscina', valorTexto: 'Piscina', statusRevisao: 'APROVADO' }] },
    },
  });
  id.emp = e.id;
  servidor = criarApp().listen(0, '127.0.0.1');
  await new Promise((ok) => servidor.once('listening', ok));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  tok.admin = await entrar('admin@teste.local', senha.admin, 'ADMIN');
  tok.ana = await entrar('ANA@teste.local ', senha.ana);
  tok.bia = await entrar('bia@teste.local', senha.bia);
});

after(async () => {
  servidor.closeAllConnections();
  servidor.close();
  await disconnectPrisma();
});

describe('acesso', () => {
  it('saúde e prontidão', async () => {
    assert.equal((await pedir('GET', '/health')).status, 200);
    assert.equal((await pedir('GET', '/ready')).status, 200);
  });

  it('login: senha errada e e-mail inexistente dão a mesma resposta', async () => {
    const a = await pedir('POST', '/api/auth/login', undefined, { email: 'ana@teste.local', senha: 'errada' });
    const b = await pedir('POST', '/api/auth/login', undefined, { email: 'ninguem@teste.local', senha: 'errada' });
    assert.equal(a.status, 401);
    assert.deepEqual(a, b);
  });

  it('login separa os portais antes de emitir uma sessão', async () => {
    const adminNoCorretor = await pedir('POST', '/api/auth/login', undefined, { email: 'admin@teste.local', senha: senha.admin });
    const corretorNoAdmin = await pedir('POST', '/api/auth/login', undefined, { email: 'ana@teste.local', senha: senha.ana, papel: 'ADMIN' });
    assert.equal(adminNoCorretor.status, 401);
    assert.deepEqual(adminNoCorretor, corretorNoAdmin);
    assert.equal(adminNoCorretor.corpo.token, undefined);
    for (const [email, s, papel] of [['admin@teste.local', senha.admin, 'ADMIN'], ['ana@teste.local', senha.ana, 'CORRETOR']]) {
      const r = await pedir('POST', '/api/auth/login', undefined, { email, senha: s, papel });
      assert.equal(r.status, 200);
      assert.equal(r.corpo.usuario.papel, papel);
      assert.equal(typeof r.corpo.token, 'string');
    }
  });

  it('login bloqueia após tentativas repetidas', async () => {
    let ultimo = 0;
    for (let i = 0; i < 9; i++) ultimo = (await pedir('POST', '/api/auth/login', undefined, { email: 'alvo@teste.local', senha: 'x' })).status;
    assert.equal(ultimo, 429);
  });

  it('sem token ou com token inválido → 401', async () => {
    assert.equal((await pedir('GET', '/api/leads')).status, 401);
    assert.equal((await pedir('GET', '/api/corretores', 'abc.def.ghi')).status, 401);
  });

  it('a corretora recebe 403 em TODAS as rotas administrativas', async () => {
    const c = { corretorId: id.ana };
    const q = `?corretorId=${id.ana}`;
    const rotas: [string, string, unknown?][] = [
      ['GET', `/api/automations/status${q}`],
      ['GET', '/api/automations/logs'],
      ['PATCH', '/api/automations/settings', { ...c, chave: 'armazenamento', habilitada: true }],
      ...['start', 'stop', 'restart', 'pause', 'resume', 'diagnostico', 'armazenamento/test'].map((x) => ['POST', `/api/automations/${x}`, c] as [string, string, unknown]),
      ['GET', `/api/horarios${q}`],
      ['PUT', `/api/horarios${q}`, {}],
      ['GET', `/api/conexoes${q}`],
      ['PUT', `/api/conexoes/portal/credenciais${q}`, { usuario: 'x', senha: 'y' }],
      ['POST', '/api/conexoes/portal/testar', c],
      ['PUT', `/api/conexoes/whatsapp/config${q}`, {}],
      ['POST', '/api/conexoes/whatsapp/mensagem-teste', c],
      ['GET', `/api/conexoes/whatsapp/mensagens${q}`],
      ['PUT', `/api/conexoes/telegram/config${q}`, {}],
      // Mensagens automáticas são da própria corretora (ver aceite.test.ts); materiais dos empreendimentos são do admin.
      ['GET', `/api/empreendimentos/${id.emp}/imagens`],
      ['POST', `/api/empreendimentos/${id.emp}/imagens/url`, { url: 'https://res.cloudinary.com/x/image/upload/a.jpg' }],
      ['PUT', `/api/empreendimentos/${id.emp}/imagens/ordem`, { ids: [] }],
      ['PATCH', `/api/empreendimentos/${id.emp}`, { linkSite: 'https://mdioneimoveis.com.br/#empreendimento/x' }],
      ['GET', '/api/empreendimentos'],
      ['POST', '/api/empreendimentos', { nome: 'X' }],
      ['GET', `/api/empreendimentos/${id.emp}`],
      ['POST', `/api/empreendimentos/${id.emp}/aprovar`],
      ['GET', `/api/empreendimentos/${id.emp}/book`],
      ['POST', '/api/books/upload'],
      ['POST', '/api/books/processar', {}],
      ['GET', '/api/books/processamento'],
      ['GET', '/api/corretores'],
      ['POST', '/api/corretores', { nome: 'X', email: 'x@x.com' }],
      ['PATCH', `/api/corretores/${id.ana}`, { status: 'ATIVO' }],
      ['POST', `/api/corretores/${id.bia}/senha`],
      ['GET', '/api/usuarios'],
      ['POST', '/api/usuarios', { nome: 'X', email: 'x@x.com' }],
      ['GET', '/api/logs'],
      ['GET', '/api/monitoramento'],
      ['GET', '/api/sistema'],
    ];
    for (const [m, c2, corpo] of rotas) assert.equal((await pedir(m, c2, tok.ana, corpo)).status, 403, `${m} ${c2}`);
  });

  it('a situação da corretora não traz campos técnicos', async () => {
    const r = await pedir('GET', '/api/operacao/status', tok.ana);
    assert.deepEqual(Object.keys(r.corpo).sort(), ['corretorId', 'mensagem', 'situacao', 'ultimaAtualizacao']);
    assert.equal(r.corpo.situacao, 'PAUSADO');
    const adm = await pedir('GET', `/api/operacao/status?corretorId=${id.ana}`, tok.admin);
    assert.ok(adm.corpo.portal && adm.corpo.robo);
  });

  it('CORS só responde a origens permitidas', async () => {
    const pre = async (o: string) => (await fetch(`${base}/api/leads`, { method: 'OPTIONS', headers: { Origin: o, 'Access-Control-Request-Method': 'GET' } })).headers.get('access-control-allow-origin');
    assert.equal(await pre('http://localhost:5173'), 'http://localhost:5173');
    assert.equal(await pre('https://malicioso.example'), null);
  });
});

describe('clientes', () => {
  let lead = '';

  it('cadastro manual, edição, contato e histórico', async () => {
    const c = await pedir('POST', '/api/leads', tok.ana, { nome: 'Cliente Um', telefone: '(71) 98888-1234', email: '', empreendimentoId: id.emp, observacoes: '' });
    assert.equal(c.status, 200, JSON.stringify(c.corpo));
    assert.equal(c.corpo.cadastroManual, true);
    assert.equal(c.corpo.mdvop, null);
    assert.equal(c.corpo.statusMensagem, 'SEM_MENSAGEM');
    lead = c.corpo.id;
    const ct = await pedir('POST', `/api/leads/${lead}/interacoes`, tok.ana, { tipo: 'CONTATO', descricao: 'Liguei' });
    assert.equal(ct.corpo.etapa, 'CONTATADO');
    const quando = new Date(Date.now() + 3600_000).toISOString();
    const e = await pedir('PATCH', `/api/leads/${lead}`, tok.ana, { etapa: 'VISITA_AGENDADA', observacoes: 'ok', proximoRetornoEm: quando });
    assert.equal(e.corpo.proximoRetornoEm, quando);
    assert.deepEqual(e.corpo.historico.map((h: { tipo: string }) => h.tipo).sort(), ['CONTATO', 'ETAPA', 'RETORNO', 'SISTEMA']);
    assert.equal((await pedir('GET', '/api/atendimentos', tok.ana)).corpo.retornos.length, 1);
  });

  it('validações: telefone, etapa e corpo inválidos', async () => {
    assert.equal((await pedir('POST', '/api/leads', tok.ana, { nome: 'X', telefone: '123' })).status, 400);
    assert.equal((await pedir('PATCH', `/api/leads/${lead}`, tok.ana, { etapa: 'INEXISTENTE' })).status, 400);
    assert.equal((await pedir('GET', '/api/leads?inicio=2026-02-31', tok.ana)).status, 400);
    assert.equal((await pedir('GET', '/api/leads/nao-e-uuid', tok.ana)).status, 400);
  });

  it('isolamento entre corretoras', async () => {
    assert.equal((await pedir('GET', `/api/leads/${lead}`, tok.bia)).status, 404);
    assert.equal((await pedir('PATCH', `/api/leads/${lead}`, tok.bia, { etapa: 'PERDIDO' })).status, 404);
    assert.equal((await pedir('GET', `/api/leads?corretorId=${id.ana}`, tok.bia)).status, 403);
    assert.equal((await pedir('GET', `/api/atividades?corretorId=${id.ana}`, tok.bia)).status, 403);
    assert.equal((await pedir('POST', '/api/leads', tok.bia, { corretorId: id.ana, nome: 'X', telefone: '71988881234' })).status, 403);
    assert.equal((await pedir('GET', '/api/leads', tok.bia)).corpo.total, 0);
    assert.equal((await pedir('GET', '/api/leads', tok.admin)).status, 400); // admin precisa escolher o corretor
  });

  it('filtros, ordenação e dashboard', async () => {
    assert.equal((await pedir('GET', '/api/leads?busca=98888&ordenar=empreendimentoNome&direcao=asc', tok.ana)).corpo.total, 1);
    assert.equal((await pedir('GET', '/api/leads?etapa=PERDIDO', tok.ana)).corpo.total, 0);
    const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
    const d = await pedir('GET', `/api/dashboard?inicio=${hoje}&fim=${hoje}`, tok.ana);
    assert.equal(d.corpo.indicadores.leadsHoje, 1);
    assert.equal(d.corpo.indicadores.emAtendimento, 1);
    assert.equal(d.corpo.serie.reduce((s: number, p: { leads: number }) => s + p.leads, 0), 1);
    const dez = await pedir('GET', `/api/dashboard?inicio=2026-01-01&fim=2026-01-10`, tok.ana);
    assert.equal(dez.corpo.serie.length, 10);
    // Zerar "Leads recebidos hoje": só o indicador recomeça; o lead e a série continuam.
    await getPrisma().configuracaoCorretor.update({ where: { corretorId: id.ana }, data: { preferencias: { contadorLeadsDesde: new Date().toISOString() } } });
    const z = await pedir('GET', `/api/dashboard?inicio=${hoje}&fim=${hoje}`, tok.ana);
    assert.equal(z.corpo.indicadores.leadsHoje, 0);
    assert.equal(z.corpo.serie.reduce((s: number, p: { leads: number }) => s + p.leads, 0), 1);
    assert.equal((await pedir('GET', '/api/leads', tok.ana)).corpo.total, 1);
    await getPrisma().configuracaoCorretor.update({ where: { corretorId: id.ana }, data: { preferencias: {} } });
  });
});

describe('automações', () => {
  const ligar = (chave: string, habilitada = true) => pedir('PATCH', '/api/automations/settings', tok.admin, { corretorId: id.ana, chave, habilitada });

  it('nascem todas desligadas, com a operação pausada', async () => {
    const p = (await pedir('GET', `/api/automations/status?corretorId=${id.ana}`, tok.admin)).corpo;
    assert.equal(p.operacaoAtiva, false);
    assert.equal(p.automacoes.length, 11);
    assert.ok(p.automacoes.every((a: { habilitada: boolean; estado: string }) => !a.habilitada && a.estado === 'DESLIGADO'));
  });

  it('ações reais bloqueadas pelo servidor não podem ser ativadas', async () => {
    for (const c of ['manter_online', 'aceite_automatico', 'envio_whatsapp', 'registro_portal']) assert.equal((await ligar(c)).status, 409, c);
    assert.equal((await ligar('inventada')).status, 400);
  });

  it('ligar o aceite liga também o monitoramento e o status Online, e nada além disso', async () => {
    (AMBIENTE as { portalAcoesReais: boolean }).portalAcoesReais = true;
    try {
      const r = await ligar('aceite_automatico');
      assert.equal(r.status, 200);
      assert.deepEqual(r.corpo.automacoes.filter((a: { habilitada: boolean }) => a.habilitada).map((a: { chave: string }) => a.chave).sort(), ['aceite_automatico', 'manter_online', 'monitoramento_portal']);
      for (const c of ['aceite_automatico', 'manter_online', 'monitoramento_portal']) await ligar(c, false);
    } finally {
      (AMBIENTE as { portalAcoesReais: boolean }).portalAcoesReais = false;
    }
  });

  it('habilitada ≠ funcionando: sem credenciais o monitoramento fica aguardando configuração', async () => {
    for (const c of ['monitoramento_portal', 'armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'lembretes']) assert.equal((await ligar(c)).status, 200, c);
    const q = `?corretorId=${id.ana}`;
    await pedir('PUT', `/api/horarios${q}`, tok.admin, { ...(await pedir('GET', `/api/horarios${q}`, tok.admin)).corpo, funcionamento24h: true });
    const p = (await pedir('POST', '/api/automations/start', tok.admin, { corretorId: id.ana })).corpo;
    const est = (c: string) => p.automacoes.find((a: { chave: string }) => a.chave === c).estado;
    assert.equal(est('monitoramento_portal'), 'AGUARDANDO_CONFIGURACAO');
    assert.equal(est('armazenamento'), 'ATIVO');
    assert.equal(est('envio_whatsapp'), 'DESLIGADO');
    assert.equal((await pedir('GET', '/api/operacao/status', tok.ana)).corpo.situacao, 'INDISPONIVEL');
  });

  it('login e logout da corretora não alteram as automações', async () => {
    const foto = async () => JSON.stringify(await getPrisma().automacaoCorretor.findMany({ where: { corretorId: id.ana }, select: { chave: true, habilitada: true }, orderBy: { chave: 'asc' } })) + (await gerenciador.situacao(id.ana)).operacaoAtiva;
    const antes = await foto();
    const t = await entrar('ana@teste.local', senha.ana);
    await pedir('POST', '/api/auth/logout', t, {});
    assert.equal(await foto(), antes);
  });

  it('diagnóstico e testes sem ação externa', async () => {
    assert.ok((await pedir('POST', '/api/automations/diagnostico', tok.admin, { corretorId: id.ana })).corpo.length >= 8);
    const g = await pedir('POST', '/api/automations/geracao_mensagens/test', tok.admin, { corretorId: id.ana });
    assert.equal(g.corpo.ok, true, JSON.stringify(g.corpo));
    assert.equal((await pedir('POST', '/api/automations/monitoramento_portal/test', tok.admin, { corretorId: id.ana })).corpo.ok, false);
  });

  it('lease: uma instância por corretor', async () => {
    const db = getPrisma();
    await db.estadoRobo.upsert({ where: { corretorId: id.bia }, create: { corretorId: id.bia, instanciaId: 'outra', leaseAte: new Date(Date.now() + 60_000) }, update: {} });
    const g = gerenciador as unknown as { adquirirLease(c: string): Promise<boolean> };
    assert.equal(await g.adquirirLease(id.bia), false);
    await db.estadoRobo.update({ where: { corretorId: id.bia }, data: { leaseAte: new Date(Date.now() - 1000) } });
    assert.equal(await g.adquirirLease(id.bia), true);
  });
});

describe('recuperação do robô 24 h', () => {
  it('portal fora do ar: avisa e continua tentando; login recusado ou verificação humana: para', async () => {
    const g = gerenciador as unknown as { falhou(id: string, erro: string, i?: boolean): Promise<void>; retentativas: Map<string, { falhas: number; parado: boolean; proximaTentativaEm: number }> };
    for (let i = 0; i < 8; i++) await g.falhou(id.bia, 'net::ERR_CONNECTION_REFUSED');
    const r = g.retentativas.get(id.bia)!;
    assert.deepEqual([r.falhas, r.parado], [8, false]);
    assert.ok(r.proximaTentativaEm - Date.now() <= 5 * 60_000);
    g.retentativas.clear();
    for (let i = 0; i < 3; i++) {
      assert.notEqual(g.retentativas.get(id.bia)?.parado, true);
      await g.falhou(id.bia, 'Login não confirmado. Portal informou: senha inválida');
    }
    assert.equal(g.retentativas.get(id.bia)!.parado, true);
    g.retentativas.clear();
    await g.falhou(id.bia, 'O portal pediu verificação humana', true);
    assert.equal(g.retentativas.get(id.bia)!.parado, true);
    g.retentativas.clear();
  });
});

describe('captação de leads (dados fictícios)', () => {
  const inicio = new Date(Date.now() - 15 * 60_000);
  const captar = (mdvop: string, criado: Date, emp = 'Residencial Teste') =>
    processarLeadCapturado(id.ana, { mdvop, nome: 'Carla Exemplo', telefone: '71977770000', empreendimentoTexto: emp, criadoNoPortalEm: criado }, inicio);
  const buscar = async (mdvop: string) => (await pedir('GET', `/api/leads?busca=${mdvop}`, tok.ana)).corpo.itens[0];

  it('lead novo: identifica, prepara a mensagem com dados aprovados e NÃO marca como enviada', async () => {
    const r = await captar('MDVOP-900001', new Date());
    assert.deepEqual([r.ok, r.ok && r.novo], [true, true]);
    const l = await buscar('MDVOP-900001');
    assert.equal(l.empreendimentoNome, 'Residencial Teste');
    assert.equal(l.statusMensagem, 'PREPARADA');
    const d = (await pedir('GET', `/api/leads/${l.id}`, tok.ana)).corpo;
    assert.match(d.mensagem.texto, /Olá, Carla! Bo[am] .*, tudo bem\?.*Sou Ana.*, do comercial da Construtora Moura Dubeux.*interesse no Residencial Teste e .*2 quartos.*60 m².*Barra, Salvador.*piscina/s);
    assert.doesNotMatch(d.mensagem.texto, /999|9 quartos/, 'tipologia pendente não pode aparecer');
    assert.equal(d.mensagem.enviadaEm, null);
    assert.ok((await pedir('GET', '/api/notificacoes', tok.ana)).corpo.some((n: { titulo: string }) => n.titulo === 'Novo cliente recebido'));
    assert.ok(!(await pedir('GET', '/api/notificacoes', tok.bia)).corpo.some((n: { titulo: string }) => n.titulo === 'Novo cliente recebido'), 'outra corretora não vê o cliente');
  });

  it('o mesmo lead de novo não duplica cliente nem mensagem', async () => {
    await Promise.all([captar('MDVOP-900001', new Date()), captar('MDVOP-900001', new Date())]);
    assert.equal((await pedir('GET', '/api/leads?busca=MDVOP-900001', tok.ana)).corpo.total, 1);
    const l = await buscar('MDVOP-900001');
    assert.equal(await getPrisma().mensagemWhatsapp.count({ where: { leadId: l.id } }), 1);
  });

  it('lead inédito visto ao mesmo tempo por dois caminhos gera uma única mensagem', async () => {
    await Promise.all([captar('MDVOP-900005', new Date()), captar('MDVOP-900005', new Date())]);
    const l = await buscar('MDVOP-900005');
    assert.equal(await getPrisma().mensagemWhatsapp.count({ where: { leadId: l.id } }), 1);
  });

  it('lead antigo é importado sem mensagem nem notificação', async () => {
    const antes = (await pedir('GET', '/api/notificacoes', tok.ana)).corpo.length;
    await captar('MDVOP-900002', new Date(Date.now() - 5 * 86_400_000));
    assert.equal((await buscar('MDVOP-900002')).statusMensagem, 'SEM_MENSAGEM');
    assert.equal((await pedir('GET', '/api/notificacoes', tok.ana)).corpo.length, antes);
  });

  it('sem data de criação conhecida, trata como antigo (não dispara mensagem)', async () => {
    await processarLeadCapturado(id.ana, { mdvop: 'MDVOP-900004', nome: 'Sem Data', telefone: '71977770001', criadoNoPortalEm: null }, inicio);
    assert.equal((await buscar('MDVOP-900004')).statusMensagem, 'SEM_MENSAGEM');
  });

  it('lead aceito agora pelo robô recebe mensagem mesmo que a oportunidade seja antiga', async () => {
    const r = await processarLeadCapturado(id.ana, { mdvop: 'MDVOP-900006', nome: 'Davi Exemplo', telefone: '71977770006', empreendimentoTexto: 'Residencial BA Teste', criadoNoPortalEm: new Date(Date.now() - 86_400_000), aceitoEm: new Date() }, inicio);
    assert.equal(r.ok && r.novo, true);
    const l = await buscar('MDVOP-900006');
    assert.deepEqual([l.statusMensagem, l.empreendimentoNome], ['PREPARADA', 'Residencial Teste']);
  });

  it('mensagem usa só o que existe no book e nunca bairro não conferido', async () => {
    const db = getPrisma();
    const nome = 'Edifício Sem Plantas';
    const e = await db.empreendimento.create({
      data: {
        nome, nomeNormalizado: normalizarNome(nome), statusRevisao: 'APROVADO', cidade: 'Recife', estado: 'PE', bairro: 'Torre', fontes: { bairro: { conferir: true }, cidade: { conferir: false } },
        tipologias: { create: [{ chave: 'g', rotulo: 'Garden', tipo: 'Garden', areaPrivativaM2: 23.8, statusRevisao: 'APROVADO' }] },
        infosComerciais: { create: [{ categoria: 'LAZER', chave: 'rooftop', valorTexto: 'Rooftop', statusRevisao: 'APROVADO' }] },
      } as never,
    });
    const v = await valoresEmpreendimento(db, e.id);
    assert.equal(v?.informacoes, 'Em Recife, com rooftop.');
    await db.empreendimento.update({ where: { id: e.id }, data: { bairro: 'Graças', camposManuais: ['bairro', 'resumoCurto'], resumoCurto: 'apartamentos de 3 quartos com rooftop' } });
    const m = await valoresEmpreendimento(db, e.id);
    assert.deepEqual([m?.localizacao, m?.informacoes], ['Graças, Recife', 'Apartamentos de 3 quartos com rooftop.']);
    // Uma frase só: faixa de metragem, beira-mar, três destaques e "muito mais" apenas quando há mais.
    const item = (chave: string, valorTexto: string) => ({ empreendimentoId: e.id, categoria: 'LAZER' as const, chave, valorTexto, statusRevisao: 'APROVADO' as const });
    await db.tipologia.createMany({ data: [['a', 'Studio', 0, 25], ['b', 'Apartamento', 2, 67.79]].map(([chave, tipo, quartos, areaPrivativaM2]) => ({ empreendimentoId: e.id, chave, rotulo: tipo, tipo, quartos: quartos || null, areaPrivativaM2, statusRevisao: 'APROVADO' })) as never });
    await db.empreendimento.update({ where: { id: e.id }, data: { camposManuais: [], cidade: null } });
    await db.infoComercial.createMany({ data: [item('coworking', 'Coworking'), item('academia', 'Academia')] as never });
    const info = async () => (await valoresEmpreendimento(db, e.id))?.informacoes;
    assert.equal(await info(), 'Studios e apartamentos de 2 quartos, de 25 a 67,79 m², com rooftop, academia e coworking.');
    await db.infoComercial.createMany({ data: [item('playground', 'Playground'), item('beira_mar', 'Beira-mar / pé na areia')] as never });
    assert.equal(await info(), 'Studios e apartamentos de 2 quartos, de 25 a 67,79 m², à beira-mar (pé na areia), com rooftop, academia, coworking e muito mais.');
  });

  it('corretor novo já começa em 24 horas', async () => {
    const h = (await pedir('GET', `/api/horarios?corretorId=${id.bia}`, tok.admin)).corpo;
    assert.deepEqual([h.funcionamento24h, h.foraDoHorario], [true, false]);
  });

  it('empreendimento desconhecido usa a mensagem genérica', async () => {
    await captar('MDVOP-900003', new Date(), 'Torre Que Não Existe');
    const d = (await pedir('GET', `/api/leads/${(await buscar('MDVOP-900003')).id}`, tok.ana)).corpo;
    assert.equal(d.mensagem.modelo, 'Boas-vindas genérica');
    assert.doesNotMatch(d.mensagem.texto, /Torre|\[|\{/);
  });

  it('webhook da Meta: exige assinatura, é idempotente e o status só avança', async () => {
    const db = getPrisma();
    const m = await db.mensagemWhatsapp.create({ data: { corretorId: id.ana, direcao: 'SAIDA', telefone: '+5571977770000', conteudo: 'x', status: 'ENVIADA', provedorMensagemId: 'wamid.TESTE' } });
    const enviar = async (status: string, ts: string, segredo = 'segredo-de-teste') => {
      const corpo = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.TESTE', status, timestamp: ts }] } }] }] });
      const r = await fetch(`${base}/api/webhooks/whatsapp`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + crypto.createHmac('sha256', segredo).update(corpo).digest('hex') }, body: corpo });
      return { status: r.status, corpo: (await r.json()) as { processados?: number } };
    };
    assert.equal((await enviar('read', '1760000000', 'errado')).status, 401);
    assert.equal((await enviar('read', '1760000010')).corpo.processados, 1);
    assert.equal((await enviar('read', '1760000010')).corpo.processados, 0);
    await enviar('delivered', '1760000005');
    assert.equal((await db.mensagemWhatsapp.findUniqueOrThrow({ where: { id: m.id } })).status, 'LIDA');
    const v = await pedir('GET', '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=token-de-teste&hub.challenge=42');
    assert.equal(String(v.corpo), '42');
    assert.equal((await pedir('GET', '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=x&hub.challenge=42')).status, 403);
  });
});

describe('administração', () => {
  it('credenciais do portal: cifradas no banco e nunca devolvidas', async () => {
    await pedir('POST', '/api/automations/stop', tok.admin, { corretorId: id.bia });
    const r = await pedir('PUT', `/api/conexoes/portal/credenciais?corretorId=${id.bia}`, tok.admin, { usuario: 'usuario-x', senha: 'SenhaSecreta#1' });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.doesNotMatch(JSON.stringify(r.corpo), /SenhaSecreta|usuario-x/);
    const linha = await getPrisma().integracaoCorretor.findFirstOrThrow({ where: { corretorId: id.bia, tipo: 'PORTAL' } });
    assert.ok(linha.segredosCifrados && !Buffer.from(linha.segredosCifrados).includes('SenhaSecreta'));
    assert.doesNotMatch(JSON.stringify((await pedir('GET', '/api/logs', tok.admin)).corpo), /SenhaSecreta/);
  });

  it('mensagem de teste não é enviada com a trava desligada', async () => {
    const r = await pedir('POST', '/api/conexoes/whatsapp/mensagem-teste', tok.admin, { corretorId: id.ana, telefone: '71988881234' });
    assert.equal(r.corpo.ok, false);
    assert.match(r.corpo.mensagem, /Nenhuma mensagem foi enviada/);
  });

  it('modelos: validação e troca do padrão', async () => {
    const q = `?corretorId=${id.ana}`;
    const m = { nome: 'Novo', corpo: '{saudacao}, {primeiro_nome}!', escopo: 'GENERICA', empreendimentoId: null, statusMeta: 'RASCUNHO', nomeTemplateMeta: null, ativo: true };
    assert.equal((await pedir('POST', `/api/modelos${q}`, tok.admin, { ...m, corpo: 'Oi {preco}' })).status, 400);
    assert.equal((await pedir('POST', `/api/modelos${q}`, tok.admin, { ...m, statusMeta: 'APROVADO' })).status, 400);
    assert.equal((await pedir('POST', `/api/modelos${q}`, tok.admin, { ...m, corpo: '{metragem}' })).status, 400);
    const c = await pedir('POST', `/api/modelos${q}`, tok.admin, m);
    const lista = (await pedir('POST', `/api/modelos/${c.corpo.id}/padrao${q}`, tok.admin, {})).corpo as { id: string; escopo: string }[];
    assert.deepEqual(lista.filter((x) => x.escopo === 'PADRAO' && (x as { ativo?: boolean }).ativo).map((x) => x.id), [c.corpo.id]);
    const p = await pedir('POST', `/api/modelos/previa${q}`, tok.admin, { corpo: 'Oi {primeiro_nome}, {metragem}', empreendimentoId: null });
    assert.deepEqual(p.corpo.faltando, ['metragem']);
  });

  it('horários inválidos são recusados', async () => {
    const q = `?corretorId=${id.ana}`;
    const h = (await pedir('GET', `/api/horarios${q}`, tok.admin)).corpo;
    const com = (d: object) => pedir('PUT', `/api/horarios${q}`, tok.admin, { ...h, ...d });
    assert.equal((await com({ dias: h.dias.map((d: { dia: number }) => ({ ...d, janelas: [{ inicio: '10:00', fim: '09:00' }] })) })).status, 400);
    assert.equal((await com({ dias: h.dias.map((d: { dia: number }) => ({ ...d, janelas: [{ inicio: '08:00', fim: '12:00' }, { inicio: '11:00', fim: '13:00' }] })) })).status, 400);
    assert.equal((await com({ fusoHorario: 'Marte/Base' })).status, 400);
    assert.equal((await com({ feriasInicio: '2026-12-20' })).status, 400);
    assert.equal((await com({})).status, 200);
  });

  it('empreendimento: editar um aprovado devolve à revisão; aprovar libera de novo', async () => {
    const e = await pedir('PATCH', `/api/empreendimentos/${id.emp}`, tok.admin, { cidade: 'Lauro de Freitas' });
    assert.equal(e.corpo.status, 'AGUARDANDO_REVISAO');
    const p = await pedir('GET', `/api/empreendimentos/${id.emp}/previa-mensagem?corretorId=${id.bia}`, tok.admin);
    assert.ok(p.corpo.faltando.length > 0);
    assert.doesNotMatch(p.corpo.texto, /Lauro|\[/);
    const a = await pedir('POST', `/api/empreendimentos/${id.emp}/aprovar`, tok.admin, {});
    assert.equal(a.corpo.status, 'APROVADO');
    assert.equal(a.corpo.revisadoPor, 'Admin Teste');
    assert.match((await pedir('GET', `/api/empreendimentos/${id.emp}/previa-mensagem?corretorId=${id.bia}`, tok.admin)).corpo.texto, /Lauro de Freitas/);
    assert.equal((await pedir('POST', '/api/empreendimentos', tok.admin, { nome: 'residencial TESTE' })).status, 409);
  });

  it('upload recusa arquivos que não são PDF e neutraliza caminhos', async () => {
    const f = new FormData();
    f.append('arquivos', new Blob(['nada']), 'falso.pdf');
    f.append('arquivos', new Blob(['x']), 'planilha.xlsx');
    f.append('arquivos', new Blob(['%PDF-1.4\n%%EOF']), '../../fora.pdf');
    const r = await fetch(`${base}/api/books/upload`, { method: 'POST', headers: { Authorization: `Bearer ${tok.admin}` }, body: f });
    const c = (await r.json()) as { recebidos: string[]; rejeitados: unknown[] };
    assert.deepEqual(c.recebidos, ['fora.pdf']);
    assert.equal(c.rejeitados.length, 2);
  });

  it('corretor inativo perde o acesso; redefinir a senha derruba as sessões', async () => {
    const url = `/api/corretores/${id.bia}`;
    assert.equal((await pedir('PATCH', url, tok.admin, { status: 'INATIVO' })).corpo.status, 'INATIVO');
    assert.equal((await pedir('GET', '/api/leads', tok.bia)).status, 401);
    await pedir('PATCH', url, tok.admin, { status: 'ATIVO' });
    assert.equal((await pedir('GET', '/api/leads', tok.bia)).status, 200);
    const s = (await pedir('POST', `${url}/senha`, tok.admin, {})).corpo.senhaTemporaria as string;
    assert.equal((await pedir('GET', '/api/leads', tok.bia)).status, 401);
    assert.ok(await entrar('bia@teste.local', s));
    assert.equal((await pedir('PATCH', url, tok.admin, { email: 'ana@teste.local' })).status, 409);
  });

  it('alterações ficam no histórico com autor; a corretora não vê eventos técnicos', async () => {
    const adm = (await pedir('GET', `/api/atividades?corretorId=${id.ana}&tecnico=true`, tok.admin)).corpo as { usuario: string; tecnico: boolean }[];
    assert.ok(adm.some((a) => a.tecnico && a.usuario === 'Admin Teste'));
    const ana = (await pedir('GET', '/api/atividades?tecnico=true', tok.ana)).corpo as { tecnico: boolean }[];
    assert.ok(ana.length && ana.every((a) => !a.tecnico));
  });

  it('leituras administrativas respondem', async () => {
    for (const r of ['/api/corretores', '/api/usuarios', '/api/logs', '/api/monitoramento', '/api/sistema', '/api/empreendimentos', '/api/books/processamento', '/api/notificacoes', `/api/conexoes?corretorId=${id.ana}`, `/api/conexoes/whatsapp/mensagens?corretorId=${id.ana}`])
      assert.equal((await pedir('GET', r, tok.admin)).status, 200, r);
    const eu = ((await pedir('GET', '/api/usuarios', tok.admin)).corpo as { id: string; email: string }[]).find((u) => u.email === 'admin@teste.local')!;
    assert.equal((await pedir('PATCH', `/api/usuarios/${eu.id}`, tok.admin, { ativo: false })).status, 400);
  });
});

describe('tempo real (SSE)', () => {
  it('a corretora recebe apenas eventos dela', async () => {
    const ctl = new AbortController();
    const r = await fetch(`${base}/api/eventos`, { headers: { Authorization: `Bearer ${tok.ana}` }, signal: ctl.signal });
    const leitor = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    const bia = await entrar('admin@teste.local', senha.admin, 'ADMIN');
    await pedir('POST', '/api/leads', bia, { corretorId: id.bia, nome: 'De Bia', telefone: '71966660000' });
    await pedir('POST', '/api/leads', bia, { corretorId: id.ana, nome: 'De Ana', telefone: '71966660001' });
    let texto = '';
    const fim = Date.now() + 3000;
    while (Date.now() < fim && !texto.includes(id.ana)) texto += (await leitor.read()).value ?? '';
    ctl.abort();
    assert.ok(texto.includes(id.ana));
    assert.ok(!texto.includes(id.bia));
  });
});
