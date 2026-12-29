import { describe, expect, it } from 'vitest';
import { migrarEstadoDemo } from './migracao';
import { ACESSOS_DEMO, gerarEstadoDemo, ID_CORRETORA, MODELOS_ANTERIORES, VERSAO_DEMO } from './seed';

describe('atualização da demonstração existente', () => {
  it('remove Rafael, preserva clientes e configurações e atualiza o acesso inicial da Dione', () => {
    const e = gerarEstadoDemo();
    e.versao = 4;
    const rafaelId = 'demo-corretor-rafael';
    e.corretores.push({ ...e.corretores[0], id: rafaelId, nome: 'Rafael Menezes', email: 'rafael@demo.dione' });
    const u = e.usuarios.find((x) => x.corretorId === ID_CORRETORA)!;
    Object.assign(u, { nome: 'Dione', email: 'corretora@demo.dione', senha: 'demo' });
    e.corretores[0].nome = 'Dione';
    e.corretores[0].email = u.email;
    e.usuarios.push({ ...u, id: 'demo-usuario-rafael', corretorId: rafaelId });
    e.leads[0].corretorId = rafaelId;
    e.leads[1].observacoes = 'Anotação que precisa ser preservada';
    e.operacoes[ID_CORRETORA].operacaoAtiva = false;
    e.operacoes[rafaelId] = structuredClone(e.operacoes[ID_CORRETORA]);
    e.modelos[rafaelId] = [];
    e.notificacoes['demo-usuario-rafael'] = [];
    e.atividades.push({ ...e.atividades[0], corretorId: rafaelId });
    e.logs.push({ ...e.logs[0], corretorNome: 'Rafael Menezes' });

    expect(migrarEstadoDemo(e)).toBe(e);
    expect(e.versao).toBe(VERSAO_DEMO);
    expect(e.corretores.map((c) => c.nome)).toEqual(['Dione Menezes']);
    expect(u).toMatchObject(ACESSOS_DEMO[0]);
    expect(e.usuarios.some((x) => x.corretorId === rafaelId)).toBe(false);
    expect(e.leads).toHaveLength(40);
    expect(e.leads.every((l) => l.corretorId === ID_CORRETORA)).toBe(true);
    expect(e.leads[1].observacoes).toBe('Anotação que precisa ser preservada');
    expect(e.operacoes[ID_CORRETORA].operacaoAtiva).toBe(false);
    expect(e.operacoes[rafaelId]).toBeUndefined();
    expect(e.modelos[rafaelId]).toBeUndefined();
    expect(e.notificacoes['demo-usuario-rafael']).toBeUndefined();
    expect(e.atividades.some((a) => a.corretorId === rafaelId)).toBe(false);
    expect(e.logs.some((l) => l.corretorNome === 'Rafael Menezes')).toBe(false);
  });

  it('versão 5: acrescenta conversa, respostas e o registro no GO CRM sem trocar textos editados', () => {
    const e = gerarEstadoDemo();
    e.versao = 5;
    const enviado = e.leads.find((l) => l.mensagem?.enviadaEm)!;
    for (const l of e.leads) {
      delete (l as Partial<typeof l>).conversa;
      delete (l as Partial<typeof l>).respostas;
    }
    const op = e.operacoes[ID_CORRETORA];
    op.automacoes = op.automacoes.filter((a) => a.chave !== 'registro_portal');
    op.automacoes[0].habilitada = false;
    const [padrao, generica] = e.modelos[ID_CORRETORA];
    padrao.corpo = MODELOS_ANTERIORES[0][0];
    delete padrao.segundaMensagem;
    generica.corpo = 'Texto escrito pela equipe';

    expect(migrarEstadoDemo(e)?.versao).toBe(VERSAO_DEMO);
    expect(enviado.conversa).toEqual([expect.objectContaining({ direcao: 'SAIDA', texto: enviado.mensagem!.texto })]);
    expect(e.leads.every((l) => l.respostas === 0)).toBe(true);
    expect(op.automacoes.map((a) => a.chave)).toContain('registro_portal');
    expect(op.automacoes[0].habilitada).toBe(false);
    expect(padrao).toMatchObject({ corpo: expect.stringContaining('do comercial da Construtora Moura Dubeux.'), segundaMensagem: 'Confira mais detalhes do empreendimento 👇\n\n{link_empreendimento}' });
    expect(generica.corpo).toBe('Texto escrito pela equipe');
    expect(generica.segundaMensagem ?? null).toBeNull();
  });

  it('preserva e-mail e senha personalizados e não altera dados já atualizados', () => {
    const e = gerarEstadoDemo();
    e.versao = 4;
    const u = e.usuarios.find((x) => x.corretorId === ID_CORRETORA)!;
    u.email = 'dione@exemplo.com';
    u.senha = 'SenhaPersonalizada!';
    migrarEstadoDemo(e);
    expect(u.email).toBe('dione@exemplo.com');
    expect(u.senha).toBe('SenhaPersonalizada!');
    const atualizado = structuredClone(e);
    expect(migrarEstadoDemo(e)).toEqual(atualizado);
  });
});
