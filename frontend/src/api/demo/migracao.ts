import { ACESSOS_DEMO, type DemoEstado, ID_CORRETORA, VERSAO_DEMO } from './seed';

/** Atualiza o cenário antigo sem apagar clientes, configurações ou senhas já alteradas. */
export function migrarEstadoDemo(e: DemoEstado): DemoEstado | null {
  if (e.versao === VERSAO_DEMO) return e;
  if (e.versao !== 4) return null;

  const rafaelId = 'demo-corretor-rafael';
  const dione = ACESSOS_DEMO[0];
  e.corretores = e.corretores.filter((c) => c.id !== rafaelId);
  e.usuarios = e.usuarios.filter((u) => u.corretorId !== rafaelId);
  for (const c of e.corretores) {
    if (c.id !== ID_CORRETORA) continue;
    if (c.nome === 'Dione') c.nome = dione.nome;
    if (c.email === 'corretora@demo.dione') c.email = dione.email;
  }
  for (const u of e.usuarios) {
    if (u.corretorId !== ID_CORRETORA) continue;
    if (u.nome === 'Dione') u.nome = dione.nome;
    if (u.email === 'corretora@demo.dione') u.email = dione.email;
    if (u.senha === 'demo') u.senha = dione.senha;
  }
  // Os clientes fictícios passam a integrar a carteira da Dione.
  for (const l of e.leads) {
    if (l.corretorId !== rafaelId) continue;
    l.corretorId = ID_CORRETORA;
  }
  e.atividades = e.atividades.filter((a) => a.corretorId !== rafaelId);
  e.logs = e.logs.filter((l) => l.corretorNome !== 'Rafael Menezes');
  for (const l of e.logs) if (l.corretorNome === 'Dione') l.corretorNome = dione.nome;
  delete e.operacoes[rafaelId];
  delete e.modelos[rafaelId];
  delete e.notificacoes['demo-usuario-rafael'];
  e.versao = VERSAO_DEMO;
  return e;
}
