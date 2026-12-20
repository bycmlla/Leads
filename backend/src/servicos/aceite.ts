/**
 * Aceite automático de leads — escolha da corretora (card da visão geral):
 *   • ATIVADO_24H — robô Online e aceitando a qualquer hora;
 *   • DESATIVADO  — robô fica Offline no portal e não aceita;
 *   • PLANTOES    — liga sozinho no início de cada plantão e desliga no fim.
 *
 * Plantões no fuso de Brasília, guardados como instantes absolutos (inicio/fim): um plantão das 22:00 às 06:00
 * termina no dia seguinte. A configuração vale para o executor (gerenciador) também depois de reinícios, porque
 * tudo fica no banco. Pausa/férias definidas pelo suporte continuam valendo por cima da escolha.
 *
 * Para a corretora nada técnico aparece: só a escolha, os plantões e um estado real em linguagem simples.
 */
import { getPrisma } from '../db/client';
import { gerenciador } from '../automacao/manager';
import { motivoBloqueio } from '../automacao/catalogo';
import { publicar } from '../servidor/eventos';
import { conflito, invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao } from './atividades';
import { garantirConfiguracao } from './horarios';
import { configurarAutomacao } from './operacao';
import { conexoesDoCorretor } from './integracoes';
import { FUSO_PLANTOES, hhmm, pausaDaCorretora, quando, situacaoPlantoes, type ModoAceite } from './plantoes';
import { diaLocal, instanteLocal, somarDias } from './tempo';

export { FUSO_PLANTOES, type ModoAceite };

type Ator = { id: string; nome: string };

const DURACAO_MAXIMA_MS = 24 * 3600_000;

export interface PlantaoApi {
  id: string;
  inicio: string;
  fim: string;
  /** Dia (AAAA-MM-DD) e horas (HH:MM) no fuso de Brasília, para exibir e editar. */
  data: string;
  horaInicio: string;
  horaFim: string;
  atravessaMeiaNoite: boolean;
  observacao: string | null;
  emAndamento: boolean;
}

function plantaoApi(p: { id: string; inicio: Date; fim: Date; observacao: string | null }, agora: Date): PlantaoApi {
  return {
    id: p.id,
    inicio: p.inicio.toISOString(),
    fim: p.fim.toISOString(),
    data: diaLocal(p.inicio, FUSO_PLANTOES),
    horaInicio: hhmm(p.inicio),
    horaFim: hhmm(p.fim),
    atravessaMeiaNoite: diaLocal(p.fim, FUSO_PLANTOES) !== diaLocal(p.inicio, FUSO_PLANTOES) && hhmm(p.fim) !== '00:00',
    observacao: p.observacao,
    emAndamento: p.inicio <= agora && agora < p.fim,
  };
}

// ----------------------------------------------------------------------------- leitura para o card

export type EstadoReal = 'CAPTANDO' | 'CONECTANDO' | 'SEM_CONEXAO' | 'AGUARDANDO_PLANTAO' | 'DESATIVADO' | 'PAUSADO_SUPORTE';

export async function carregarAceite(corretorId: string, agora = new Date()) {
  const db = getPrisma();
  const cfg = await garantirConfiguracao(db, corretorId);
  const modo = cfg.modoAceite as ModoAceite;
  const [{ vigente, proximo, futuros }, s, autos, conexoes] = await Promise.all([
    situacaoPlantoes(corretorId, agora),
    gerenciador.situacao(corretorId),
    db.automacaoCorretor.findMany({ where: { corretorId, chave: { in: ['monitoramento_portal', 'manter_online', 'aceite_automatico'] } } }),
    conexoesDoCorretor(corretorId),
  ]);
  const por = new Map(autos.map((a) => [a.chave, a]));
  const ligadas = ['monitoramento_portal', 'manter_online', 'aceite_automatico'].every((c) => por.get(c)?.habilitada) && !motivoBloqueio('aceite_automatico');
  const mon = por.get('monitoramento_portal');
  const portal = conexoes.portal;

  let estado: EstadoReal;
  let mensagem: string;
  if (modo === 'DESATIVADO') {
    estado = 'DESATIVADO';
    mensagem = 'Os leads não estão sendo aceitos automaticamente.';
  } else if (motivoBloqueio('aceite_automatico')) {
    estado = 'PAUSADO_SUPORTE';
    mensagem = 'Sua escolha está salva. O aceite automático ainda não foi liberado pela equipe de suporte.';
  } else if (!s.operacaoAtiva || s.pausadaAte || (s.motivoPausa && !pausaDaCorretora(s.motivoPausa))) {
    estado = 'PAUSADO_SUPORTE';
    mensagem = 'Sua escolha está salva, mas o atendimento automático foi pausado pela equipe de suporte. Ele volta sozinho quando a pausa terminar.';
  } else if (modo === 'PLANTOES' && !vigente) {
    estado = 'AGUARDANDO_PLANTAO';
    mensagem = proximo ? `Aguardando o próximo plantão: ${quando(proximo.inicio)}.` : 'Cadastre um plantão para o aceite automático começar.';
  } else if (!ligadas) {
    estado = 'CONECTANDO';
    mensagem = 'Preparando o aceite automático…';
  } else if (mon?.estado === 'ATIVO' && portal.presenca === 'ONLINE') {
    estado = 'CAPTANDO';
    mensagem = modo === 'PLANTOES' ? `Captando leads no plantão até ${hhmm(vigente!.fim)}.` : 'Captando leads agora. Você está Online no GO MD.';
  } else if (mon?.estado === 'INICIANDO' || (mon?.estado === 'ATIVO' && portal.presenca !== 'ONLINE')) {
    estado = 'CONECTANDO';
    mensagem = 'Conectando ao GO MD e ficando Online. Isso leva cerca de um minuto.';
  } else {
    estado = 'SEM_CONEXAO';
    mensagem = 'O aceite está ativado, mas no momento não há conexão com o GO MD. Estamos tentando reconectar automaticamente; nenhuma ação é necessária da sua parte.';
  }

  return {
    modo,
    fuso: FUSO_PLANTOES,
    estado,
    mensagem,
    plantaoAtual: vigente && vigente.inicio <= agora ? plantaoApi(vigente, agora) : null,
    proximosPlantoes: futuros.filter((p) => p.inicio > agora).slice(0, 30).map((p) => plantaoApi(p, agora)),
    atualizadoEm: agora.toISOString(),
  };
}

// ----------------------------------------------------------------------------- escrita

/** Salva a escolha e cuida das dependências: monitoramento do portal, presença Online e aceite automático. */
export async function definirModo(corretorId: string, modo: ModoAceite, usuario: Ator) {
  const db = getPrisma();
  const antes = await garantirConfiguracao(db, corretorId);
  await db.configuracaoCorretor.update({ where: { corretorId }, data: { modoAceite: modo, ...(modo === 'ATIVADO_24H' ? { funcionamento24h: true } : {}) } });
  // Liga monitoramento e Online junto. Se o servidor ainda não libera ações reais no portal, a escolha fica salva.
  if (modo !== 'DESATIVADO' && !motivoBloqueio('aceite_automatico')) await configurarAutomacao(corretorId, 'aceite_automatico', true, usuario);
  if (antes.modoAceite !== modo) {
    const rotulo = { ATIVADO_24H: 'Ativado 24 horas', DESATIVADO: 'Desativado', PLANTOES: 'Apenas nos plantões' }[modo];
    await registrarAlteracao({ usuario, corretorId, acao: 'modo_aceite', entidade: 'configuracao', entidadeId: corretorId, titulo: `Aceite automático: ${rotulo}`, antes: { modo: antes.modoAceite }, depois: { modo }, evento: 'automacao' });
  }
  gerenciador.cutucar();
  publicar({ tipo: 'automacao', corretorId });
  return carregarAceite(corretorId);
}

export interface EntradaPlantao {
  data: string; // AAAA-MM-DD (Brasília)
  horaInicio: string; // HH:MM
  horaFim: string; // HH:MM — menor ou igual ao início = termina no dia seguinte
  observacao?: string | null;
}

function periodo(d: EntradaPlantao) {
  const inicio = instanteLocal(d.data, d.horaInicio, FUSO_PLANTOES);
  const diaFim = d.horaFim <= d.horaInicio ? somarDias(d.data, 1) : d.data;
  const fim = instanteLocal(diaFim, d.horaFim, FUSO_PLANTOES);
  if (fim.getTime() - inicio.getTime() > DURACAO_MAXIMA_MS) throw invalido('Um plantão pode durar no máximo 24 horas.');
  return { inicio, fim };
}

async function validar(corretorId: string, inicio: Date, fim: Date, exceto?: string) {
  if (fim <= new Date()) throw invalido('Este plantão já terminou. Escolha uma data e um horário futuros.');
  const sobreposto = await getPrisma().plantao.findFirst({ where: { corretorId, id: exceto ? { not: exceto } : undefined, inicio: { lt: fim }, fim: { gt: inicio } } });
  if (sobreposto) throw conflito(`Já existe um plantão nesse horário (${quando(sobreposto.inicio)} até ${hhmm(sobreposto.fim)}).`, 'PLANTAO_SOBREPOSTO');
}

export async function criarPlantao(corretorId: string, d: EntradaPlantao, usuario: Ator) {
  const { inicio, fim } = periodo(d);
  await validar(corretorId, inicio, fim);
  const p = await getPrisma().plantao.create({ data: { corretorId, inicio, fim, observacao: d.observacao?.trim() || null } });
  await registrarAlteracao({ usuario, corretorId, acao: 'plantao_criado', entidade: 'plantao', entidadeId: p.id, titulo: 'Plantão cadastrado', descricao: `${quando(inicio)} até ${hhmm(fim)}`, evento: 'automacao' });
  gerenciador.cutucar();
  return carregarAceite(corretorId);
}

async function plantaoDoCorretor(corretorId: string, id: string) {
  const p = await getPrisma().plantao.findFirst({ where: { id, corretorId } });
  if (!p) throw naoEncontrado('Plantão');
  return p;
}

export async function editarPlantao(corretorId: string, id: string, d: EntradaPlantao, usuario: Ator) {
  const antes = await plantaoDoCorretor(corretorId, id);
  const { inicio, fim } = periodo(d);
  await validar(corretorId, inicio, fim, id);
  await getPrisma().plantao.update({ where: { id }, data: { inicio, fim, observacao: d.observacao?.trim() || null } });
  await registrarAlteracao({ usuario, corretorId, acao: 'plantao_editado', entidade: 'plantao', entidadeId: id, titulo: 'Plantão alterado', antes: { inicio: antes.inicio, fim: antes.fim }, depois: { inicio, fim }, evento: 'automacao' });
  gerenciador.cutucar();
  return carregarAceite(corretorId);
}

export async function removerPlantao(corretorId: string, id: string, usuario: Ator) {
  const p = await plantaoDoCorretor(corretorId, id);
  await getPrisma().plantao.delete({ where: { id } });
  await registrarAlteracao({ usuario, corretorId, acao: 'plantao_removido', entidade: 'plantao', entidadeId: id, titulo: 'Plantão excluído', descricao: `${quando(p.inicio)} até ${hhmm(p.fim)}`, evento: 'automacao' });
  gerenciador.cutucar();
  return carregarAceite(corretorId);
}
