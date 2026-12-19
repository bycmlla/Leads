import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
afterEach(() => vi.unstubAllGlobals());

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

  it('logout da corretora não interrompe as automações', async () => {
    await entrar('CORRETOR');
    const antes = await demoApi.statusOperacao();
    await demoApi.logout();
    await entrar('CORRETOR');
    expect((await demoApi.statusOperacao()).situacao).toBe(antes.situacao);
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

  it('401 descarta o token e repassa a mensagem do servidor', async () => {
    tokenStore.set('x');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ erro: 'Entre para continuar.' }), { status: 401 })));
    const e = await httpApi.me().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).message).toBe('Entre para continuar.');
    expect(tokenStore.get()).toBeNull();
  });
});
