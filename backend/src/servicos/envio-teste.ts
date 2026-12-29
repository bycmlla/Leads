/**
 * Teste do envio com o último lead aceito. Vai para o próprio cliente, com a mensagem da ficha dele (envio-ficha.ts), ou
 * para WHATSAPP_TESTE_NUMERO. Neste segundo caso o lead serve só de referência (empreendimento, imagens, link e modelo):
 *   • o destinatário é sempre WHATSAPP_TESTE_NUMERO, nunca o cliente;
 *   • o nome do cliente é trocado por "Cliente" e nenhum dado pessoal dele aparece;
 *   • nada é gravado no cliente, no histórico de atendimento nem no Portal GO. O resultado fica na própria conexão.
 * A prévia é assinada: o que sai é exatamente o que foi mostrado.
 */
import crypto from 'node:crypto';
import { getPrisma } from '../db/client';
import { variantesTelefone } from '../db/normalize';
import type { Prisma } from '../generated/prisma/client';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';
import { publicar } from '../servidor/eventos';
import { conflito } from '../servidor/http';
import { conexoesWhatsapp } from '../whatsapp/baileys/conexao';
import type { AvisoStatus } from '../whatsapp/baileys/socket';
import { lerConexao } from '../whatsapp/estado';
import { baixarImagem, MAX_IMAGENS_ENVIO, montarPartes } from '../whatsapp/midia';
import { erroDoWhatsapp } from '../whatsapp/provedores/baileys';
import { registrarAlteracao } from './atividades';
import { previaParaCliente } from './envio-ficha';
import { gerarMensagem, linkValido, textoCompleto } from './mensagens';

export type StatusTeste = 'ENVIANDO' | 'ENVIADA' | 'ENTREGUE' | 'LIDA' | 'FALHOU' | 'INCERTO';

export interface UltimoTeste {
  mensagemId: string;
  status: StatusTeste;
  iniciadoEm: string;
  por: string;
  destinatario: string;
  referencia: string | null;
  proprioNumero: boolean;
  erro: string | null;
  /** Como foi a segunda mensagem (o link). Ausente ou null = não havia. */
  segunda?: 'ENVIANDO' | 'ENVIADA' | 'FALHOU' | 'INCERTO' | null;
  enviadaEm: string | null;
  entregueEm: string | null;
  lidaEm: string | null;
}

/** Repetir logo em seguida quase sempre é toque duplo. */
const ESPERA_ENTRE_TESTES_MS = 20_000;

/** O aceite confirmado mais recente que não foi descartado; na falta dele, o lead mais novo que o portal mostra como aceito. */
async function ultimoLeadAceito(corretorId: string) {
  const db = getPrisma();
  const select = { id: true, mdvop: true, aceitoEm: true, detectadoEm: true, empreendimentoId: true, empreendimentoTexto: true, empreendimento: { select: { nome: true, nomeComercial: true, linkSite: true } } } as const;
  return (
    (await db.lead.findFirst({ where: { corretorId, status: { not: 'DESCARTADO' }, aceitoEm: { not: null } }, orderBy: { aceitoEm: 'desc' }, select })) ??
    (await db.lead.findFirst({
      where: { corretorId, status: { not: 'DESCARTADO' }, OR: [{ subfase: { contains: 'lead aceito', mode: 'insensitive' } }, { subfase: { contains: 'tentativa de contato', mode: 'insensitive' } }] },
      orderBy: { detectadoEm: 'desc' },
      select,
    }))
  );
}

const assinar = (dados: unknown) => crypto.createHmac('sha256', AMBIENTE.chaveCifra).update(`envio-teste:${JSON.stringify(dados)}`).digest('base64url');

export async function previaTeste(corretorId: string) {
  const db = getPrisma();
  const [lead, conexao] = await Promise.all([ultimoLeadAceito(corretorId), lerConexao(corretorId)]);
  const destinatario = AMBIENTE.whatsappTesteNumero;
  const g = lead ? await gerarMensagem(db, { corretorId, nomeCliente: 'Cliente', empreendimentoId: lead.empreendimentoId }) : null;
  const midias = (g?.midias ?? []).slice(0, MAX_IMAGENS_ENVIO);
  const cadastrado = linkValido(lead?.empreendimento?.linkSite);
  const link = cadastrado && g && textoCompleto(g.texto, g.segunda).includes(cadastrado) ? cadastrado : null;
  const impedimentos = [
    ...(destinatario ? [] : ['O número de teste não está configurado no servidor (WHATSAPP_TESTE_NUMERO).']),
    ...(lead ? [] : ['Ainda não há nenhum lead aceito para usar como referência.']),
    ...(lead && !g ? ['Nenhum modelo de mensagem ativo pôde ser preenchido. Revise em Mensagens.'] : []),
    ...(conexoesWhatsapp.conectado(corretorId) ? [] : ['O WhatsApp não está conectado. Conecte antes de testar.']),
  ];
  const avisos = [
    ...(lead && !lead.empreendimentoId ? ['O empreendimento deste lead não foi identificado: a mensagem é a genérica, sem imagem nem link.'] : []),
    ...(lead?.empreendimentoId && !midias.length ? ['Este empreendimento ainda não tem imagem para o WhatsApp: seguem só o texto e o link.'] : []),
    ...(lead?.empreendimentoId && g && !link ? ['A mensagem não leva o link do empreendimento (falta cadastrar o link ou o modelo não o usa).'] : []),
  ];
  const proprioNumero = !!destinatario && !!conexao?.numero && variantesTelefone(conexao.numero).includes(destinatario);
  const conteudo = { corretorId, leadId: lead?.id ?? null, texto: g?.texto ?? '', segunda: g?.segunda ?? null, midias, destinatario };
  return {
    pronto: !impedimentos.length,
    impedimentos,
    avisos,
    referencia: lead ? { mdvop: lead.mdvop, empreendimento: lead.empreendimento?.nomeComercial ?? lead.empreendimento?.nome ?? lead.empreendimentoTexto, aceitoEm: (lead.aceitoEm ?? lead.detectadoEm).toISOString() } : null,
    destinatario,
    /** O número conectado é o mesmo do teste: a mensagem aparece na conversa "Você". */
    proprioNumero,
    texto: g?.texto ?? null,
    segunda: g?.segunda ?? null,
    imagens: midias.map((m) => m.url),
    link,
    modelo: g?.modelo.nome ?? null,
    assinatura: assinar(conteudo),
    /** O envio de verdade, ao cliente deste lead. */
    cliente: lead ? await previaParaCliente(lead.id) : null,
  };
}

const enviando = new Set<string>();

type Usuario = { id: string; nome: string };

export async function enviarTeste(corretorId: string, assinatura: string, usuario: Usuario) {
  const previa = await previaTeste(corretorId);
  if (!previa.pronto) throw conflito(previa.impedimentos[0], 'TESTE_INDISPONIVEL');
  if (previa.assinatura !== assinatura) throw conflito('A mensagem mudou desde a prévia. Confira a nova prévia antes de enviar.', 'PREVIA_MUDOU');
  return enviarCopiaDeTeste(corretorId, { texto: previa.texto!, segunda: previa.segunda, imagens: previa.imagens, referencia: previa.referencia?.mdvop ?? null }, usuario);
}

/** Envia ao número de teste do servidor, e só a ele. O resultado fica na conexão: nenhum cliente é alterado. */
async function enviarCopiaDeTeste(corretorId: string, c: { texto: string; segunda: string | null; imagens: string[]; referencia: string | null }, usuario: Usuario) {
  const destinatario = AMBIENTE.whatsappTesteNumero;
  if (!destinatario) throw conflito('O número de teste não está configurado no servidor (WHATSAPP_TESTE_NUMERO).', 'TESTE_INDISPONIVEL');
  if (enviando.has(corretorId)) throw conflito('Já existe um teste em andamento.', 'EM_ANDAMENTO');
  enviando.add(corretorId);
  try {
    const db = getPrisma();
    const conexao = await lerConexao(corretorId);
    const proprioNumero = !!conexao?.numero && variantesTelefone(conexao.numero).includes(destinatario);
    const anterior = conexao?.ultimoTeste as unknown as UltimoTeste | null | undefined;
    if (anterior && anterior.status !== 'FALHOU' && Date.now() - Date.parse(anterior.iniciadoEm) < ESPERA_ENTRE_TESTES_MS) throw conflito('Um teste acabou de ser enviado. Aguarde alguns segundos para repetir.', 'EM_ANDAMENTO');

    const imagens = [];
    for (const url of c.imagens) {
      try {
        imagens.push(await baixarImagem(url));
      } catch (e) {
        throw conflito(`Nada foi enviado: não foi possível abrir a imagem do empreendimento (${safeError(e)}).`, 'IMAGEM');
      }
    }
    const p = await conexoesWhatsapp.preparar(corretorId, destinatario, montarPartes(c.texto, imagens));
    if ('recusa' in p) throw conflito(`Nada foi enviado: ${p.recusa.erro}`, p.recusa.codigo);
    // As duas ficam prontas antes de sair a primeira: um problema no preparo não deixa o teste pela metade.
    const p2 = c.segunda ? await conexoesWhatsapp.preparar(corretorId, destinatario, montarPartes(c.segunda, [])) : null;
    if (p2 && 'recusa' in p2) throw conflito(`Nada foi enviado: ${p2.recusa.erro}`, p2.recusa.codigo);

    const teste: UltimoTeste = { mensagemId: p.mensagemId, status: 'ENVIANDO', iniciadoEm: new Date().toISOString(), por: usuario.nome, destinatario, referencia: c.referencia, proprioNumero, erro: null, segunda: p2 ? 'ENVIANDO' : null, enviadaEm: null, entregueEm: null, lidaEm: null };
    await db.conexaoWhatsapp.update({ where: { corretorId }, data: { ultimoTeste: teste as unknown as Prisma.InputJsonObject } });
    const r = await p.enviar();
    if (r.ok) await registrarStatusTeste(corretorId, { mensagemId: p.mensagemId, status: 'ENVIADA' });
    else await mudarTeste(corretorId, p.mensagemId, (t) => (t.status === 'ENVIANDO' ? { ...t, status: r.incerto ? 'INCERTO' : 'FALHOU', erro: r.incerto ? 'O WhatsApp não confirmou a tempo. Confira o celular de teste antes de repetir.' : (erroDoWhatsapp(r.codigo).erro ?? null) } : t));
    // A segunda só sai se a primeira foi aceita.
    const r2 = r.ok && p2 ? await p2.enviar() : null;
    const segunda = !p2 ? null : r2?.ok ? 'ENVIADA' : r2?.incerto ? 'INCERTO' : 'FALHOU';
    if (p2) await mudarTeste(corretorId, p.mensagemId, (t) => ({ ...t, segunda }));
    await registrarAlteracao({ usuario, corretorId, acao: 'whatsapp_teste', entidade: 'integracao', entidadeId: 'WHATSAPP', titulo: r.ok ? 'Teste de envio pelo WhatsApp aceito' : 'Teste de envio pelo WhatsApp não confirmado', descricao: `Referência: ${c.referencia ?? 'sem código'}. Enviado somente ao número de teste.`, evento: 'conexao' });
    const final = (await lerConexao(corretorId))!.ultimoTeste as unknown as UltimoTeste;
    const ok = ['ENVIADA', 'ENTREGUE', 'LIDA'].includes(final.status);
    const onde = proprioNumero ? `O número de teste (${destinatario}) é o mesmo que está conectado: ela não chega como mensagem nova, fica na conversa com você mesma, sem notificação.` : `Confira o celular ${destinatario}.`;
    return { ok, status: final.status, mensagem: ok ? `O WhatsApp aceitou ${segunda === 'ENVIADA' ? 'as duas mensagens' : 'a mensagem'} de teste${r.extrasFalhas ? ', mas a segunda imagem não foi' : ''}${segunda && segunda !== 'ENVIADA' ? ', mas a segunda mensagem, com o link, não foi confirmada' : ''}. ${onde}` : (final.erro ?? 'O teste não foi confirmado.') };
  } finally {
    enviando.delete(corretorId);
  }
}

const ORDEM: StatusTeste[] = ['ENVIANDO', 'INCERTO', 'ENVIADA', 'ENTREGUE', 'LIDA'];

/** As confirmações chegam a qualquer momento, inclusive durante o envio: uma alteração por vez. */
async function mudarTeste(corretorId: string, mensagemId: string, mudar: (t: UltimoTeste) => UltimoTeste): Promise<boolean> {
  const achou = await getPrisma().$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "conexoes_whatsapp" WHERE "corretor_id" = ${corretorId}::uuid FOR UPDATE`;
    const t = (await tx.conexaoWhatsapp.findUnique({ where: { corretorId }, select: { ultimoTeste: true } }))?.ultimoTeste as unknown as UltimoTeste | null | undefined;
    if (t?.mensagemId !== mensagemId) return false;
    await tx.conexaoWhatsapp.update({ where: { corretorId }, data: { ultimoTeste: mudar(t) as unknown as Prisma.InputJsonObject } });
    return true;
  });
  if (achou) publicar({ tipo: 'conexao', corretorId });
  return achou;
}

/** true = a confirmação era do teste (não é de nenhum cliente). O status só avança. */
export function registrarStatusTeste(corretorId: string, a: AvisoStatus): Promise<boolean> {
  const agora = new Date().toISOString();
  return mudarTeste(corretorId, a.mensagemId, (t) => {
    if (a.status === 'FALHOU') return t.status === 'ENTREGUE' || t.status === 'LIDA' ? t : { ...t, status: 'FALHOU', erro: erroDoWhatsapp(a.codigo).erro ?? null };
    const datas = { enviadaEm: t.enviadaEm ?? agora, ...(a.status === 'ENTREGUE' ? { entregueEm: t.entregueEm ?? agora } : {}), ...(a.status === 'LIDA' ? { lidaEm: t.lidaEm ?? agora } : {}) };
    return { ...t, ...datas, ...(ORDEM.indexOf(a.status) > ORDEM.indexOf(t.status) ? { status: a.status, erro: null } : {}) };
  });
}
