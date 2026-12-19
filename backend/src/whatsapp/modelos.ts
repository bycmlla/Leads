/**
 * Modelos (templates) da mensagem inicial — no formato da API oficial do WhatsApp (Cloud API):
 * corpo com parâmetros posicionais {{1}}, {{2}}…; os textos precisam ser submetidos e APROVADOS
 * pela Meta antes do uso. O envio NÃO está implementado nesta etapa.
 */
import type { CategoriaModeloWhatsapp } from '../generated/prisma/enums';

export interface DefinicaoModelo {
  nome: string;
  idioma: string;
  categoria: CategoriaModeloWhatsapp;
  corpo: string;
  variaveis: { posicao: number; descricao: string; exemplo: string }[];
}

export const MODELO_EMPREENDIMENTO: DefinicaoModelo = {
  nome: 'lead_boas_vindas_empreendimento',
  idioma: 'pt_BR',
  categoria: 'MARKETING',
  corpo:
    'Olá, {{1}}! Aqui é {{2}}, especialista Moura Dubeux. Recebi seu interesse no {{3}}: {{4}}. Posso te enviar mais detalhes, plantas e condições?',
  variaveis: [
    { posicao: 1, descricao: 'Primeiro nome do cliente', exemplo: 'Maria' },
    { posicao: 2, descricao: 'Nome do corretor', exemplo: 'Ana' },
    { posicao: 3, descricao: 'Nome comercial do empreendimento (cadastro aprovado)', exemplo: 'Residencial Exemplo' },
    { posicao: 4, descricao: 'Resumo curto aprovado (uma linha)', exemplo: 'apartamentos de 2 e 3 quartos com piscina e academia' },
  ],
};

export const MODELO_GENERICO: DefinicaoModelo = {
  nome: 'lead_boas_vindas_generico',
  idioma: 'pt_BR',
  categoria: 'MARKETING',
  corpo: 'Olá, {{1}}! Aqui é {{2}}, especialista Moura Dubeux. Recebi seu interesse em nossos empreendimentos. Posso te ajudar a encontrar o imóvel ideal?',
  variaveis: [
    { posicao: 1, descricao: 'Primeiro nome do cliente', exemplo: 'Maria' },
    { posicao: 2, descricao: 'Nome do corretor', exemplo: 'Ana' },
  ],
};

export const MODELOS_PADRAO = [MODELO_EMPREENDIMENTO, MODELO_GENERICO];

/** Regras de parâmetro de template da Cloud API: não vazio, sem quebra de linha/tabulação, sem 4+ espaços seguidos. */
export function validarParametro(valor: string): string | null {
  if (!valor.trim()) return 'parâmetro vazio';
  if (/[\n\t]/.test(valor)) return 'parâmetro com quebra de linha ou tabulação';
  if (/ {4,}/.test(valor)) return 'parâmetro com 4 ou mais espaços seguidos';
  if (valor.length > 1024) return 'parâmetro com mais de 1024 caracteres';
  return null;
}

export function renderizar(modelo: DefinicaoModelo, parametros: string[]): string {
  return modelo.corpo.replace(/\{\{(\d+)\}\}/g, (_, i) => parametros[Number(i) - 1] ?? `{{${i}}}`);
}
