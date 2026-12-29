import { ACESSOS_DEMO, automacoesIniciais, type DemoEstado, ID_CORRETORA, linkDemo, MODELOS_ANTERIORES, VERSAO_DEMO } from './seed';

/** Atualiza o cenário antigo sem apagar clientes, configurações ou senhas já alteradas. */
export function migrarEstadoDemo(e: DemoEstado): DemoEstado | null {
  if (e.versao === VERSAO_DEMO) return e;
  if (![4, 5, 6, 7].includes(e.versao)) return null;
  if (e.versao === 4) unificarCorretora(e);
  acrescentarAtendimento(e);
  e.versao = VERSAO_DEMO;
  return e;
}

/** 5 → 8: conversa e respostas do cliente, registro no GO CRM, imagem e link dos empreendimentos e os textos atuais dos modelos, em duas mensagens. */
function acrescentarAtendimento(e: DemoEstado) {
  for (const l of e.leads) {
    l.conversa ??= l.mensagem?.enviadaEm ? [{ id: `${l.id}-s`, direcao: 'SAIDA', texto: l.mensagem.texto, status: l.mensagem.status, em: l.mensagem.enviadaEm }] : [];
    l.respostas ??= l.conversa.filter((m) => m.direcao === 'ENTRADA').length;
  }
  for (const x of e.empreendimentos) {
    x.temImagem ??= false;
    if (x.status === 'APROVADO') x.linkSite ??= linkDemo(x.id);
  }
  const novas = automacoesIniciais(false, new Date());
  for (const op of Object.values(e.operacoes)) op.automacoes = novas.map((n) => op.automacoes.find((a) => a.chave === n.chave) ?? n);
  for (const m of Object.values(e.modelos).flat()) {
    const novo = MODELOS_ANTERIORES.find(([anterior]) => anterior === m.corpo);
    if (novo) [, m.corpo, m.segundaMensagem] = novo;
  }
}

/** 4 → 5: a Dione passa a ser a única corretora. */
function unificarCorretora(e: DemoEstado) {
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
}
