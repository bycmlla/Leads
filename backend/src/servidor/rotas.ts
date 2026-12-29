/**
 * Rotas REST. Regras de acesso (sempre aqui, nunca só no frontend):
 *   • públicas: login e webhook da Meta (assinatura HMAC);
 *   • autenticadas: dados do próprio corretor (corretorDoEscopo / exigirMesmoCorretor);
 *   • administrativas: TODAS as demais passam por exigirAdmin no roteador `admin`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { CHAVES_AUTOMACAO, ehChave } from '../automacao/catalogo';
import { gerenciador } from '../automacao/manager';
import { getPrisma } from '../db/client';
import { normalizarTelefone } from '../db/normalize';
import { registrarAlteracao } from '../servicos/atividades';
import { adicionarInteracao, atendimentos, atualizarLead, criarLead, ETAPAS, listarLeads } from '../servicos/clientes';
import { alternarUsuario, atualizarCorretor, criarAdmin, criarCorretor, emailNormal, listarCorretores, listarUsuarios, redefinirSenha } from '../servicos/corretores';
import * as aceite from '../servicos/aceite';
import * as emp from '../servicos/empreendimentos';
import { associarImagem, sincronizarImagens } from '../servicos/imagens-cloudinary';
import * as materiais from '../servicos/materiais';
import { carregarHorarios, salvarHorarios } from '../servicos/horarios';
import { imagemDoEmpreendimento, MAX_IMAGEM_BYTES, removerImagem, salvarImagem } from '../servicos/imagens';
import { conexoesDoCorretor } from '../servicos/integracoes';
import { detalheLead } from '../servicos/leads';
import * as op from '../servicos/operacao';
import * as painel from '../servicos/painel';
import { processarRespostas } from '../servicos/respostas';
import { verificarAssinatura, verificarSegredoWebhook } from '../servicos/whatsapp';
import { lerRespostasCloud, lerStatusCloud } from '../whatsapp/provedores/cloud-api';
import * as wpp from '../servicos/conexao-whatsapp';
import { confirmarEnvioManual } from '../servicos/contato';
import { enviarPelaFicha } from '../servicos/envio-ficha';
import { enviarTeste, previaTeste } from '../servicos/envio-teste';
import { processarStatus } from '../servicos/entregas';
import { AMBIENTE } from './ambiente';
import { autenticar, carregarUsuario, corretorDoEscopo, corretorOpcional, emitirToken, exigirAdmin, exigirMesmoCorretor, limparCacheUsuario, usuarioDe, type UsuarioSessao } from './autenticacao';
import { conferirSenha, hashSenha } from './cripto';
import { assinarSse } from './eventos';
import { conflito, ErroHttp, invalido, naoEncontrado, rota, validar } from './http';

// ----------------------------------------------------------------------------- validadores

const uuid = z.uuid('identificador inválido');
const diaReal = (v: string) => {
  const t = Date.parse(`${v}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v);
};
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD').refine(diaReal, 'data inexistente');
const texto = (max: number) => z.string().trim().min(1, 'campo obrigatório').max(max);
/** Opcional: ausente = não altera; vazio/null = limpa. */
const opcional = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v === undefined ? undefined : v || null));
const email = z.string().trim().max(254).pipe(z.email('e-mail inválido'));
const etapa = z.enum(Object.keys(ETAPAS) as [keyof typeof ETAPAS, ...(keyof typeof ETAPAS)[]]);
const booleano = z.enum(['true', 'false']).transform((v) => v === 'true');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');
const idDe = (req: Request) => validar(uuid, req.params.id);

const fusoValido = (f: string) => {
  try {
    return !!new Intl.DateTimeFormat('pt-BR', { timeZone: f });
  } catch {
    return false;
  }
};

export const esquemaHorarios = z
  .object({
    fusoHorario: z.string().max(64).refine(fusoValido, 'fuso horário desconhecido'),
    funcionamento24h: z.boolean(),
    dias: z
      .array(z.object({ dia: z.number().int().min(0).max(6), ativo: z.boolean(), janelas: z.array(z.object({ inicio: hhmm, fim: hhmm })).max(6) }))
      .length(7)
      .refine((ds) => new Set(ds.map((d) => d.dia)).size === 7, 'cada dia da semana deve aparecer uma vez'),
    pausadoAte: z.iso.datetime({ offset: true }).nullable(),
    feriasInicio: dia.nullable(),
    feriasFim: dia.nullable(),
  })
  .superRefine((h, ctx) => {
    const erro = (message: string) => ctx.addIssue({ code: 'custom', message });
    if (!!h.feriasInicio !== !!h.feriasFim) erro('informe o início e o fim das férias');
    if (h.feriasInicio && h.feriasFim && h.feriasFim < h.feriasInicio) erro('as férias terminam antes de começar');
    for (const d of h.dias) {
      const js = [...d.janelas].sort((a, b) => a.inicio.localeCompare(b.inicio));
      js.forEach((j, i) => {
        if (j.fim <= j.inicio) erro(`janela ${j.inicio}–${j.fim} termina antes de começar`);
        if (i && j.inicio < js[i - 1].fim) erro(`janelas sobrepostas em ${j.inicio}`);
      });
    }
  });

const filtroLeads = z.object({
  busca: z.string().max(100).optional(),
  empreendimentoId: uuid.optional(),
  etapa: z.union([etapa, z.literal('DESCARTADO')]).optional(),
  inicio: dia.optional(),
  fim: dia.optional(),
  pagina: z.coerce.number().int().min(1).max(100_000).default(1),
  // Até 2000 para a exportação CSV do resultado filtrado.
  porPagina: z.coerce.number().int().min(1).max(2000).default(10),
  ordenar: z.enum(['recebidoEm', 'nome', 'etapa', 'empreendimentoNome']).default('recebidoEm'),
  direcao: z.enum(['asc', 'desc']).default('desc'),
});

const modelo = z.object({
  nome: texto(120),
  corpo: texto(1024),
  segundaMensagem: z.string().trim().max(1024).nullish(),
  escopo: z.enum(['PADRAO', 'RESERVA', 'GENERICA', 'EMPREENDIMENTO']),
  empreendimentoId: uuid.nullable(),
  statusMeta: z.enum(['RASCUNHO', 'PENDENTE', 'APROVADO', 'REJEITADO']),
  nomeTemplateMeta: z
    .string()
    .trim()
    .max(120)
    .regex(/^([a-z0-9_]+)?$/, 'na Meta o nome do template usa só letras minúsculas, números e _')
    .nullable()
    .transform((v) => v || null),
  ativo: z.boolean(),
  comImagens: z.boolean().optional(),
});

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');
const plantao = z.object({ data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD'), horaInicio: hora, horaFim: hora, observacao: z.string().trim().max(200).nullish() });

const edicao = z.object({
  nome: texto(160).optional(),
  nomeComercial: opcional(200),
  cidade: opcional(100),
  estado: z.string().trim().regex(/^([A-Za-z]{2})?$/, 'use a sigla com 2 letras').nullish().transform((v) => (v === undefined ? undefined : v || null)),
  bairro: opcional(120),
  endereco: opcional(300),
  resumoCurto: opcional(200),
  resumoComercial: opcional(10_000),
  previsaoEntrega: opcional(80),
  linkOficial: opcional(500).refine((v) => !v || /^https?:\/\/\S+$/i.test(v), 'informe um link começando com https://'),
  // Materiais comerciais: não devolvem o cadastro à revisão.
  linkSite: opcional(500).refine((v) => !v || /^https:\/\/\S+$/i.test(v), 'informe o link completo começando com https://'),
  descricaoWhatsapp: opcional(700),
});

const soNumeros = z.string().trim().regex(/^\d{5,30}$/, 'somente números');
const configWhatsapp = z.preprocess(
  // Painel anterior à escolha do provedor: era sempre a Meta.
  (v) => (v && typeof v === 'object' && !('provedor' in v) ? { ...v, provedor: 'meta' } : v),
  z.discriminatedUnion('provedor', [
    z.object({ provedor: z.literal('meta'), phoneNumberId: soNumeros, wabaId: soNumeros, accessToken: z.string().trim().max(1000).optional(), modeloPadrao: z.string().trim().max(120).optional() }),
    z.object({ provedor: z.literal('360dialog'), phoneNumberId: z.union([z.literal(''), soNumeros]).optional(), chaveApi: z.string().trim().max(400).optional() }),
    z.object({ provedor: z.literal('baileys') }),
    z.object({ provedor: z.literal('assistido') }),
    z.object({ provedor: z.literal('simulado') }),
  ]),
);

const configTelegram = z.object({
  botToken: z.string().trim().regex(/^\d+:[\w-]{20,}$/, 'formato de token inválido').optional(),
  chatId: z.string().trim().regex(/^(-?\d+|@\w+)$/, 'chat inválido'),
  ativo: z.boolean(),
  eventos: z.array(z.enum(['NOVO_LEAD', 'LEAD_ACEITO', 'MENSAGEM_ENVIADA', 'RESPOSTA_CLIENTE', 'ERRO', 'SESSAO_EXPIRADA', 'ROBO_PARADO', 'LEMBRETE'])),
});

const novoCorretor = z.object({ nome: texto(160), email, telefone: opcional(30) });

const usuarioApi = (u: UsuarioSessao) => ({ id: u.id, nome: u.nome, email: u.email, papel: u.papel, corretorId: u.corretorId, corretorNome: u.corretorNome, telefone: u.telefone, fusoHorario: u.fusoHorario });

// ----------------------------------------------------------------------------- limite de tentativas de senha

const tentativas = new Map<string, { n: number; ate: number }>();
const JANELA_MS = 15 * 60_000;

function verificarLimite(chaves: { chave: string; max: number }[]) {
  const agora = Date.now();
  if (tentativas.size > 5_000) for (const [k, v] of tentativas) if (v.ate < agora) tentativas.delete(k);
  const excedeu = chaves.some(({ chave, max }) => {
    const t = tentativas.get(chave);
    return !!t && t.ate > agora && t.n >= max;
  });
  if (excedeu) throw new ErroHttp(429, 'Muitas tentativas. Aguarde 15 minutos e tente novamente.', 'MUITAS_TENTATIVAS');
}

function contarFalha(chaves: { chave: string }[]) {
  for (const { chave } of chaves) {
    const t = tentativas.get(chave);
    if (!t || t.ate < Date.now()) tentativas.set(chave, { n: 1, ate: Date.now() + JANELA_MS });
    else t.n++;
  }
}

// Mesmo custo de scrypt quando o e-mail não existe (não revela quais e-mails estão cadastrados).
const hashFalso = hashSenha(crypto.randomBytes(16).toString('hex'));

// ----------------------------------------------------------------------------- rotas

export function criarRotas(): Router {
  const api = Router();

  // =================================================================== públicas
  api.post(
    '/auth/login',
    rota(async (req) => {
      const d = validar(z.object({ email: z.string().max(254), senha: z.string().min(1, 'informe a senha').max(200), papel: z.enum(['CORRETOR', 'ADMIN']).default('CORRETOR') }), req.body);
      const mail = emailNormal(d.email);
      const chaves = [
        { chave: `e:${mail}|${req.ip}`, max: 8 },
        { chave: `ip:${req.ip}`, max: 40 },
      ];
      verificarLimite(chaves);
      const u = await getPrisma().usuario.findUnique({ where: { email: mail } });
      const ok = await conferirSenha(d.senha, u?.senhaHash ?? (await hashFalso));
      let sessao: UsuarioSessao | null = null;
      if (ok && u?.papel === d.papel) {
        limparCacheUsuario(u.id);
        sessao = await carregarUsuario(u.id);
      }
      if (!sessao) {
        contarFalha(chaves);
        throw new ErroHttp(401, 'E-mail ou senha incorretos.', 'CREDENCIAIS_INVALIDAS');
      }
      tentativas.delete(chaves[0].chave);
      await getPrisma().usuario.update({ where: { id: sessao.id }, data: { ultimoAcessoEm: new Date() } });
      return { token: await emitirToken(sessao), usuario: usuarioApi(sessao) };
    }),
  );

  api.get('/webhooks/whatsapp', (req, res) => {
    const ok = AMBIENTE.whatsappVerifyToken && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === AMBIENTE.whatsappVerifyToken;
    if (!ok) return void res.status(403).end();
    res.type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
  });
  api.post(
    '/webhooks/whatsapp',
    rota(async (req) => {
      if (!verificarAssinatura(req as Request & { corpoBruto?: Buffer })) throw new ErroHttp(401, 'Assinatura inválida.', 'ASSINATURA');
      return { processados: (await processarStatus(lerStatusCloud(req.body))) + (await processarRespostas(lerRespostasCloud(req.body))) };
    }),
  );
  // Mesmo formato da Meta, repassado pela 360dialog, que não assina o corpo: exige o segredo cadastrado com a URL.
  api.post(
    '/webhooks/whatsapp/360dialog',
    rota(async (req) => {
      if (!verificarSegredoWebhook(req)) throw new ErroHttp(401, 'Segredo inválido.', 'ASSINATURA');
      return { processados: (await processarStatus(lerStatusCloud(req.body))) + (await processarRespostas(lerRespostasCloud(req.body), '360dialog')) };
    }),
  );

  // =================================================================== autenticadas (corretor e admin)
  api.use(autenticar);

  api.get('/eventos', (req, res) => assinarSse(req, res));
  api.get('/auth/me', rota(async (req) => usuarioApi(usuarioDe(req))));
  // O logout encerra só a sessão deste navegador; nunca interfere nas automações.
  api.post('/auth/logout', rota(async () => undefined));
  api.patch(
    '/auth/me',
    rota(async (req) => {
      const u = usuarioDe(req);
      const d = validar(z.object({ nome: texto(160).optional(), telefone: opcional(30) }), req.body);
      let telefone = d.telefone;
      if (telefone) {
        telefone = normalizarTelefone(telefone);
        if (!telefone) throw invalido('Telefone inválido. Informe DDD e número.');
      }
      await getPrisma().$transaction(async (tx) => {
        await tx.usuario.update({ where: { id: u.id }, data: { nome: d.nome, telefone } });
        if (u.papel === 'CORRETOR' && u.corretorId) await tx.corretor.update({ where: { id: u.corretorId }, data: { nome: d.nome, telefoneWhatsapp: telefone } });
      });
      limparCacheUsuario(u.id);
      return usuarioApi((await carregarUsuario(u.id))!);
    }),
  );
  api.post(
    '/auth/senha',
    rota(async (req) => {
      const u = usuarioDe(req);
      const d = validar(z.object({ atual: z.string().max(200), nova: z.string().min(8, 'mínimo de 8 caracteres').max(200) }), req.body);
      const chaves = [{ chave: `s:${u.id}`, max: 8 }];
      verificarLimite(chaves);
      const atual = await getPrisma().usuario.findUniqueOrThrow({ where: { id: u.id } });
      if (!(await conferirSenha(d.atual, atual.senhaHash))) {
        contarFalha(chaves);
        throw invalido('A senha atual está incorreta.');
      }
      await getPrisma().usuario.update({ where: { id: u.id }, data: { senhaHash: await hashSenha(d.nova) } });
    }),
  );

  api.get('/operacao/status', rota(async (req) => painel.statusOperacao(await corretorDoEscopo(req, req.query.corretorId), usuarioDe(req))));
  api.get(
    '/dashboard',
    rota(async (req) => {
      const d = validar(z.object({ inicio: dia, fim: dia }), req.query);
      if (d.fim < d.inicio) throw invalido('O período termina antes de começar.');
      if (Date.parse(d.fim) - Date.parse(d.inicio) > 400 * 86_400_000) throw invalido('Escolha um período de até 400 dias.');
      return painel.dashboard(await corretorDoEscopo(req, req.query.corretorId), d.inicio, d.fim);
    }),
  );

  // --- clientes
  const leadDoUsuario = async (req: Request) => {
    const id = idDe(req);
    const l = await getPrisma().lead.findUnique({ where: { id }, select: { corretorId: true } });
    if (!l) throw naoEncontrado('Cliente');
    exigirMesmoCorretor(req, l.corretorId);
    return id;
  };
  api.get('/leads', rota(async (req) => listarLeads(await corretorDoEscopo(req, req.query.corretorId), validar(filtroLeads, req.query))));
  api.post(
    '/leads',
    rota(async (req) => {
      const corretorId = await corretorDoEscopo(req, req.body?.corretorId);
      const d = validar(
        z.object({ nome: texto(200), telefone: texto(40), email: z.union([z.literal(''), email]).nullish(), empreendimentoId: z.union([z.literal(''), uuid]).nullish(), origem: opcional(120), observacoes: opcional(5000) }),
        req.body,
      );
      return criarLead(corretorId, d, usuarioDe(req));
    }),
  );
  api.get('/leads/:id', rota(async (req) => detalheLead(await leadDoUsuario(req))));
  api.patch(
    '/leads/:id',
    rota(async (req) => {
      const id = await leadDoUsuario(req);
      return atualizarLead(id, validar(z.object({ etapa: etapa.optional(), observacoes: z.string().max(5000).nullish(), proximoRetornoEm: z.iso.datetime({ offset: true }).nullish() }), req.body), usuarioDe(req));
    }),
  );
  api.post(
    '/leads/:id/interacoes',
    rota(async (req) => {
      const id = await leadDoUsuario(req);
      return adicionarInteracao(id, validar(z.object({ tipo: z.enum(['NOTA', 'CONTATO', 'RETORNO']), descricao: texto(2000) }), req.body), usuarioDe(req));
    }),
  );
  // Envia pelo WhatsApp conectado. Em modo de teste, o destinatário é sempre o número de teste.
  api.post('/leads/:id/mensagem/enviar', rota(async (req) => enviarPelaFicha(await leadDoUsuario(req), usuarioDe(req))));
  // A corretora enviou pelo próprio WhatsApp. Abrir a conversa não chama esta rota: só o botão "Já enviei".
  api.post(
    '/leads/:id/mensagem/confirmar-envio',
    rota(async (req) => {
      const id = await leadDoUsuario(req);
      const m = await getPrisma().mensagemWhatsapp.findFirst({ where: { leadId: id, direcao: 'SAIDA' }, orderBy: { criadoEm: 'desc' }, select: { id: true } });
      if (!m) throw naoEncontrado('Mensagem');
      const r = await confirmarEnvioManual(m.id, usuarioDe(req));
      if (!r.ok) throw conflito(r.motivo, 'ENVIO_NAO_CONFIRMADO');
      return detalheLead(id);
    }),
  );
  api.get('/atendimentos', rota(async (req) => atendimentos(await corretorDoEscopo(req, req.query.corretorId), usuarioDe(req))));

  // --- aceite automático de leads e plantões (a corretora gerencia os dela; o admin, de qualquer corretor)
  api.get('/aceite', rota(async (req) => aceite.carregarAceite(await corretorDoEscopo(req, req.query.corretorId))));
  api.put(
    '/aceite/modo',
    rota(async (req) => aceite.definirModo(await corretorDoEscopo(req, req.query.corretorId), validar(z.object({ modo: z.enum(['ATIVADO_24H', 'DESATIVADO', 'PLANTOES']) }), req.body).modo, usuarioDe(req))),
  );
  api.post('/plantoes', rota(async (req) => aceite.criarPlantao(await corretorDoEscopo(req, req.query.corretorId), validar(plantao, req.body), usuarioDe(req))));
  api.patch('/plantoes/:id', rota(async (req) => aceite.editarPlantao(await corretorDoEscopo(req, req.query.corretorId), idDe(req), validar(plantao, req.body), usuarioDe(req))));
  api.delete('/plantoes/:id', rota(async (req) => aceite.removerPlantao(await corretorDoEscopo(req, req.query.corretorId), idDe(req), usuarioDe(req))));

  const escopoQuery = (req: Request) => corretorDoEscopo(req, req.query.corretorId);
  // --- mensagens automáticas (modelos): só a administração vê e edita
  api.use('/modelos', exigirAdmin);
  api.get('/modelos', rota(async (req) => op.listarModelos(await escopoQuery(req))));
  api.post('/modelos', rota(async (req) => op.salvarModelo(await escopoQuery(req), validar(modelo, req.body), usuarioDe(req))));
  api.post(
    '/modelos/previa',
    rota(async (req) =>
      op.previaModelo(await escopoQuery(req), validar(z.object({ corpo: z.string().max(4000), segundaMensagem: z.string().max(4000).nullish(), empreendimentoId: uuid.nullish(), nomeCliente: z.string().max(200).optional(), comImagens: z.boolean().optional() }), req.body)),
    ),
  );
  api.patch('/modelos/:id', rota(async (req) => op.salvarModelo(await escopoQuery(req), validar(modelo, req.body), usuarioDe(req), idDe(req))));
  api.delete('/modelos/:id', rota(async (req) => op.excluirModelo(await escopoQuery(req), idDe(req), usuarioDe(req))));
  api.post('/modelos/:id/padrao', rota(async (req) => op.definirModeloPadrao(await escopoQuery(req), idDe(req), usuarioDe(req))));
  api.post('/modelos/:id/duplicar', rota(async (req) => op.duplicarModelo(await escopoQuery(req), idDe(req), usuarioDe(req))));
  api.delete('/modelos/:id/edicao', rota(async (req) => op.descartarEdicao(await escopoQuery(req), idDe(req), usuarioDe(req))));
  api.post('/modelos/:id/sincronizar-meta', rota(async (req) => op.sincronizarModeloMeta(await escopoQuery(req), idDe(req), usuarioDe(req))));

  // --- WhatsApp da corretora: conexão por QR Code/código e teste de envio (só para o número de teste do servidor)
  api.get('/whatsapp/conexao', rota(async (req) => wpp.situacaoWhatsapp(await escopoQuery(req))));
  api.post(
    '/whatsapp/conexao/parear',
    rota(async (req) => {
      const corretorId = await escopoQuery(req);
      const d = validar(z.object({ modo: z.enum(['qr', 'codigo']), telefone: z.string().trim().max(40).nullish() }), req.body);
      const telefone = d.modo === 'codigo' ? normalizarTelefone(d.telefone) : null;
      if (d.modo === 'codigo' && !telefone) throw invalido('Informe o número do WhatsApp com DDD.');
      const chaves = [{ chave: `wa:${corretorId}`, max: 12 }];
      verificarLimite(chaves);
      contarFalha(chaves); // pedidos demais fazem o WhatsApp bloquear novas conexões por horas
      return wpp.parearWhatsapp(corretorId, d.modo, telefone, usuarioDe(req));
    }),
  );
  api.post('/whatsapp/conexao/cancelar', rota(async (req) => wpp.cancelarPareamento(await escopoQuery(req))));
  api.post('/whatsapp/conexao/reconectar', rota(async (req) => wpp.reconectarWhatsapp(await escopoQuery(req))));
  api.post('/whatsapp/conexao/desconectar', rota(async (req) => wpp.desconectarWhatsapp(await escopoQuery(req), usuarioDe(req))));
  // Teste de envio: só na administração (Conexões).
  api.get('/whatsapp/teste/previa', exigirAdmin, rota(async (req) => previaTeste(await escopoQuery(req))));
  api.post('/whatsapp/teste/enviar', exigirAdmin, rota(async (req) => enviarTeste(await escopoQuery(req), validar(z.object({ assinatura: texto(100) }), req.body).assinatura, usuarioDe(req))));

  api.get('/empreendimentos/opcoes', rota(() => emp.opcoesEmpreendimentos()));
  api.get(
    '/atividades',
    rota(async (req) => {
      const d = validar(
        z.object({
          tipo: z.string().max(60).optional(),
          gravidade: z.enum(['INFO', 'SUCESSO', 'AVISO', 'ERRO']).optional(),
          inicio: dia.optional(),
          fim: dia.optional(),
          tecnico: booleano.optional(),
          limite: z.coerce.number().int().min(1).max(500).optional(),
        }),
        req.query,
      );
      return painel.atividades(usuarioDe(req), { ...d, corretorId: await corretorOpcional(req, req.query.corretorId) });
    }),
  );
  api.get('/notificacoes', rota((req) => painel.notificacoes(usuarioDe(req))));
  api.post('/notificacoes/lidas', rota((req) => painel.marcarLidas(usuarioDe(req), validar(z.object({ ids: z.array(uuid).max(200).optional() }), req.body).ids)));

  // =================================================================== administrativas — barreira única
  const admin = Router();
  admin.use(exigirAdmin);
  api.use(admin);

  const noCorpo = (req: Request) => corretorDoEscopo(req, req.body?.corretorId);
  const naQuery = (req: Request) => corretorDoEscopo(req, req.query.corretorId);

  // --- automações
  admin.get('/automations/status', rota(async (req) => painel.painelAutomacoes(await naQuery(req))));
  admin.get('/automations/logs', rota(async (req) => painel.logsTecnicos({ corretorId: await corretorOpcional(req, req.query.corretorId) })));
  admin.patch(
    '/automations/settings',
    rota(async (req) => {
      const d = validar(z.object({ chave: z.enum(CHAVES_AUTOMACAO, 'automação desconhecida'), habilitada: z.boolean() }), req.body);
      return op.configurarAutomacao(await noCorpo(req), d.chave, d.habilitada, usuarioDe(req));
    }),
  );
  for (const c of ['start', 'stop', 'restart', 'pause', 'resume'] as const) admin.post(`/automations/${c}`, rota(async (req) => op.comandoOperacao(await noCorpo(req), c, usuarioDe(req))));
  admin.post('/automations/diagnostico', rota(async (req) => painel.diagnostico(await noCorpo(req))));
  admin.post(
    '/automations/:chave/test',
    rota(async (req) => {
      const chave = req.params.chave;
      if (!ehChave(chave)) throw naoEncontrado('Automação');
      return op.testarAutomacao(await noCorpo(req), chave);
    }),
  );

  // --- horários
  admin.get('/horarios', rota(async (req) => carregarHorarios(await naQuery(req))));
  admin.put(
    '/horarios',
    rota(async (req) => {
      const corretorId = await naQuery(req);
      const d = validar(esquemaHorarios, req.body);
      const antes = await carregarHorarios(corretorId);
      const r = await salvarHorarios(corretorId, d);
      await registrarAlteracao({ usuario: usuarioDe(req), corretorId, acao: 'horarios_salvos', entidade: 'horarios', entidadeId: corretorId, titulo: 'Horários de funcionamento atualizados', antes, depois: r, evento: 'automacao' });
      gerenciador.cutucar();
      return r;
    }),
  );

  // --- conexões
  admin.get('/conexoes', rota(async (req) => conexoesDoCorretor(await naQuery(req))));
  admin.put(
    '/conexoes/portal/credenciais',
    rota(async (req) => op.salvarCredenciaisPortal(await naQuery(req), validar(z.object({ usuario: texto(200), senha: z.string().min(1).max(200) }), req.body), usuarioDe(req))),
  );
  for (const c of ['conectar', 'desconectar', 'reconectar', 'testar'] as const) admin.post(`/conexoes/portal/${c}`, rota(async (req) => op.comandoPortal(await noCorpo(req), c, usuarioDe(req))));
  admin.put('/conexoes/whatsapp/config', rota(async (req) => op.salvarWhatsapp(await naQuery(req), validar(configWhatsapp, req.body), usuarioDe(req))));
  for (const c of ['testar', 'desconectar', 'reconectar'] as const) admin.post(`/conexoes/whatsapp/${c}`, rota(async (req) => op.comandoWhatsapp(await noCorpo(req), c, usuarioDe(req))));
  admin.post('/conexoes/whatsapp/mensagem-teste', rota(async (req) => op.mensagemTeste(await noCorpo(req), validar(z.object({ telefone: texto(40) }), req.body).telefone, usuarioDe(req))));
  // Modo produção e limite: só o administrador. A corretora vê, mas não altera.
  admin.get('/whatsapp/conexoes', rota(() => wpp.situacoesWhatsapp()));
  admin.put('/whatsapp/modo', rota(async (req) => op.definirModoWhatsapp(await naQuery(req), validar(z.object({ modo: z.enum(['TESTE', 'PRODUCAO']), consentimento: z.boolean().optional() }), req.body), usuarioDe(req))));
  admin.put('/whatsapp/limite', rota(async (req) => op.definirLimiteWhatsapp(await naQuery(req), validar(z.object({ limite: z.number().int().min(1).max(200) }), req.body).limite, usuarioDe(req))));
  admin.get('/conexoes/whatsapp/mensagens', rota(async (req) => op.mensagensWhatsapp(await naQuery(req))));
  admin.put('/conexoes/telegram/config', rota(async (req) => op.salvarTelegram(await naQuery(req), validar(configTelegram, req.body), usuarioDe(req))));
  for (const c of ['testar', 'notificacao-teste'] as const) admin.post(`/conexoes/telegram/${c}`, rota(async (req) => op.comandoTelegram(await noCorpo(req), c)));


  // --- imagens da pasta "empreendimentos" do Cloudinary
  admin.get('/imagens-cloudinary', rota(() => sincronizarImagens({ aplicar: false })));
  admin.post('/imagens-cloudinary/sincronizar', rota((req) => sincronizarImagens({ aplicar: true, usuario: usuarioDe(req) })));
  admin.put(
    '/imagens-cloudinary/associar',
    rota((req) => {
      const d = validar(z.object({ publicId: texto(300), empreendimentoId: uuid }), req.body);
      return associarImagem(d.publicId, d.empreendimentoId, usuarioDe(req));
    }),
  );

  // --- empreendimentos e books
  admin.get('/empreendimentos', rota((req) => emp.listarEmpreendimentos(typeof req.query.busca === 'string' ? req.query.busca.slice(0, 100) : undefined)));
  admin.post('/empreendimentos', rota(async (req) => emp.criarEmpreendimento(validar(edicao.extend({ nome: texto(160) }), req.body), usuarioDe(req))));
  admin.get('/empreendimentos/:id', rota(async (req) => emp.detalheEmpreendimento(idDe(req))));
  admin.patch(
    '/empreendimentos/:id',
    rota(async (req) => {
      const { linkSite, descricaoWhatsapp, ...resto } = validar(edicao, req.body);
      await materiais.salvarMateriais(idDe(req), { linkSite, descricaoWhatsapp }, usuarioDe(req));
      return emp.editarEmpreendimento(idDe(req), resto, usuarioDe(req));
    }),
  );
  // --- materiais comerciais: imagens no Cloudinary (no banco, só URL e metadados)
  const imagemIdDe = (req: Request) => validar(uuid, req.params.imagemId);
  const uploadMaterial = multer({ storage: multer.memoryStorage(), limits: { fileSize: materiais.MAX_IMAGEM_WHATSAPP_BYTES, files: 1 } });
  admin.get('/empreendimentos/:id/imagens', rota(async (req) => materiais.listarImagens(idDe(req))));
  admin.post(
    '/empreendimentos/:id/imagens',
    uploadMaterial.single('imagem'),
    rota(async (req) => {
      if (!req.file) throw invalido('Nenhuma imagem recebida.');
      return materiais.enviarImagem(idDe(req), req.file.buffer, usuarioDe(req));
    }),
  );
  admin.post('/empreendimentos/:id/imagens/url', rota(async (req) => materiais.registrarImagemPorUrl(idDe(req), validar(z.object({ url: z.string().trim().max(1000) }), req.body).url, usuarioDe(req))));
  admin.put('/empreendimentos/:id/imagens/ordem', rota(async (req) => materiais.reordenarImagens(idDe(req), validar(z.object({ ids: z.array(uuid).max(materiais.MAX_IMAGENS) }), req.body).ids, usuarioDe(req))));
  admin.patch(
    '/empreendimentos/:id/imagens/:imagemId',
    rota(async (req) => materiais.atualizarImagem(idDe(req), imagemIdDe(req), validar(z.object({ enviarWhatsapp: z.boolean().optional(), principal: z.literal(true).optional() }), req.body), usuarioDe(req))),
  );
  admin.delete('/empreendimentos/:id/imagens/:imagemId', rota(async (req) => materiais.removerImagemEmpreendimento(idDe(req), imagemIdDe(req), usuarioDe(req))));
  admin.post('/empreendimentos/:id/aprovar', rota(async (req) => emp.aprovar(idDe(req), usuarioDe(req))));
  admin.post('/empreendimentos/:id/reprocessar', rota(async (req) => emp.reprocessar(idDe(req), usuarioDe(req))));
  admin.get('/empreendimentos/:id/previa-mensagem', rota(async (req) => emp.previaEmpreendimento(idDe(req), await corretorOpcional(req, req.query.corretorId))));
  const servirBook: RequestHandler = async (req, res, next) => {
    try {
      const a = await emp.arquivoBook(idDe(req));
      if (!a) throw naoEncontrado('Arquivo do book');
      res.type('application/pdf').setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
      fs.createReadStream(a.caminho).on('error', next).pipe(res);
    } catch (e) {
      next(e);
    }
  };
  admin.get('/empreendimentos/:id/book', servirBook);

  const tmp = path.join(AMBIENTE.storageDir, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const upload = multer({ dest: tmp, limits: { fileSize: 80 * 1024 * 1024, files: 30 } });
  admin.post(
    '/books/upload',
    upload.array('arquivos', 30),
    rota(async (req) => {
      const arquivos = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (!arquivos.length) throw invalido('Nenhum arquivo recebido.');
      return emp.receberBooks(arquivos, usuarioDe(req));
    }),
  );
  const uploadImagem = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMAGEM_BYTES, files: 1 } });
  admin.get('/empreendimentos/:id/imagem', (req, res, next) => {
    const a = imagemDoEmpreendimento(idDe(req));
    if (!a) return next(naoEncontrado('Imagem'));
    res.type(a.tipo).setHeader('X-Content-Type-Options', 'nosniff');
    fs.createReadStream(a.caminho).on('error', next).pipe(res);
  });
  admin.put(
    '/empreendimentos/:id/imagem',
    uploadImagem.single('imagem'),
    rota(async (req) => {
      if (!req.file) throw invalido('Nenhuma imagem recebida.');
      await salvarImagem(idDe(req), req.file.buffer, usuarioDe(req));
      return emp.detalheEmpreendimento(idDe(req));
    }),
  );
  admin.delete(
    '/empreendimentos/:id/imagem',
    rota(async (req) => {
      await removerImagem(idDe(req), usuarioDe(req));
      return emp.detalheEmpreendimento(idDe(req));
    }),
  );
  admin.post('/books/processar', rota(async (req) => emp.processarBooks(validar(z.object({ arquivos: z.array(z.string().max(260)).max(200).optional() }), req.body).arquivos, usuarioDe(req))));
  admin.get('/books/processamento', rota(async () => emp.progressoBooks()));

  // --- corretores e usuários
  admin.get('/corretores', rota(() => listarCorretores()));
  admin.post('/corretores', rota(async (req) => criarCorretor(validar(novoCorretor, req.body), usuarioDe(req))));
  admin.patch(
    '/corretores/:id',
    rota(async (req) => atualizarCorretor(idDe(req), validar(novoCorretor.partial().extend({ status: z.enum(['ATIVO', 'PAUSADO', 'INATIVO']).optional() }), req.body), usuarioDe(req))),
  );
  admin.post('/corretores/:id/senha', rota(async (req) => redefinirSenha(idDe(req), usuarioDe(req))));
  admin.get('/usuarios', rota(() => listarUsuarios()));
  admin.post('/usuarios', rota(async (req) => criarAdmin(validar(z.object({ nome: texto(160), email }), req.body), usuarioDe(req))));
  admin.patch('/usuarios/:id', rota(async (req) => alternarUsuario(idDe(req), validar(z.object({ ativo: z.boolean() }), req.body).ativo, usuarioDe(req))));

  // --- acompanhamento
  admin.get(
    '/logs',
    rota(async (req) => {
      const d = validar(z.object({ nivel: z.enum(['DEBUG', 'INFO', 'AVISO', 'ERRO', 'CRITICO']).optional(), busca: z.string().max(100).optional() }), req.query);
      return painel.logsTecnicos({ ...d, corretorId: await corretorOpcional(req, req.query.corretorId) });
    }),
  );
  admin.get('/monitoramento', rota(() => painel.monitoramento()));
  admin.get('/sistema', rota(() => painel.sistema()));

  return api;
}
