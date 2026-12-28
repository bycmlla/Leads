/**
 * Conexão do WhatsApp por QR Code/código: pareamento, sessão cifrada, reinício, reconexão, isolamento entre corretoras e
 * alertas de queda por e-mail. WhatsApp e Resend substituídos: nada sai para a rede.
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { FILA_EMAILS, Trabalhador } from '../automacao/filas';
import { disconnectPrisma, getPrisma } from '../db/client';
import { getDatabaseUrl } from '../db/connection';
import { AMBIENTE } from '../servidor/ambiente';
import { GANCHOS, desconectarWhatsapp, parearWhatsapp, situacaoWhatsapp, verificarQuedas } from '../servicos/conexao-whatsapp';
import { criarAdmin, criarCorretor } from '../servicos/corretores';
import { enviarEmail } from '../servicos/emails';
import { ConexoesWhatsapp, conexoesWhatsapp } from '../whatsapp/baileys/conexao';
import { carregarBaileys, estadoDaSessao } from '../whatsapp/baileys/fabrica';
import { abrirArmazem, ChaveDeCifraDiferente, sessaoSalva } from '../whatsapp/baileys/sessao';
import { provedorEscolhido } from '../whatsapp/provedores';
import { esperar, TEMPOS_RAPIDOS, usarWhatsappFalso, WhatsappFalso } from './whatsapp-falso';

assert.equal(process.env.DIONE_BANCO_LOCAL, '1', 'Use: npm run test:conexao');
assert.equal(new URL(getDatabaseUrl()).hostname, '127.0.0.1');

const NUMERO = '+5571988880001';
const min = (n: number) => n * 60_000;

describe('conexão do WhatsApp', { timeout: 90_000 }, () => {
  const db = getPrisma();
  const w = new WhatsappFalso();
  const fetchReal = globalThis.fetch;
  const emails: { to: string[]; subject: string; html: string; text: string; from: string; chave: string }[] = [];
  let lia = '';
  let outra = '';
  const usuario = { id: '', nome: 'Admin Teste' };
  const estado = async (id = lia) => (await situacaoWhatsapp(id)).conexao;
  const linha = (id = lia) => db.conexaoWhatsapp.findUniqueOrThrow({ where: { corretorId: id } });
  const conectar = async (id = lia, numero = NUMERO) => {
    await parearWhatsapp(id, 'qr', null, usuario);
    await w.atual.aceitar(numero);
    await esperar('conectar', async () => (await estado(id)) === 'CONECTADO');
  };
  const entregarEmails = async () => {
    const t = new Trabalhador(FILA_EMAILS, enviarEmail);
    t.iniciar();
    const atual = () => (t as unknown as { atual: Promise<void> | null }).atual;
    while (atual()) await atual();
    await t.parar();
  };

  before(async () => {
    AMBIENTE.resendChave = 'chave-ficticia';
    AMBIENTE.emailRemetente = 'Dione CRM <avisos@teste.local>';
    AMBIENTE.painelUrl = 'https://painel.teste.local/Leads';
    globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
      assert.equal(new URL(String(url)).hostname, 'api.resend.com', 'nenhuma outra chamada externa');
      emails.push({ ...JSON.parse(String(init!.body)), chave: (init!.headers as Record<string, string>)['Idempotency-Key'] });
      return new Response(JSON.stringify({ id: `email-${emails.length}` }));
    }) as typeof fetch;
    usuario.id = (await criarAdmin({ nome: 'Admin Teste', email: 'admin.conexao@teste.local' }, null)).usuario.id;
    lia = (await criarCorretor({ nome: 'Lia Fictícia', email: 'lia.conexao@teste.local' }, null)).corretor.id;
    outra = (await criarCorretor({ nome: 'Outra Fictícia', email: 'outra.conexao@teste.local' }, null)).corretor.id;
    usarWhatsappFalso(w);
    conexoesWhatsapp.ganchos = GANCHOS;
    conexoesWhatsapp.iniciar();
  });
  beforeEach(async () => {
    for (const id of [lia, outra]) if (await db.conexaoWhatsapp.findUnique({ where: { corretorId: id } })) await desconectarWhatsapp(id, usuario);
    Object.assign(w, { enviadas: [], resposta: 'ok', semRede: false, sockets: [], desvinculados: 0 });
    emails.length = 0;
    await db.tarefaFila.deleteMany({ where: { fila: FILA_EMAILS } });
  });
  after(async () => {
    await conexoesWhatsapp.encerrar();
    globalThis.fetch = fetchReal;
    await disconnectPrisma();
  });

  it('QR Code: mostra o código, conclui o pareamento e guarda número, nome e horário', async () => {
    assert.equal(await estado(), 'NAO_CONFIGURADO');
    const s = await parearWhatsapp(lia, 'qr', null, usuario);
    assert.match(s.pareamento!.qr!, /^qr-de-teste/);
    assert.equal(s.modo, 'TESTE', 'conectar não liga o modo produção');
    await w.atual.aceitar(NUMERO);
    await esperar('conectar', async () => (await estado()) === 'CONECTADO');
    const d = await situacaoWhatsapp(lia);
    assert.deepEqual([d.numero, d.nome, d.pareamento, d.vinculado], [NUMERO, 'Conta de Teste', null, true]);
    assert.ok(d.conectadaEm && d.ultimaConexaoEm);
    assert.equal(d.estado, 'CONECTADO', 'o indicador do painel acompanha');
    await esperar('provedor', async () => (await provedorEscolhido(lia)) === 'baileys');
    await assert.rejects(parearWhatsapp(lia, 'qr', null, usuario), /já está conectado/);
  });

  it('código de 8 caracteres: pedido com o número informado', async () => {
    const s = await parearWhatsapp(lia, 'codigo', NUMERO, usuario);
    assert.deepEqual([s.pareamento!.codigo, s.pareamento!.qr, w.atual.pediuCodigo], ['ABCD1234', null, NUMERO.slice(1)]);
    await w.atual.aceitar(NUMERO);
    await esperar('conectar', async () => (await estado()) === 'CONECTADO');
  });

  it('QR recusado ou vencido: nada fica guardado e dá para tentar de novo', async () => {
    await parearWhatsapp(lia, 'qr', null, usuario);
    w.atual.cair(408);
    await esperar('desistir', async () => !!(await situacaoWhatsapp(lia)).erroPareamento);
    assert.equal(await db.sessaoWhatsapp.count({ where: { corretorId: lia } }), 0);
    await conectar();
  });

  it('sessão cifrada no banco, sem telefone à mostra, e presa à corretora', async () => {
    await conectar();
    const linhas = await db.sessaoWhatsapp.findMany({ where: { corretorId: lia } });
    assert.ok(linhas.length >= 2);
    const tudo = linhas.map((l) => `${l.chave} ${Buffer.from(l.valor).toString('latin1')}`).join('\n');
    for (const segredo of ['chave-privada-ficticia', 'sessao-ficticia', NUMERO.slice(1)]) assert.ok(!tudo.includes(segredo), segredo);
    const creds = linhas.find((l) => l.chave === 'creds')!;
    await db.conexaoWhatsapp.createMany({ data: [{ corretorId: outra }], skipDuplicates: true });
    await db.sessaoWhatsapp.create({ data: { corretorId: outra, chave: 'creds', valor: creds.valor } });
    await assert.rejects(sessaoSalva(outra), ChaveDeCifraDiferente, 'a sessão de uma corretora não abre em outra');
  });

  it('reinício do servidor: reconecta com a mesma sessão, sem novo QR, e sem alerta', async () => {
    const outroBanco = new WhatsappFalso();
    await conectar(outra, '+5571988880002');
    const antes = new ConexoesWhatsapp(outroBanco.fabrica, 'servidor-1', TEMPOS_RAPIDOS);
    await conexoesWhatsapp.encerrar(); // SIGTERM do servidor atual
    assert.equal((await linha(outra)).estado, 'RECONECTANDO');
    antes.iniciar();
    await esperar('reconectar', async () => (await linha(outra)).estado === 'CONECTADO');
    assert.equal(outroBanco.qrs, 0);
    assert.equal(antes.conectado(outra), true);
    // Dois servidores no ar (deploy): só um segura a conexão.
    const segundo = new WhatsappFalso();
    const depois = new ConexoesWhatsapp(segundo.fabrica, 'servidor-2', TEMPOS_RAPIDOS);
    depois.iniciar();
    await new Promise((ok) => setTimeout(ok, 500));
    assert.equal(segundo.sockets.length, 0);
    await antes.encerrar();
    await esperar('o segundo assumir', () => depois.conectado(outra));
    await depois.encerrar();
    conexoesWhatsapp.iniciar();
    await esperar('voltar', async () => conexoesWhatsapp.conectado(outra) && (await linha(outra)).estado === 'CONECTADO');
    await verificarQuedas(new Date(Date.now() + min(2)));
    assert.equal(await db.tarefaFila.count({ where: { fila: FILA_EMAILS } }), 0);
  });

  it('queda de rede: reconecta sozinho; a de uma corretora não mexe na outra', async () => {
    await conectar();
    await conectar(outra, '+5571988880002');
    const [daLia] = w.sockets.filter((s) => s.conectado);
    w.semRede = true;
    daLia.cair(428);
    await esperar('reconectando', async () => (await estado()) === 'RECONECTANDO');
    assert.match((await linha()).motivo!, /interrompida/);
    assert.equal(await estado(outra), 'CONECTADO');
    w.semRede = false;
    await esperar('voltar', async () => (await estado()) === 'CONECTADO');
    assert.ok(await db.atividade.count({ where: { corretorId: lia, tipo: 'WHATSAPP_QUEDA' } }));
    assert.ok(await db.ocorrencia.count({ where: { corretorId: lia, categoria: 'WHATSAPP' } }));
  });

  it('aparelho removido no celular: apaga a sessão e pede nova conexão', async () => {
    await conectar();
    w.atual.cair(401);
    await esperar('desconectar', async () => (await estado()) === 'DESCONECTADO');
    const l = await linha();
    assert.equal(l.ativa, false);
    assert.match(l.motivo!, /desvinculado no celular/);
    assert.equal(await db.sessaoWhatsapp.count({ where: { corretorId: lia } }), 0);
    const n = w.sockets.length;
    await new Promise((ok) => setTimeout(ok, 400));
    assert.equal(w.sockets.length, n, 'não fica insistindo');
  });

  it('alerta depois de 2 minutos, uma vez só, para a corretora e o administrador; e aviso quando volta', async () => {
    await conectar();
    w.semRede = true;
    w.atual.cair(428);
    await esperar('reconectando', async () => (await estado()) === 'RECONECTANDO');
    const inicio = (await linha()).desconectadaEm!;
    await verificarQuedas(new Date(inicio.getTime() + min(2) - 1_000));
    assert.equal(await estado(), 'RECONECTANDO');
    assert.equal(await db.tarefaFila.count({ where: { fila: FILA_EMAILS } }), 0, 'antes de 2 minutos não avisa');

    await Promise.all([1, 2, 3].map((x) => verificarQuedas(new Date(inicio.getTime() + min(2) + x)))); // vários servidores
    await verificarQuedas(new Date(inicio.getTime() + min(30)));
    assert.equal(await estado(), 'DESCONECTADO');
    await entregarEmails();
    assert.deepEqual(emails.map((e) => e.to[0]).sort(), ['admin.conexao@teste.local', 'lia.conexao@teste.local']);
    const dela = emails.find((e) => e.to[0] === 'lia.conexao@teste.local')!;
    assert.equal(dela.subject, '⚠️ Seu WhatsApp foi desconectado');
    assert.match(dela.text, /^Olá, Lia!/);
    assert.match(dela.text, /foi desconectado do sistema em \d{2}\/\d{2}\/\d{4}, às \d{2}:\d{2}\./);
    assert.match(dela.text, /Reconectar meu WhatsApp: https:\/\/painel\.teste\.local\/Leads\/whatsapp\n/);
    assert.ok(emails.find((e) => e.to[0] === 'admin.conexao@teste.local')!.text.includes(`/ver-como/${lia}/whatsapp`));
    assert.equal(new Set(emails.map((e) => e.chave)).size, 2);

    // Continua tentando por trás e, ao voltar e ficar estável, avisa uma vez.
    emails.length = 0;
    w.semRede = false;
    await esperar('voltar', async () => (await linha()).estado === 'CONECTADO');
    await verificarQuedas();
    assert.ok((await linha()).alertaEm, 'ainda não ficou um minuto no ar');
    await db.conexaoWhatsapp.update({ where: { corretorId: lia }, data: { conectadaEm: new Date(Date.now() - min(1) - 1_000) } });
    await Promise.all([verificarQuedas(), verificarQuedas()]);
    await entregarEmails();
    assert.deepEqual(emails.map((e) => e.subject).sort(), ['✅ O WhatsApp de Lia Fictícia voltou a funcionar', '✅ Seu WhatsApp foi reconectado']);
    const l = await linha();
    assert.deepEqual([l.alertaEm, l.desconectadaEm], [null, null]);
  });

  it('queda curta, sem alerta: volta em silêncio. Desconectar pelo painel também não gera alerta', async () => {
    await conectar();
    w.atual.cair(503);
    await esperar('cair e voltar', async () => {
      const l = await linha(); // uma leitura só: duas misturariam o antes e o depois da queda
      return l.estado === 'CONECTADO' && !!l.desconectadaEm;
    });
    await db.conexaoWhatsapp.update({ where: { corretorId: lia }, data: { conectadaEm: new Date(Date.now() - min(2)) } });
    await verificarQuedas();
    assert.equal((await linha()).desconectadaEm, null);
    const r = await desconectarWhatsapp(lia, usuario);
    assert.deepEqual([r.conexao, r.numero, r.aviso, w.desvinculados], ['NAO_CONFIGURADO', null, null, 1]);
    assert.equal(await db.sessaoWhatsapp.count({ where: { corretorId: lia } }), 0);
    await verificarQuedas(new Date(Date.now() + min(60)));
    assert.equal(await db.tarefaFila.count({ where: { fila: FILA_EMAILS } }), 0);
  });

  it('biblioteca real, sem rede: a sessão vai e volta do banco idêntica e segredos de mensagens não são guardados', async () => {
    const L = await carregarBaileys();
    await db.conexaoWhatsapp.createMany({ data: [{ corretorId: lia }], skipDuplicates: true });
    const armazem = abrirArmazem(lia);
    const a = await estadoDaSessao(L, { armazem });
    a.creds.me = { id: '5571988880001:7@s.whatsapp.net', name: 'Lia' };
    await a.salvarCreds();
    await a.keys.set({ 'pre-key': { '1': { public: Buffer.from('publica'), private: Buffer.from('privada') } }, session: { '5571988880001.0': Buffer.from('sessao') } });
    const b = await estadoDaSessao(L, { armazem });
    assert.deepEqual(b.creds.noiseKey, a.creds.noiseKey);
    assert.deepEqual(b.creds.signedPreKey, a.creds.signedPreKey);
    assert.deepEqual([b.creds.registrationId, b.creds.me], [a.creds.registrationId, a.creds.me]);
    const chave = (await b.keys.get('pre-key', ['1', '2']))['1'];
    assert.equal(Buffer.from(chave.private).toString(), 'privada');
    await b.keys.set({ 'pre-key': { '1': null } });
    assert.deepEqual(await b.keys.get('pre-key', ['1']), {});
    const n = await db.sessaoWhatsapp.count({ where: { corretorId: lia } });
    await b.keys.set({ 'message-secret': { x: Buffer.from('nao-guardar') } } as never);
    assert.equal(await db.sessaoWhatsapp.count({ where: { corretorId: lia } }), n);
  });
});
