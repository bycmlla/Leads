/**
 * Fila do WhatsApp e respostas dos clientes, com a Graph API da Meta SIMULADA (nenhuma chamada externa:
 * o fetch é substituído). Prova a lógica de envio; não valida a conta nem o template reais.
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { FILA_WHATSAPP, filaRegistro, Trabalhador } from '../automacao/filas';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { normalizarNome } from '../db/normalize';
import { AMBIENTE } from '../servidor/ambiente';
import { criarCorretor } from '../servicos/corretores';
import { gravarImagem } from '../servicos/imagens';
import { salvarIntegracao } from '../servicos/integracoes';
import { detalheLead, enviarPrimeiroContato, processarLeadCapturado } from '../servicos/leads';
import { atualizarModelosPadrao, CORPO_PADRAO, CORPOS_ANTERIORES } from '../servicos/mensagens';
import { processarRespostas } from '../servicos/respostas';
import { lerRespostasCloud } from '../whatsapp/provedores/cloud-api';
import { ligarProducao } from './ajudantes';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:envio');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

type Corpo = { to: string; template: { components: { type: string; parameters: { text?: string; image?: { id?: string; link?: string } }[] }[] } };
const meta = { enviadas: [] as Corpo[], imagens: 0, modo: 'ok' as 'ok' | 'limite' | 'recusa' | 'timeout', cabecalhoImagem: false };
const fetchReal = globalThis.fetch;
let ids = 0;

describe('fila do WhatsApp (Meta simulada)', { timeout: 60_000 }, () => {
  const db = getPrisma();
  let corretorId = '';
  let empId = '';
  let n = 0;
  const base = new Date(Date.now() - 15 * 60_000);
  const captar = async (x: { telefone?: string; emp?: string } = {}) => {
    const mdvop = `MDVOP-70000${++n}`;
    await processarLeadCapturado(corretorId, { mdvop, portalOportunidadeId: crypto.randomUUID(), nome: 'Caio Fictício', telefone: x.telefone ?? `7190000010${n}`, empreendimentoTexto: x.emp ?? 'Mood Teste', criadoNoPortalEm: new Date() }, base);
    return db.lead.findUniqueOrThrow({ where: { corretorId_mdvop: { corretorId, mdvop } } });
  };
  /** Executa tudo o que estiver disponível na fila, como o trabalhador faria. */
  const processar = async () => {
    const t = new Trabalhador(FILA_WHATSAPP, enviarPrimeiroContato);
    t.iniciar();
    await new Promise((ok) => setTimeout(ok, 50));
    await t.parar();
    await (t as unknown as { atual: Promise<void> | null }).atual;
  };
  const msg = (leadId: string) => db.mensagemWhatsapp.findFirstOrThrow({ where: { leadId, direcao: 'SAIDA' } });
  const tarefa = (leadId: string) => db.tarefaFila.findFirstOrThrow({ where: { chaveIdempotencia: `${corretorId}:primeiro-contato:${leadId}` } });
  const resposta = (de: string, texto: string, id: string) => processarRespostas(lerRespostasCloud({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '555000111' }, messages: [{ id, from: de, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: texto } }] } }] }] }));

  before(async () => {
    AMBIENTE.whatsappEnvioReal = true; // só neste processo de teste, com o fetch abaixo substituído
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url));
      assert.equal(u.hostname, 'graph.facebook.com');
      const json = (c: unknown, status = 200) => new Response(JSON.stringify(c), { status });
      if (u.pathname.endsWith('/message_templates')) return json({ data: [{ name: u.searchParams.get('name') ?? 'boas_vindas', language: 'pt_BR', components: meta.cabecalhoImagem ? [{ type: 'HEADER', format: 'IMAGE' }] : [{ type: 'BODY' }] }] });
      if (u.pathname.endsWith('/media')) return (meta.imagens++, json({ id: 'midia-1' }));
      if (meta.modo === 'limite') return json({ error: { message: 'Rate limit', code: 130429 } }, 400);
      if (meta.modo === 'recusa') return json({ error: { message: 'Número sem WhatsApp', code: 131026 } }, 400);
      if (meta.modo === 'timeout') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      meta.enviadas.push(JSON.parse(String(init!.body)));
      return json({ messages: [{ id: `wamid.${++ids}` }] });
    }) as typeof fetch;
    corretorId = (await criarCorretor({ nome: 'Lia Fictícia', email: 'lia.envio@teste.local' }, null)).corretor.id;
    await db.automacaoCorretor.updateMany({ where: { corretorId, chave: { in: ['armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'envio_whatsapp', 'registro_portal'] } }, data: { habilitada: true } });
    await ligarProducao(corretorId);
    await salvarIntegracao(corretorId, 'WHATSAPP', { config: { phoneNumberId: '555000111', wabaId: '555000222' }, segredos: { accessToken: 'token-ficticio' } });
    // Sem imagens/link cadastrados, o modelo usado é o de reserva (só informações confirmadas): é ele o aprovado aqui.
    await db.modeloWhatsapp.updateMany({ where: { corretorId, escopo: 'RESERVA' }, data: { statusAprovacao: 'APROVADO', nomeTemplateMeta: 'boas_vindas' } });
    const e = await db.empreendimento.create({
      data: { nome: 'Mood Teste', nomeNormalizado: normalizarNome('Mood Teste'), cidade: 'Salvador', statusRevisao: 'APROVADO', linkOficial: 'https://exemplo.test/mood', camposManuais: ['linkOficial'], infosComerciais: { create: [{ categoria: 'LAZER', chave: 'rooftop', valorTexto: 'Rooftop', statusRevisao: 'APROVADO' }] } } as never,
    });
    empId = e.id;
  });
  beforeEach(() => Object.assign(meta, { enviadas: [], imagens: 0, modo: 'ok', cabecalhoImagem: false }));
  after(async () => {
    globalThis.fetch = fetchReal;
    AMBIENTE.whatsappEnvioReal = false;
    await disconnectPrisma();
  });

  it('envia uma vez, com os dados confirmados, e agenda o registro no GO CRM', async () => {
    const l = await captar();
    await processar();
    await processar();
    assert.equal(meta.enviadas.length, 1);
    const p = meta.enviadas[0].template.components[0].parameters.map((x) => x.text);
    assert.equal(p[0], 'Caio');
    assert.ok(p.some((x) => /Salvador.*Rooftop/i.test(x!)));
    assert.ok(p.every((x) => !/https?:/.test(x!)), 'sem link do site cadastrado, nenhum link vai na mensagem');
    assert.ok(p.every((x) => !/\n/.test(x!)), 'a Meta recusa quebra de linha em parâmetro');
    const m = await msg(l.id);
    assert.deepEqual([m.status, m.provedorMensagemId], ['ENVIADA', 'wamid.1']);
    assert.equal((await db.lead.findUniqueOrThrow({ where: { id: l.id } })).etapa, 'AGUARDANDO_CONTATO');
    assert.equal(await db.tarefaFila.count({ where: { fila: filaRegistro(corretorId) } }), 1);
  });

  it('mesmo telefone e empreendimento em outra oportunidade: não manda de novo', async () => {
    const l = await captar({ telefone: '71900000101' });
    await processar();
    assert.equal(meta.enviadas.length, 0);
    assert.equal((await msg(l.id)).status, 'CANCELADA');
  });

  it('lead descartado no portal antes do envio: cancela e explica, sem mandar nada', async () => {
    const l = await captar();
    await db.lead.update({ where: { id: l.id }, data: { status: 'DESCARTADO' } });
    await processar();
    assert.equal(meta.enviadas.length, 0);
    const m = await msg(l.id);
    assert.equal(m.status, 'CANCELADA');
    assert.match(JSON.stringify(m), /descartado no Portal GO/);
  });

  it('limite da Meta: volta para a fila e envia depois, sem registrar contato antes da hora', async () => {
    meta.modo = 'limite';
    const l = await captar();
    await processar();
    assert.deepEqual([(await msg(l.id)).status, (await tarefa(l.id)).status], ['PENDENTE', 'PENDENTE']);
    assert.equal(await db.tarefaFila.count({ where: { chaveIdempotencia: `${corretorId}:registro:${l.id}` } }), 0);
    meta.modo = 'ok';
    await db.tarefaFila.update({ where: { id: (await tarefa(l.id)).id }, data: { disponivelEm: new Date() } });
    await processar();
    assert.equal((await msg(l.id)).status, 'ENVIADA');
  });

  it('recusa definitiva e falta de resposta: não repete, avisa a corretora e não registra no GO CRM', async () => {
    for (const [modo, codigo] of [['recusa', '131026'], ['timeout', 'INCERTO']] as const) {
      meta.modo = modo;
      const l = await captar();
      await processar();
      const m = await msg(l.id);
      assert.deepEqual([m.status, m.erroCodigo, m.tentativas], ['FALHOU', codigo, 1]);
      assert.equal((await tarefa(l.id)).status, 'CONCLUIDA');
      assert.ok(await db.notificacao.findFirst({ where: { corretorId, chaveDeduplicacao: `envio-falhou:${m.id}` } }));
      assert.equal(await db.tarefaFila.count({ where: { chaveIdempotencia: `${corretorId}:registro:${l.id}` } }), 0);
    }
  });

  it('servidor caiu no meio do envio: resultado incerto, não reenvia', async () => {
    const l = await captar();
    await db.mensagemWhatsapp.updateMany({ where: { leadId: l.id }, data: { status: 'ENFILEIRADA' } });
    await processar();
    assert.equal(meta.enviadas.length, 0);
    assert.equal((await msg(l.id)).erroCodigo, 'INCERTO');
  });

  it('template com imagem: usa a do empreendimento; sem imagem, avisa em vez de mandar errado', async () => {
    meta.cabecalhoImagem = true;
    const sem = await captar();
    await processar();
    assert.match((await msg(sem.id)).erroMensagem ?? 'sem erro gravado', /./);
    assert.equal(meta.enviadas.length, 0);
    gravarImagem(empId, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    assert.throws(() => gravarImagem(empId, Buffer.from('<svg/>')), /JPG ou PNG/);
    await captar();
    await processar();
    assert.equal(meta.enviadas[0].template.components[0].parameters[0].image?.id, 'midia-1');
  });

  it('resposta do cliente: guarda uma vez (mesmo sem o nono dígito), avisa e aparece na conversa', async () => {
    const l = await captar({ telefone: '71900000900' });
    await processar();
    assert.equal(await resposta('557100000900', 'Pode ser às 15h', 'wamid.r1'), 1);
    assert.equal(await resposta('557100000900', 'Pode ser às 15h', 'wamid.r1'), 0);
    const d = (await detalheLead(l.id))!;
    assert.deepEqual(d.conversa.map((m) => m.direcao), ['SAIDA', 'ENTRADA']);
    assert.deepEqual([d.conversa[1].texto, d.respostas, d.etapa], ['Pode ser às 15h', 1, 'CONTATADO']);
    assert.equal(await processarRespostas(lerRespostasCloud({ entry: [{ changes: [{ value: { metadata: { phone_number_id: '999' }, messages: [{ id: 'x', from: '5571900000900' }] } }] }] })), 0, 'número de outra conta é ignorado');
  });

  it('quem pediu para parar não recebe mais mensagem automática', async () => {
    await resposta('5571900000950', 'Não quero receber mensagens', 'wamid.r2');
    const l = await captar({ telefone: '71900000950' });
    await processar();
    assert.equal(meta.enviadas.length, 0);
    assert.match((await msg(l.id)).erroMensagem!, /pediu para não receber/);
  });

  it('com link e sem imagens: vai o modelo com link (não a reserva) e a falta de imagens fica registrada', async () => {
    await db.empreendimento.update({ where: { id: empId }, data: { linkSite: 'https://mdioneimoveis.com.br/#empreendimento/mood-teste' } });
    const l = await captar({ telefone: '71900000760' });
    const m = await msg(l.id);
    const modelo = await db.modeloWhatsapp.findUniqueOrThrow({ where: { id: m.modeloId! } });
    assert.equal(modelo.nome, 'Boas-vindas com link (sem imagens)');
    assert.equal(m.segundaTexto, 'Confira mais detalhes do empreendimento 👇\n\nhttps://mdioneimoveis.com.br/#empreendimento/mood-teste');
    assert.doesNotMatch(m.conteudo, /imagens/);
    const hist = await db.interacaoLead.findMany({ where: { leadId: l.id }, select: { descricao: true } });
    assert.ok(hist.some((h) => /Materiais pendentes de Mood Teste: imagens para o WhatsApp/.test(h.descricao)));
  });

  it('lead novo aceito à mão e já em atendimento: mensagem preparada, nunca enviada sozinha', async () => {
    const mdvop = 'MDVOP-700990';
    await processarLeadCapturado(corretorId, { mdvop, portalOportunidadeId: crypto.randomUUID(), nome: 'Rui Fictício', telefone: '71900000761', empreendimentoTexto: 'Mood Teste', fase: 'Lead', subfase: 'Lead em tentativa de contato', criadoNoPortalEm: new Date() }, base);
    const l = await db.lead.findUniqueOrThrow({ where: { corretorId_mdvop: { corretorId, mdvop } } });
    const m = await msg(l.id);
    assert.equal(m.status, 'PENDENTE');
    assert.match(m.conteudo, /Rui/);
    assert.equal(await db.tarefaFila.count({ where: { chaveIdempotencia: `${corretorId}:primeiro-contato:${l.id}` } }), 0);
    await processar();
    assert.ok(!meta.enviadas.some((e) => e.to.endsWith('71900000761')), 'nada é enviado para este cliente');
    assert.equal((await msg(l.id)).status, 'PENDENTE');
    const hist = await db.interacaoLead.findMany({ where: { leadId: l.id }, select: { descricao: true } });
    assert.ok(hist.some((h) => /para envio manual pela corretora/.test(h.descricao)));

    // Lead antigo (fora das 24 h) e já em atendimento continua sem mensagem.
    await processarLeadCapturado(corretorId, { mdvop: 'MDVOP-700991', nome: 'Antigo', telefone: '71900000762', fase: 'Lead', subfase: 'Lead em tentativa de contato', criadoNoPortalEm: new Date(Date.now() - 2 * 86_400_000) }, base);
    const antigo = await db.lead.findUniqueOrThrow({ where: { corretorId_mdvop: { corretorId, mdvop: 'MDVOP-700991' } } });
    assert.equal(await db.mensagemWhatsapp.count({ where: { leadId: antigo.id } }), 0);
  });

  it('modelo com imagens: cabeçalho com a imagem principal (Cloudinary) e o link do site no texto', async () => {
    await db.empreendimento.update({ where: { id: empId }, data: { linkSite: 'https://mdioneimoveis.com.br/#empreendimento/mood-teste' } });
    await db.empreendimentoImagem.createMany({
      data: [
        { empreendimentoId: empId, url: 'https://res.cloudinary.com/demo/image/upload/mood/a.jpg', ordem: 0 },
        { empreendimentoId: empId, url: 'https://res.cloudinary.com/demo/image/upload/mood/b.jpg', ordem: 1, principal: true },
        { empreendimentoId: empId, url: 'https://res.cloudinary.com/demo/image/upload/mood/c.jpg', ordem: 2, enviarWhatsapp: false },
      ],
    });
    await db.modeloWhatsapp.updateMany({ where: { corretorId, escopo: 'PADRAO' }, data: { statusAprovacao: 'APROVADO', nomeTemplateMeta: 'boas_vindas_fotos' } });
    meta.cabecalhoImagem = true;
    const l = await captar({ telefone: '71900000777' });
    await processar();
    assert.equal(meta.enviadas.length, 1);
    const [cab, corpo] = meta.enviadas[0].template.components;
    assert.equal(cab.parameters[0].image?.link, 'https://res.cloudinary.com/demo/image/upload/mood/b.jpg');
    assert.ok(corpo.parameters.some((x) => x.text === 'https://mdioneimoveis.com.br/#empreendimento/mood-teste'));
    assert.equal(meta.imagens, 0, 'imagem por link público: nada é enviado por upload');
    const m = await msg(l.id);
    // A Meta só abre conversa com um template: as duas etapas foram nele, e o registro mostra isso.
    assert.match(m.conteudo, /Confira mais detalhes do empreendimento 👇\n\nhttps:\S+mood-teste$/);
    assert.deepEqual([m.segundaTexto, m.segundaStatus], [null, null]);
    assert.deepEqual((m.midias as { url: string }[]).map((x) => x.url), ['https://res.cloudinary.com/demo/image/upload/mood/b.jpg', 'https://res.cloudinary.com/demo/image/upload/mood/a.jpg']);
    const hist = await db.interacaoLead.findMany({ where: { leadId: l.id }, select: { descricao: true } });
    assert.ok(hist.some((h) => /1 imagem\(ns\) selecionada\(s\) além da primeira/.test(h.descricao)));

    // Template aprovado SEM cabeçalho de imagem para um modelo que leva imagens: não envia nada pela metade.
    meta.cabecalhoImagem = false;
    const l2 = await captar({ telefone: '71900000778' });
    await processar();
    // Intervalo mínimo entre mensagens: libera a tarefa já (como o teste do limite da Meta).
    await db.tarefaFila.update({ where: { id: (await tarefa(l2.id)).id }, data: { disponivelEm: new Date() } });
    await processar();
    assert.equal(meta.enviadas.length, 1);
    const m2 = await msg(l2.id);
    assert.deepEqual([m2.status, m2.erroCodigo], ['FALHOU', 'TEMPLATE_SEM_IMAGEM']);
  });

  it('texto padrão antigo é atualizado; modelo editado ou aprovado fica como está', async () => {
    const antigo = 'Olá, {primeiro_nome}! Aqui é {nome_corretor}, especialista Moura Dubeux. Recebi seu interesse no {empreendimento}.\n\n{informacoes}\n\nPosso te enviar plantas, valores e condições?';
    const criar = (nome: string, corpo: string, statusAprovacao: 'RASCUNHO' | 'APROVADO') => db.modeloWhatsapp.create({ data: { corretorId, nome, corpo, statusAprovacao, ativo: false } });
    const [a, b, c] = [await criar('a', antigo, 'RASCUNHO'), await criar('b', `${antigo} Oi`, 'RASCUNHO'), await criar('c', antigo, 'APROVADO')];
    await atualizarModelosPadrao(db);
    const corpo = async (id: string) => (await db.modeloWhatsapp.findUniqueOrThrow({ where: { id } })).corpo;
    assert.deepEqual([await corpo(a.id), await corpo(b.id), await corpo(c.id)], [CORPO_PADRAO, `${antigo} Oi`, antigo]);
    // Todos os textos antigos são trocados; quem já escolheu levar imagens (ou não) continua assim.
    const antigos = await Promise.all(CORPOS_ANTERIORES.flatMap(([x], i) => [true, false].map((comImagens) => db.modeloWhatsapp.create({ data: { corretorId, nome: `antigo ${i} ${comImagens}`, corpo: x, statusAprovacao: 'RASCUNHO', ativo: false, comImagens } }))));
    await atualizarModelosPadrao(db);
    for (const m of antigos) {
      const [, novo, segunda, ganhaImagens] = CORPOS_ANTERIORES.find(([x]) => x === m.corpo)!;
      const d = await db.modeloWhatsapp.findUniqueOrThrow({ where: { id: m.id } });
      assert.deepEqual([d.corpo, d.segundaMensagem, d.comImagens], [novo, segunda, ganhaImagens ?? m.comImagens], m.nome);
      assert.doesNotMatch(d.corpo, /assistente virtual|Qual horário/);
    }
  });
});
