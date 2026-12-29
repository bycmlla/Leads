import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { destinoAposEntrar } from '@/auth/destino';
import { ApiError, BackendOfflineError } from './client';
import { demoApi } from './demo/demoApi';
import { ACESSOS_DEMO, ID_CORRETORA } from './demo/seed';
import { httpApi, tokenStore } from './http';

const entrar = async (papel: 'ADMIN' | 'CORRETOR') => {
  const a = ACESSOS_DEMO.find((x) => x.papel === papel)!;
  return (await demoApi.login(a.email, a.senha, papel)).usuario;
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.dispatchEvent(new StorageEvent('storage', { key: 'dione-demo-estado' }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('modo demonstração', () => {
  it('Dione Menezes é a única corretora inicial e possui login e senha próprios', async () => {
    const u = await entrar('CORRETOR');
    expect(u.nome).toBe('Dione Menezes');
    expect(u.corretorId).toBe(ID_CORRETORA);
    await demoApi.logout();
    await entrar('ADMIN');
    expect((await demoApi.corretores()).map((c) => c.nome)).toEqual(['Dione Menezes']);
    await demoApi.logout();
    await expect(demoApi.login('rafael@demo.dione', 'demo')).rejects.toMatchObject({ status: 401 });
    await expect(demoApi.me()).rejects.toMatchObject({ status: 401 });
  });

  it('cada portal aceita somente seu perfil e não abre sessão ao recusar as credenciais', async () => {
    const [corretora, admin] = ACESSOS_DEMO;
    await expect(demoApi.login(admin.email, admin.senha)).rejects.toMatchObject({ status: 401 });
    await expect(demoApi.login(corretora.email, corretora.senha, 'ADMIN')).rejects.toMatchObject({ status: 401 });
    await expect(demoApi.login(corretora.email, 'incorreta')).rejects.toMatchObject({ status: 401 });
    await expect(demoApi.me()).rejects.toMatchObject({ status: 401 });
  });

  it('cadastro de outro corretor continua criando uma operação pausada e um acesso separado', async () => {
    await entrar('ADMIN');
    const { corretor, senhaInicial } = await demoApi.criarCorretor({ nome: 'Ana Teste', email: 'ana@demo.dione' });
    const op = await demoApi.automacoes(corretor.id);
    expect(op.operacaoAtiva).toBe(false);
    expect(op.automacoes.every((a) => !a.habilitada)).toBe(true);
    await demoApi.logout();
    const sessao = await demoApi.login('ana@demo.dione', senhaInicial);
    expect(sessao.usuario.corretorId).toBe(corretor.id);
    await expect(demoApi.statusOperacao(ID_CORRETORA)).rejects.toMatchObject({ status: 403 });
  });

  it('nunca usa a rede', async () => {
    const rede = vi.fn();
    vi.stubGlobal('fetch', rede);
    await entrar('ADMIN');
    await demoApi.automacoes(ID_CORRETORA);
    await demoApi.comandoPortal(ID_CORRETORA, 'reconectar');
    await demoApi.mensagemTesteWhatsapp(ID_CORRETORA, '+5571999990000');
    expect(rede).not.toHaveBeenCalled();
  });

  it('corretora não executa comandos administrativos nem vê dados de outro corretor', async () => {
    await entrar('CORRETOR');
    await expect(demoApi.configurarAutomacao(ID_CORRETORA, 'envio_whatsapp' as never, false)).rejects.toMatchObject({ status: 403 });
    await expect(demoApi.comandoOperacao(ID_CORRETORA, 'stop')).rejects.toMatchObject({ status: 403 });
    await expect(demoApi.simularNovoLead()).rejects.toMatchObject({ status: 403 });
    await expect(demoApi.statusOperacao('outro-corretor')).rejects.toMatchObject({ status: 403 });
  });

  it('simulação cria o lead sem usar a rede e restaurar volta aos dados iniciais', async () => {
    const rede = vi.fn();
    vi.stubGlobal('fetch', rede);
    await entrar('ADMIN');
    const total = async () => (await demoApi.leads({ corretorId: ID_CORRETORA })).total;
    const antes = await total();
    const etapas: number[] = [];
    await demoApi.simularNovoLead((n) => etapas.push(n));
    expect(etapas).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(await total()).toBe(antes + 1);
    await demoApi.restaurar();
    await entrar('ADMIN');
    expect(await total()).toBe(antes);
    expect(rede).not.toHaveBeenCalled();
  }, 20_000);

  it('o botão da ficha envia ao cliente pelo WhatsApp conectado, uma vez, também no modo de teste', async () => {
    await entrar('CORRETOR');
    const { itens } = await demoApi.leads({ corretorId: ID_CORRETORA, porPagina: 500 });
    const l = itens.find((x) => x.statusMensagem === 'PREPARADA' && !x.descarte)!;
    await demoApi.enviarMensagemLead(l.id);
    expect((await demoApi.lead(l.id)).mensagem!.status).toBe('ENVIADA');
    await expect(demoApi.enviarMensagemLead(l.id)).rejects.toMatchObject({ status: 409 });
    const descartado = itens.find((x) => x.statusMensagem === 'PREPARADA' && x.descarte)!;
    await expect(demoApi.enviarMensagemLead(descartado.id)).rejects.toMatchObject({ status: 409 });
    const falhou = itens.find((x) => x.statusMensagem === 'FALHOU')!;
    await demoApi.desconectarWhatsapp();
    await expect(demoApi.enviarMensagemLead(falhou.id)).rejects.toThrow(/não está conectado/);
  }, 20_000);

  it('"Já enviei" registra o envio da corretora uma vez', async () => {
    await entrar('CORRETOR');
    const l = (await demoApi.leads({ corretorId: ID_CORRETORA, porPagina: 500 })).itens.find((x) => x.statusMensagem === 'PREPARADA')!;
    const d = await demoApi.confirmarEnvioMensagem(l.id);
    expect([d.mensagem!.status, d.statusMensagem]).toEqual(['ENVIADA', 'ENVIADA']);
    await expect(demoApi.confirmarEnvioMensagem(l.id)).rejects.toMatchObject({ status: 409 });
  });

  it('WhatsApp: a corretora desconecta e conecta pelo QR Code; o teste de envio é só do administrador', async () => {
    const rede = vi.fn();
    vi.stubGlobal('fetch', rede);
    await entrar('CORRETOR');
    const inicial = await demoApi.whatsapp();
    expect([inicial.estado, inicial.modo, inicial.limiteDiario]).toEqual(['CONECTADO', 'TESTE', 10]);
    await expect(demoApi.parearWhatsapp({ modo: 'qr' })).rejects.toMatchObject({ status: 409 });
    expect((await demoApi.desconectarWhatsapp()).estado).toBe('NAO_CONFIGURADO');
    expect((await demoApi.parearWhatsapp({ modo: 'codigo', telefone: '+5571988880000' })).pareamento?.codigo).toHaveLength(8);
    await vi.waitFor(async () => expect((await demoApi.whatsapp()).estado).toBe('CONECTADO'), { timeout: 9_000, interval: 300 });
    await expect(demoApi.previaTesteWhatsapp()).rejects.toMatchObject({ status: 403 });
    await expect(demoApi.enviarTesteWhatsapp('qualquer')).rejects.toMatchObject({ status: 403 });
    await expect(demoApi.definirModoWhatsapp(ID_CORRETORA, { modo: 'PRODUCAO', consentimento: true })).rejects.toMatchObject({ status: 403 });
    await expect(demoApi.sincronizarImagens()).rejects.toMatchObject({ status: 403 });
    await entrar('ADMIN');
    const p = await demoApi.previaTesteWhatsapp(ID_CORRETORA);
    const aceito = (await demoApi.leads({ corretorId: ID_CORRETORA, porPagina: 500 })).itens.find((l) => l.mdvop === p.referencia!.mdvop)!;
    expect(p.destinatario).toBe(inicial.numeroTeste);
    for (const pessoal of [aceito.nome!, aceito.telefone!]) expect(JSON.stringify({ ...p, cliente: null })).not.toContain(pessoal);
    expect(p.cliente).toMatchObject({ leadId: aceito.id, nome: aceito.nome, telefone: aceito.telefone });
    await expect(demoApi.enviarTesteWhatsapp('outra', ID_CORRETORA)).rejects.toMatchObject({ status: 409 });
    expect((await demoApi.enviarTesteWhatsapp(p.assinatura, ID_CORRETORA)).ok).toBe(true);
    await demoApi.desconectarWhatsapp(ID_CORRETORA);
    expect((await demoApi.previaTesteWhatsapp(ID_CORRETORA)).pronto).toBe(false);
    expect(rede).not.toHaveBeenCalled();
  }, 20_000);

  it('mensagem padrão: só o administrador vê e edita', async () => {
    await entrar('CORRETOR');
    await expect(demoApi.modelos(ID_CORRETORA)).rejects.toMatchObject({ status: 403 });
    await entrar('ADMIN');
    const padrao = (await demoApi.modelos(ID_CORRETORA)).find((m) => m.escopo === 'PADRAO')!;
    const ctx = { empreendimentoId: 'emp-beach-class-bahia', nomeCliente: 'Mariana Souza', segundaMensagem: padrao.segundaMensagem };
    const p = await demoApi.previaModelo(ID_CORRETORA, padrao.corpo, ctx);
    expect([p.faltando, p.faltandoSegunda]).toEqual([[], []]);
    expect(p.texto).toMatch(
      /^Olá, Mariana! (Bom dia|Boa tarde|Boa noite), tudo bem\? 😊\n\nSou Dione Menezes, do comercial da Construtora Moura Dubeux\.\n\nRecebi seu cadastro de interesse no Beach Class Bahia e estou entrando em contato para te passar mais informações sobre o empreendimento\.\n\n🏢 .+$/,
    );
    expect(p.segunda).toMatch(/^Confira mais detalhes do empreendimento 👇\n\nhttps:\S+$/);
    expect((await demoApi.previaModelo(ID_CORRETORA, padrao.corpo, { ...ctx, segundaMensagem: null })).segunda).toBeNull();
    // As duas são editadas separadamente: mudar só a segunda já é uma nova versão do modelo aprovado.
    const { id, versao: _v, edicao: _e, atualizadoEm: _a, empreendimentoNome: _n, ...dados } = padrao;
    const salvo = await demoApi.salvarModelo(ID_CORRETORA, { ...dados, segundaMensagem: 'Veja aqui: {link_empreendimento}' }, id);
    expect([salvo.corpo, salvo.segundaMensagem, salvo.edicao?.corpo, salvo.edicao?.segundaMensagem]).toEqual([padrao.corpo, padrao.segundaMensagem, padrao.corpo, 'Veja aqui: {link_empreendimento}']);
  });

  it('enviar pela ficha: a apresentação e o link entram na conversa, nessa ordem, como um contato só', async () => {
    await entrar('CORRETOR');
    const { itens } = await demoApi.leads({ pagina: 1, porPagina: 100 });
    const l = itens.find((x) => x.statusMensagem === 'PREPARADA' && !x.descarte)!;
    const antes = (await demoApi.whatsapp()).enviadasHoje;
    const pronta = (await demoApi.lead(l.id)).mensagem!;
    expect(pronta.segunda).toMatchObject({ status: 'PREPARADA', enviadaEm: null });
    await demoApi.enviarMensagemLead(l.id);
    const ficha = await demoApi.lead(l.id);
    expect(ficha.conversa.map((m) => m.texto)).toEqual([pronta.texto, pronta.segunda!.texto]);
    expect(ficha.mensagem!.segunda!.enviadaEm).toBeTruthy();
    expect((await demoApi.whatsapp()).enviadasHoje).toBe(antes + 1);
  });

  it('leads aceitos hoje: o descartado traz o motivo para a lista do painel', async () => {
    vi.setSystemTime('2026-12-15T15:00:00Z'); // meio-dia na Bahia: à noite o dia em UTC já é o seguinte
    await entrar('CORRETOR');
    const dia = new Date().toISOString().slice(0, 10);
    const { leadsAceitosHoje } = await demoApi.dashboard({ inicio: dia, fim: dia });
    expect(leadsAceitosHoje.find((l) => l.descarte)?.descarte).toMatchObject({ motivo: 'Contatos inválidos' });
    expect(leadsAceitosHoje.some((l) => !l.descarte)).toBe(true);
  });

  it('ficha do lead: a mensagem pronta mostra as duas imagens e o texto; sem imagens, diz por quê', async () => {
    await entrar('CORRETOR');
    const { itens } = await demoApi.leads({ pagina: 1, porPagina: 100 });
    const fichas = await Promise.all(itens.map((l) => demoApi.lead(l.id)));
    const pronta = fichas.find((l) => l.statusMensagem === 'PREPARADA')!;
    expect(pronta.mensagem!.imagens).toHaveLength(2);
    expect(pronta.mensagem!.avisoImagens).toBeNull();
    expect(fichas.find((l) => l.empreendimentoNome === 'Poème Horto')!.mensagem).toMatchObject({ imagens: [], avisoImagens: expect.stringContaining('ainda não tem imagens') });
    expect(fichas.find((l) => l.conversa.length && l.empreendimentoNome === 'Mood Sol Bahia')!.conversa[0].imagens).toHaveLength(2);
  });

  it('imagens: sincronizar não repete e a escolha manual permanece', async () => {
    await entrar('ADMIN');
    expect((await demoApi.imagensCloudinary()).resumo.NOVA).toBe(3);
    await demoApi.sincronizarImagens();
    expect((await demoApi.sincronizarImagens()).resumo).toMatchObject({ NOVA: 0, ASSOCIADA: 3, PENDENTE: 1 });
    const alvo = (await demoApi.opcoesEmpreendimentos())[0]!;
    const r = await demoApi.associarImagem('empreendimentos/mirante-01', alvo.id);
    expect(r.itens.find((i) => i.arquivo === 'mirante-01')!.empreendimento!.id).toBe(alvo.id);
  });

  it('lead descartado no portal: aparece com o motivo, no próprio filtro e fora das etapas', async () => {
    await entrar('CORRETOR');
    const { itens } = await demoApi.leads({ etapa: 'DESCARTADO', porPagina: 100 });
    expect(itens.map((l) => l.descarte?.motivo).sort()).toEqual(['Contatos inválidos', 'Sem intenção de compra']);
    const daEtapa = await demoApi.leads({ etapa: itens[0].etapa, porPagina: 100 });
    expect(daEtapa.itens.some((l) => l.descarte)).toBe(false);
    expect((await demoApi.leads({ porPagina: 100 })).itens.filter((l) => l.descarte)).toHaveLength(2);
  });

  it('logout da corretora não interrompe as automações', async () => {
    await entrar('CORRETOR');
    const antes = await demoApi.statusOperacao();
    await demoApi.logout();
    await entrar('CORRETOR');
    expect((await demoApi.statusOperacao()).situacao).toBe(antes.situacao);
  });
});

describe('depois do login', () => {
  it('volta à tela que pediu o acesso, só se ela for do mesmo perfil', () => {
    expect(destinoAposEntrar('CORRETOR', { de: '/whatsapp' })).toBe('/whatsapp');
    expect(destinoAposEntrar('ADMIN', { de: '/ver-como/abc/whatsapp' })).toBe('/ver-como/abc/whatsapp');
    expect(destinoAposEntrar('ADMIN', { de: '/whatsapp' })).toBe('/admin');
    expect(destinoAposEntrar('CORRETOR', { de: '/admin/conexoes' })).toBe('/');
    for (const de of ['//outro.site', 'https://outro.site', '/login', '/admin/login', undefined]) expect(destinoAposEntrar('CORRETOR', { de })).toBe('/');
    expect(destinoAposEntrar('ADMIN', null)).toBe('/admin');
  });
});

describe('modo real', () => {
  it('envia o perfil do portal junto das credenciais', async () => {
    const rede = vi.fn().mockResolvedValue(new Response(JSON.stringify({ token: 'token-admin', usuario: { papel: 'ADMIN' } }), { status: 200 }));
    vi.stubGlobal('fetch', rede);
    await httpApi.login('admin@teste.local', 'senha', 'ADMIN');
    expect(JSON.parse(rede.mock.calls[0][1].body)).toEqual({ email: 'admin@teste.local', senha: 'senha', papel: 'ADMIN' });
  });

  it('backend fora do ar gera erro explícito, nunca dados fictícios', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(httpApi.me()).rejects.toBeInstanceOf(BackendOfflineError);
    await expect(httpApi.leads({})).rejects.toBeInstanceOf(BackendOfflineError);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 502 })));
    await expect(httpApi.dashboard('7d' as never)).rejects.toBeInstanceOf(BackendOfflineError);
  });

  it('503 com o motivo do servidor mostra o motivo; sem ele, é o backend fora do ar', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ erro: 'O banco precisa da atualização.', codigo: 'BANCO_DESATUALIZADO' }), { status: 503 })));
    const e = await httpApi.parearWhatsapp({ modo: 'qr' }).catch((x: unknown) => x);
    expect(e).not.toBeInstanceOf(BackendOfflineError);
    expect(e).toMatchObject({ message: 'O banco precisa da atualização.', status: 503, codigo: 'BANCO_DESATUALIZADO' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Service Unavailable</html>', { status: 503 })));
    await expect(httpApi.me()).rejects.toBeInstanceOf(BackendOfflineError);
  });

  it('401 descarta o token e repassa a mensagem do servidor', async () => {
    tokenStore.set('x');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ erro: 'Entre para continuar.' }), { status: 401 })));
    const e = await httpApi.me().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).message).toBe('Entre para continuar.');
    expect(tokenStore.get()).toBeNull();
  });
});
