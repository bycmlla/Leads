/**
 * Cliente da API REST real. Nunca recorre a dados fictícios:
 * se o backend não responder, lança BackendOfflineError e a interface avisa "backend desconectado".
 */
import { API_URL } from '@/config';
import type { Api, EventoTempoReal } from './client';
import { ApiError, BackendOfflineError } from './client';

const CHAVE_TOKEN = 'dione-token';

export const tokenStore = {
  get: () => localStorage.getItem(CHAVE_TOKEN),
  set: (t: string) => localStorage.setItem(CHAVE_TOKEN, t),
  clear: () => localStorage.removeItem(CHAVE_TOKEN),
};

type Query = Record<string, string | number | boolean | null | undefined>;

function qs(q?: Query) {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function req<T>(metodo: string, caminho: string, corpo?: unknown, query?: Query): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  const form = corpo instanceof FormData;
  if (corpo !== undefined && !form) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${API_URL}${caminho}${qs(query)}`, { method: metodo, headers, body: form ? corpo : corpo === undefined ? undefined : JSON.stringify(corpo) });
  } catch {
    throw new BackendOfflineError();
  }
  const texto = await res.text();
  const dados = texto ? safeJson(texto) : null;
  // Resposta de quem está na frente do servidor (proxy, hospedagem). Com `codigo`, foi o próprio backend explicando o motivo.
  if ([502, 503, 504].includes(res.status) && !(dados as { codigo?: string } | null)?.codigo) throw new BackendOfflineError();
  if (!res.ok) {
    if (res.status === 401) tokenStore.clear();
    const msg = (dados as { erro?: string } | null)?.erro ?? `Erro ${res.status}`;
    throw new ApiError(msg, res.status, (dados as { codigo?: string } | null)?.codigo);
  }
  return dados as T;
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return { erro: t.slice(0, 200) };
  }
}

/** Arquivos exigem autenticação: baixa como blob e cria uma URL local. */
async function arquivo(caminho: string, erro: string): Promise<string | null> {
  const token = tokenStore.get();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${caminho}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new BackendOfflineError();
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new ApiError(erro, res.status);
  return URL.createObjectURL(await res.blob());
}

const get = <T,>(c: string, q?: Query) => req<T>('GET', c, undefined, q);
const post = <T,>(c: string, b?: unknown, q?: Query) => req<T>('POST', c, b ?? {}, q);
const patch = <T,>(c: string, b: unknown, q?: Query) => req<T>('PATCH', c, b, q);
const put = <T,>(c: string, b: unknown, q?: Query) => req<T>('PUT', c, b, q);

export const httpApi: Api = {
  modo: 'real',
  async login(email, senha, papel = 'CORRETOR') {
    const s = await post<Awaited<ReturnType<Api['login']>>>('/api/auth/login', { email, senha, papel });
    tokenStore.set(s.token);
    return s;
  },
  me: () => get('/api/auth/me'),
  async logout() {
    await post('/api/auth/logout').catch(() => {});
    tokenStore.clear();
  },
  atualizarPerfil: (d) => patch('/api/auth/me', d),
  alterarSenha: (atual, nova) => post('/api/auth/senha', { atual, nova }),

  statusOperacao: (corretorId) => get('/api/operacao/status', { corretorId }),
  dashboard: (p, corretorId) => get('/api/dashboard', { ...p, corretorId }),

  leads: (f) => get('/api/leads', { ...f }),
  lead: (id) => get(`/api/leads/${id}`),
  criarLead: (d) => post('/api/leads', d),
  atualizarLead: (id, d) => patch(`/api/leads/${id}`, d),
  enviarMensagemLead: (id) => post(`/api/leads/${id}/mensagem/enviar`, {}),
  confirmarEnvioMensagem: (id) => post(`/api/leads/${id}/mensagem/confirmar-envio`, {}),
  registrarInteracao: (id, d) => post(`/api/leads/${id}/interacoes`, d),
  atendimentos: (corretorId) => get('/api/atendimentos', { corretorId }),

  opcoesEmpreendimentos: () => get('/api/empreendimentos/opcoes'),
  empreendimentos: (busca) => get('/api/empreendimentos', { busca }),
  empreendimento: (id) => get(`/api/empreendimentos/${id}`),
  criarEmpreendimento: (d) => post('/api/empreendimentos', d),
  editarEmpreendimento: (id, d) => patch(`/api/empreendimentos/${id}`, d),
  aprovarEmpreendimento: (id) => post(`/api/empreendimentos/${id}/aprovar`),
  enviarBooks(arquivos, aoProgresso) {
    // XMLHttpRequest para acompanhar o progresso do upload.
    return new Promise((resolve, reject) => {
      const form = new FormData();
      arquivos.forEach((f) => form.append('arquivos', f, f.name));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_URL}/api/books/upload`);
      const token = tokenStore.get();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && aoProgresso?.(Math.round((e.loaded / e.total) * 100));
      xhr.onerror = () => reject(new BackendOfflineError());
      xhr.onload = () => {
        const d = safeJson(xhr.responseText) as { erro?: string };
        if (xhr.status >= 200 && xhr.status < 300) resolve(d as never);
        else reject(new ApiError(d?.erro ?? `Erro ${xhr.status}`, xhr.status));
      };
      xhr.send(form);
    });
  },
  processarBooks: (arquivos) => post('/api/books/processar', { arquivos }),
  reprocessarEmpreendimento: (id) => post(`/api/empreendimentos/${id}/reprocessar`),
  progressoBooks: () => get('/api/books/processamento'),
  urlBook: (id) => arquivo(`/api/empreendimentos/${id}/book`, 'Não foi possível abrir o book.'),
  urlImagem: (id) => arquivo(`/api/empreendimentos/${id}/imagem`, 'Não foi possível abrir a imagem.'),
  salvarImagem(id, imagem) {
    const form = new FormData();
    form.append('imagem', imagem, imagem.name);
    return put(`/api/empreendimentos/${id}/imagem`, form);
  },
  removerImagem: (id) => req('DELETE', `/api/empreendimentos/${id}/imagem`),
  previaEmpreendimento: (id, corretorId) => get(`/api/empreendimentos/${id}/previa-mensagem`, { corretorId }),
  enviarImagemEmpreendimento(id, imagem) {
    const form = new FormData();
    form.append('imagem', imagem, imagem.name);
    return post(`/api/empreendimentos/${id}/imagens`, form);
  },
  registrarImagemUrl: (id, url) => post(`/api/empreendimentos/${id}/imagens/url`, { url }),
  atualizarImagemEmpreendimento: (id, imagemId, d) => patch(`/api/empreendimentos/${id}/imagens/${imagemId}`, d),
  reordenarImagens: (id, ids) => put(`/api/empreendimentos/${id}/imagens/ordem`, { ids }),
  removerImagemEmpreendimento: (id, imagemId) => req('DELETE', `/api/empreendimentos/${id}/imagens/${imagemId}`),
  imagensCloudinary: () => get('/api/imagens-cloudinary'),
  sincronizarImagens: () => post('/api/imagens-cloudinary/sincronizar'),
  associarImagem: (publicId, empreendimentoId) => put('/api/imagens-cloudinary/associar', { publicId, empreendimentoId }),

  aceite: (corretorId) => get('/api/aceite', { corretorId }),
  definirModoAceite: (modo, corretorId) => put('/api/aceite/modo', { modo }, { corretorId }),
  criarPlantao: (d, corretorId) => post('/api/plantoes', d, { corretorId }),
  editarPlantao: (id, d, corretorId) => patch(`/api/plantoes/${id}`, d, { corretorId }),
  removerPlantao: (id, corretorId) => req('DELETE', `/api/plantoes/${id}`, undefined, { corretorId }),

  corretores: () => get('/api/corretores'),
  criarCorretor: (d) => post('/api/corretores', d),
  atualizarCorretor: (id, d) => patch(`/api/corretores/${id}`, d),
  redefinirSenhaCorretor: (id) => post(`/api/corretores/${id}/senha`),

  automacoes: (corretorId) => get('/api/automations/status', { corretorId }),
  configurarAutomacao: (corretorId, chave, habilitada) => patch('/api/automations/settings', { corretorId, chave, habilitada }),
  comandoOperacao: (corretorId, comando) => post(`/api/automations/${comando}`, { corretorId }),
  testarAutomacao: (corretorId, chave) => post(`/api/automations/${chave}/test`, { corretorId }),
  diagnostico: (corretorId) => post('/api/automations/diagnostico', { corretorId }),

  horarios: (corretorId) => get('/api/horarios', { corretorId }),
  salvarHorarios: (corretorId, d) => put('/api/horarios', d, { corretorId }),

  conexoes: (corretorId) => get('/api/conexoes', { corretorId }),
  comandoPortal: (corretorId, comando) => post(`/api/conexoes/portal/${comando}`, { corretorId }),
  salvarCredenciaisPortal: (corretorId, d) => put('/api/conexoes/portal/credenciais', d, { corretorId }),
  salvarWhatsapp: (corretorId, d) => put('/api/conexoes/whatsapp/config', d, { corretorId }),
  comandoWhatsapp: (corretorId, comando) => post(`/api/conexoes/whatsapp/${comando}`, { corretorId }),
  mensagemTesteWhatsapp: (corretorId, telefone) => post('/api/conexoes/whatsapp/mensagem-teste', { corretorId, telefone }),
  mensagensWhatsapp: (corretorId) => get('/api/conexoes/whatsapp/mensagens', { corretorId }),
  whatsapp: (corretorId) => get('/api/whatsapp/conexao', { corretorId }),
  parearWhatsapp: (d, corretorId) => post('/api/whatsapp/conexao/parear', d, { corretorId }),
  cancelarPareamentoWhatsapp: (corretorId) => post('/api/whatsapp/conexao/cancelar', {}, { corretorId }),
  reconectarWhatsapp: (corretorId) => post('/api/whatsapp/conexao/reconectar', {}, { corretorId }),
  desconectarWhatsapp: (corretorId) => post('/api/whatsapp/conexao/desconectar', {}, { corretorId }),
  previaTesteWhatsapp: (corretorId) => get('/api/whatsapp/teste/previa', { corretorId }),
  enviarTesteWhatsapp: (assinatura, corretorId) => post('/api/whatsapp/teste/enviar', { assinatura }, { corretorId }),
  whatsappCorretoras: () => get('/api/whatsapp/conexoes'),
  definirModoWhatsapp: (corretorId, d) => put('/api/whatsapp/modo', d, { corretorId }),
  definirLimiteWhatsapp: (corretorId, limite) => put('/api/whatsapp/limite', { limite }, { corretorId }),
  salvarTelegram: (corretorId, d) => put('/api/conexoes/telegram/config', d, { corretorId }),
  comandoTelegram: (corretorId, comando) => post(`/api/conexoes/telegram/${comando}`, { corretorId }),

  modelos: (corretorId) => get('/api/modelos', { corretorId }),
  salvarModelo: (corretorId, d, id) => (id ? patch(`/api/modelos/${id}`, d, { corretorId }) : post('/api/modelos', d, { corretorId })),
  definirModeloPadrao: (corretorId, id) => post(`/api/modelos/${id}/padrao`, {}, { corretorId }),
  previaModelo: (corretorId, corpo, contexto) => post('/api/modelos/previa', { corpo, ...contexto }, { corretorId }),
  duplicarModelo: (corretorId, id) => post(`/api/modelos/${id}/duplicar`, {}, { corretorId }),
  excluirModelo: (corretorId, id) => req('DELETE', `/api/modelos/${id}`, undefined, { corretorId }),
  descartarEdicaoModelo: (corretorId, id) => req('DELETE', `/api/modelos/${id}/edicao`, undefined, { corretorId }),
  sincronizarModeloMeta: (corretorId, id) => post(`/api/modelos/${id}/sincronizar-meta`, {}, { corretorId }),

  atividades: (f) => get('/api/atividades', { ...f }),
  logsTecnicos: (f) => get('/api/logs', f),
  monitoramento: () => get('/api/monitoramento'),
  sistema: () => get('/api/sistema'),
  usuarios: () => get('/api/usuarios'),
  criarAdmin: (d) => post('/api/usuarios', d),
  alternarUsuario: (id, ativo) => patch(`/api/usuarios/${id}`, { ativo }),

  notificacoes: () => get('/api/notificacoes'),
  marcarNotificacoesLidas: (ids) => post('/api/notificacoes/lidas', { ids }),

  assinar(aoEvento) {
    // SSE com cabeçalho de autorização (EventSource não aceita cabeçalhos): leitura via fetch + stream.
    let ativo = true;
    let controle: AbortController | null = null;
    let espera = 2000;
    const conectar = async () => {
      while (ativo) {
        const token = tokenStore.get();
        if (!token) return;
        controle = new AbortController();
        try {
          const res = await fetch(`${API_URL}/api/eventos`, { headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' }, signal: controle.signal });
          if (!res.ok || !res.body) throw new Error(String(res.status));
          espera = 2000;
          const leitor = res.body.pipeThrough(new TextDecoderStream()).getReader();
          let buffer = '';
          for (;;) {
            const { value, done } = await leitor.read();
            if (done) break;
            buffer += value;
            let i: number;
            while ((i = buffer.indexOf('\n\n')) >= 0) {
              const bloco = buffer.slice(0, i);
              buffer = buffer.slice(i + 2);
              const dados = bloco
                .split('\n')
                .filter((l) => l.startsWith('data:'))
                .map((l) => l.slice(5).trim())
                .join('');
              if (dados) {
                try {
                  aoEvento(JSON.parse(dados) as EventoTempoReal);
                } catch {
                  /* evento inválido */
                }
              }
            }
          }
        } catch {
          if (!ativo) return;
        }
        await new Promise((r) => setTimeout(r, espera));
        espera = Math.min(espera * 2, 30_000);
      }
    };
    void conectar();
    return () => {
      ativo = false;
      controle?.abort();
    };
  },
};
