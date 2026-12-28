/** Variáveis disponíveis no editor de mensagens (a API preenche com dados APROVADOS do banco). */
export const VARIAVEIS = [
  { chave: 'saudacao', descricao: 'Bom dia / Boa tarde / Boa noite', exemplo: 'Boa tarde' },
  { chave: 'primeiro_nome', descricao: 'Primeiro nome do cliente', exemplo: 'Mariana' },
  { chave: 'nome_cliente', descricao: 'Nome completo do cliente', exemplo: 'Mariana Souza' },
  { chave: 'nome_corretor', descricao: 'Nome da corretora', exemplo: 'Dione Menezes' },
  { chave: 'empreendimento', descricao: 'Nome do empreendimento', exemplo: 'Mood Sol Bahia' },
  { chave: 'localizacao', descricao: 'Bairro e cidade', exemplo: 'Patamares, Salvador' },
  { chave: 'metragem', descricao: 'Faixa de metragem', exemplo: 'de 53 a 90 m²' },
  { chave: 'quartos', descricao: 'Opções de quartos', exemplo: '2 e 3 quartos' },
  { chave: 'informacoes', descricao: 'Informações do book (adapta-se ao que existe)', exemplo: 'Apartamentos de 2 e 3 quartos, de 53 a 90 m², em Patamares, Salvador, com piscina com raia, academia, coworking e muito mais.' },
  { chave: 'diferenciais', descricao: 'Principais diferenciais', exemplo: 'piscina com raia, coworking e academia' },
  { chave: 'link_empreendimento', descricao: 'Página oficial do empreendimento no site', exemplo: 'https://mdioneimoveis.com.br/#empreendimento/rive' },
  { chave: 'descricao_whatsapp', descricao: 'Descrição escrita para o WhatsApp no cadastro do empreendimento', exemplo: 'Apartamentos de 2 e 3 quartos com vista para o mar.' },
] as const;

export type ChaveVariavel = (typeof VARIAVEIS)[number]['chave'];

/** Substitui {variavel}; variáveis sem valor ficam marcadas para o usuário perceber. */
export function preencher(corpo: string, valores: Record<string, string | null | undefined>): { texto: string; faltando: string[] } {
  const faltando = new Set<string>();
  const texto = corpo.replace(/\{([a-z_]+)\}/g, (orig, chave: string) => {
    const v = valores[chave];
    if (v === undefined) return orig;
    if (v === null || v === '') {
      faltando.add(chave);
      return `[${chave}]`;
    }
    return v;
  });
  return { texto, faltando: [...faltando] };
}
