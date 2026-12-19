/**
 * Dicionários usados na interpretação dos books. Cada item só é registrado se o termo
 * aparecer no documento (texto ou OCR) — nada é inferido.
 */
import type { CategoriaInfoComercial } from '../generated/prisma/enums';

export interface TermoDicionario {
  chave: string;
  rotulo: string;
  categoria: CategoriaInfoComercial;
  /** Testado sobre o texto normalizado (minúsculas, sem acentos). */
  re: RegExp;
}

const t = (categoria: CategoriaInfoComercial, chave: string, rotulo: string, re: RegExp): TermoDicionario => ({ categoria, chave, rotulo, re });

export const TERMOS: TermoDicionario[] = [
  // ----------------------------------------------------------------- lazer
  t('LAZER', 'piscina_raia', 'Piscina com raia', /piscina (adulto )?com raia|raia de \d{2} ?m|raia de natacao/),
  t('LAZER', 'piscina_borda_infinita', 'Piscina com borda infinita', /borda infinita/),
  t('LAZER', 'piscina_aquecida', 'Piscina aquecida', /piscina (coberta e )?aquecida/),
  t('LAZER', 'piscina_coberta', 'Piscina coberta', /piscina coberta/),
  t('LAZER', 'piscina_infantil', 'Piscina infantil', /piscina infantil|piscina kids/),
  t('LAZER', 'piscina_adulto', 'Piscina adulto', /piscina adulto/),
  t('LAZER', 'piscina', 'Piscina', /\bpiscinas?\b/),
  t('LAZER', 'deck_molhado', 'Deck molhado', /deck molhado|prainha/),
  t('LAZER', 'solarium', 'Solário', /solario|solarium|deck solar/),
  t('LAZER', 'hidromassagem', 'Hidromassagem', /hidromassagem|jacuzzi|\bhidro\b|ofuro/),
  t('LAZER', 'academia', 'Academia', /\bacademia\b|fitness center|espaco fitness|\bgym\b/),
  t('LAZER', 'fitness_externo', 'Fitness externo', /fitness externo|academia externa|crossfit|funcional externo/),
  t('LAZER', 'salao_festas', 'Salão de festas', /salao de festas?/),
  t('LAZER', 'espaco_gourmet', 'Espaço gourmet', /espaco gourmet|gourmet (piscina|externo|interno|coberto)|(?<!(varanda|terraco|bancada|cozinha) )\bgourmet\b/),
  t('LAZER', 'churrasqueira', 'Churrasqueira', /churrasqueira|espaco churrasco|\bbbq\b|barbecue/),
  t('LAZER', 'forno_pizza', 'Forno de pizza', /forno de pizza|forno a lenha/),
  t('LAZER', 'brinquedoteca', 'Brinquedoteca', /brinquedoteca|kids club|espaco kids|sala kids/),
  t('LAZER', 'playground', 'Playground', /playground|parquinho/),
  t('LAZER', 'quadra_beach_tennis', 'Quadra de beach tennis', /beach ?tennis/),
  t('LAZER', 'quadra_tenis', 'Quadra de tênis', /quadra de tenis/),
  t('LAZER', 'quadra_areia', 'Quadra de areia', /quadra de areia/),
  t('LAZER', 'quadra', 'Quadra recreativa/poliesportiva', /quadra (recreativa|poliesportiva|esportiva|multiuso)|\bquadras?\b/),
  t('LAZER', 'sauna', 'Sauna', /\bsauna\b/),
  t('LAZER', 'spa', 'Spa', /\bspa\b/),
  t('LAZER', 'sala_massagem', 'Sala de massagem', /sala de massagem|massagem/),
  t('LAZER', 'espaco_zen', 'Espaço zen/yoga', /espaco zen|\byoga\b|pilates|meditacao/),
  t('LAZER', 'salao_jogos', 'Salão de jogos', /salao de jogos|sala de jogos|game ?room|espaco games?/),
  t('LAZER', 'cinema', 'Cinema', /\bcinema\b|home theater|sala de cinema/),
  t('LAZER', 'espaco_teen', 'Espaço teen', /espaco teen|\bteen\b|espaco jovem/),
  t('LAZER', 'redario', 'Redário', /redario/),
  t('LAZER', 'pet_place', 'Pet place', /pet ?place|espaco pet|pet ?park|pet ?care|pet ?wash/),
  t('LAZER', 'rooftop', 'Rooftop', /rooftop|roof top/),
  t('LAZER', 'mirante', 'Mirante', /\bmirante\b/),
  t('LAZER', 'lounge', 'Lounge', /\blounge\b/),
  t('LAZER', 'bar', 'Bar', /bar da piscina|bar molhado|pool ?bar|\bpub\b|espaco bar/),
  t('LAZER', 'quiosque', 'Quiosque', /quiosque/),
  t('LAZER', 'praca', 'Praça', /praca (de convivencia|central|interna|molhada|de leitura|zen|do fogo|de eventos)|pracas? (com|para)/),
  t('LAZER', 'horta', 'Horta', /\bhorta\b|pomar/),
  t('LAZER', 'pista_caminhada', 'Pista de caminhada/cooper', /pista de (cooper|caminhada|corrida)|cooper/),
  t('LAZER', 'firepit', 'Fire pit / lareira externa', /fire ?pit|fogo de chao|lareira/),
  t('LAZER', 'adega', 'Adega', /\badega\b/),
  t('LAZER', 'beach_club', 'Beach club', /beach club/),
  t('LAZER', 'restaurante', 'Restaurante', /restaurante/),
  t('LAZER', 'lago', 'Lago', /\blagos?\b/),
  t('LAZER', 'trilha', 'Trilha', /\btrilhas?\b/),
  t('LAZER', 'bosque', 'Bosque', /\bbosque\b/),
  t('LAZER', 'espaco_beleza', 'Espaço beleza', /espaco beleza|beauty|salao de beleza/),
  // ----------------------------------------------------------------- serviços
  t('SERVICO', 'coworking', 'Coworking', /co ?working|co ?living|sala de reuni/),
  t('SERVICO', 'lavanderia', 'Lavanderia', /lavanderia/),
  t('SERVICO', 'mini_market', 'Mini market', /mini ?market|minimercado|market place|conveniencia/),
  t('SERVICO', 'pay_per_use', 'Serviços pay-per-use', /pay ?per ?use/),
  t('SERVICO', 'concierge', 'Concierge', /concierge/),
  t('SERVICO', 'recepcao', 'Recepção / lobby', /recepcao|\blobby\b/),
  t('SERVICO', 'portaria_24h', 'Portaria 24h', /portaria 24|seguranca 24|vigilancia 24/),
  t('SERVICO', 'delivery', 'Espaço delivery / locker', /delivery|locker|armario inteligente/),
  t('SERVICO', 'bicicletario', 'Bicicletário', /bicicletario|bike ?sharing|bicicletas? compartilhad/),
  t('SERVICO', 'lava_rapido', 'Lava-jato / car wash', /car ?wash|lava ?jato|lava ?rapido/),
  t('SERVICO', 'housekeeping', 'Housekeeping', /housekeeping|arrumacao/),
  t('SERVICO', 'vaga_aplicativo', 'Vaga para aplicativos', /vagas? (para|de) aplicativ/),
  // ----------------------------------------------------------------- infraestrutura
  t('INFRAESTRUTURA', 'gerador', 'Gerador', /\bgerador/),
  t('INFRAESTRUTURA', 'energia_solar', 'Energia solar', /energia solar|fotovoltaic|placas? solar/),
  t('INFRAESTRUTURA', 'recarga_veiculo_eletrico', 'Ponto de recarga para carro elétrico', /recarga (para|de) (carro|veiculo)s? eletric|carregador (de|para) (carro|veiculo)/),
  t('INFRAESTRUTURA', 'fechadura_eletronica', 'Fechadura eletrônica', /fechadura (eletronica|digital|biometrica)/),
  t('INFRAESTRUTURA', 'irrigacao_inteligente', 'Irrigação inteligente', /irrigacao (inteligente|automatizada)/),
  t('INFRAESTRUTURA', 'reuso_agua', 'Reúso de água', /reuso de agua|reaproveitamento de agua|captacao de agua/),
  t('INFRAESTRUTURA', 'medicao_individual', 'Medição individualizada', /medicao individualizada|medidor individual|hidrometro individual/),
  t('INFRAESTRUTURA', 'wifi_areas_comuns', 'Wi-Fi nas áreas comuns', /wi ?-?fi/),
  t('INFRAESTRUTURA', 'automacao', 'Automação', /automatizad|automacao|smart ?home|casa inteligente/),
  t('INFRAESTRUTURA', 'elevadores', 'Elevadores', /elevador/),
  t('INFRAESTRUTURA', 'infra_ar_condicionado', 'Infraestrutura para ar-condicionado', /infra(estrutura)? para (ar|split)|ponto (de|para) ar condicionado/),
  t('INFRAESTRUTURA', 'deck_park', 'Deck park', /deck ?park/),
  // ----------------------------------------------------------------- diferenciais
  t('DIFERENCIAL', 'vista_mar', 'Vista mar', /vista (para o |pro )?mar|vista panoramica|frente mar|frente para o mar/),
  t('DIFERENCIAL', 'vista_definitiva', 'Vista definitiva', /vista definitiva/),
  t('DIFERENCIAL', 'beira_mar', 'Beira-mar / pé na areia', /beira ?mar|pe na areia|a beira da praia/),
  t('DIFERENCIAL', 'varanda_gourmet', 'Varanda gourmet', /varanda gourmet|terraco gourmet/),
  t('DIFERENCIAL', 'areas_comuns_equipadas', 'Áreas comuns entregues equipadas/decoradas', /areas comuns entregues|entregues (automatizadas, )?mobiliad|entregue[s]? equipad|entregues decorad/),
  t('DIFERENCIAL', 'personalizacao', 'Personalização da unidade', /personaliza(cao|r) (do|o|da|a|seu|sua)? ?(apartamento|unidade|planta)|etapa de personalizacao|programa de personalizacao/),
  t('DIFERENCIAL', 'unidades_garden', 'Unidades garden', /garden/),
  t('DIFERENCIAL', 'cobertura', 'Coberturas', /coberturas? (duplex|linear|com piscina|com terraco)|apartamentos? cobertura|unidades? (de )?cobertura/),
  t('DIFERENCIAL', 'duplex', 'Duplex', /duplex/),
  t('DIFERENCIAL', 'pe_direito_duplo', 'Pé-direito duplo', /pe ?direito duplo/),
  t('DIFERENCIAL', 'sustentabilidade', 'Sustentabilidade', /sustentav|certificacao (leed|aqua|edge)|selo (leed|aqua|edge)/),
  t('DIFERENCIAL', 'paisagismo_assinado', 'Paisagismo assinado', /paisagismo:|projeto de paisagismo|paisagismo assinado/),
];

/** Palavras de páginas de mapa/localização — termos de lazer nessas páginas não são registrados. */
export const PALAVRAS_MAPA = /\b(hospital|colegio|escola|supermercado|farmacia|shopping|padaria|universidade|faculdade|aeroporto|igreja|posto|restaurantes|banco do|caixa economica|parque da cidade|clinica|mercado|feira)\b/g;

/** Trechos jurídicos / avisos padrão que não descrevem o empreendimento. */
export const AVISO_LEGAL = /carater (meramente )?ilustrativ|meramente ilustrativ|imagens? (meramente )?ilustrativ|representac(ao|oes) artistic|sem aviso previo|memorial descritivo|anexadas ao contrato|especificac(ao|oes) tecnica|registro de incorporac|incorporac(ao|oes) registrad|\bcnpj\b|matricula|lei n|regime de administrac|exigencias legais|sofrer (ajustes|alteracoes|variacoes)|nao (sera|serao) entregue|serao entregues conforme|podendo ser adquirid|moveis.*utensilios|r\.i\.|creci/;

export interface Cidade {
  nome: string;
  uf: string;
  re: RegExp;
}

const c = (nome: string, uf: string, re: RegExp): Cidade => ({ nome, uf, re });
export const CIDADES: Cidade[] = [
  c('Recife', 'PE', /\brecife\b/),
  c('Olinda', 'PE', /\bolinda\b/),
  c('Jaboatão dos Guararapes', 'PE', /jaboatao/),
  c('Ipojuca', 'PE', /ipojuca|porto de galinhas|muro alto/),
  c('Cabo de Santo Agostinho', 'PE', /cabo de santo agostinho/),
  c('Paulista', 'PE', /\bpaulista\s*[-/|]?\s*pe\b/),
  c('Salvador', 'BA', /\bsalvador\b/),
  c('Lauro de Freitas', 'BA', /lauro de freitas/),
  c('Camaçari', 'BA', /camacari|guarajuba/),
  c('Mata de São João', 'BA', /mata de sao joao|praia do forte/),
  c('Fortaleza', 'CE', /\bfortaleza\b/),
  c('Caucaia', 'CE', /caucaia|cumbuco/),
  c('Aquiraz', 'CE', /aquiraz|porto das dunas/),
  c('Natal', 'RN', /\bnatal\b/),
  c('Parnamirim', 'RN', /parnamirim\s*[-/|]?\s*rn/),
  c('Tibau do Sul', 'RN', /tibau do sul|pipa\b/),
  c('Maceió', 'AL', /maceio/),
  c('Barra de São Miguel', 'AL', /barra de sao miguel/),
  c('São Miguel dos Milagres', 'AL', /sao miguel dos milagres|milagres\s*[-/|]\s*al/),
  c('Marechal Deodoro', 'AL', /marechal deodoro/),
  c('João Pessoa', 'PB', /joao pessoa/),
  c('Cabedelo', 'PB', /cabedelo/),
  c('Conde', 'PB', /\bconde\s*[-/|]\s*pb/),
  c('Aracaju', 'SE', /aracaju/),
];

/** Bairros conhecidos por cidade (para sugerir o bairro; sempre sujeito a conferência). */
export const BAIRROS: Record<string, string[]> = {
  Recife: ['Boa Viagem', 'Pina', 'Casa Forte', 'Graças', 'Aflitos', 'Espinheiro', 'Parnamirim', 'Madalena', 'Torre', 'Rosarinho', 'Tamarineira', 'Jaqueira', 'Poço da Panela', 'Derby', 'Ilha do Retiro', 'Encruzilhada', 'Casa Amarela', 'Apipucos', 'Monteiro', 'Santana', 'Boa Vista', 'Imbiribeira', 'Ipsep', 'Setúbal', 'Hipódromo', 'Zumbi', 'Cordeiro', 'Várzea', 'Iputinga', 'Campo Grande', 'Bairro do Recife', 'Santo Amaro'],
  Salvador: ['Caminho das Árvores', 'Costa Azul', 'Pituba', 'Rio Vermelho', 'Horto Florestal', 'Graça', 'Barra', 'Ondina', 'Itaigara', 'Patamares', 'Piatã', 'Armação', 'Jaguaribe', 'Stiep', 'Imbuí', 'Candeal', 'Alphaville', 'Paralela', 'Itapuã', 'Stella Maris', 'Vitória', 'Canela', 'Brotas', 'Federação', 'Garcia', 'Pituaçu', 'Boca do Rio', 'Jardim Armação', 'Amaralina', 'Comércio'],
  Fortaleza: ['Meireles', 'Aldeota', 'Mucuripe', 'Praia de Iracema', 'Iracema', 'Cocó', 'Guararapes', 'Dionísio Torres', 'Varjota', 'Papicu', 'Praia do Futuro', 'Engenheiro Luciano Cavalcante', 'Edson Queiroz', 'Fátima', 'Centro'],
  Natal: ['Ponta Negra', 'Tirol', 'Petrópolis', 'Lagoa Nova', 'Capim Macio', 'Areia Preta', 'Candelária', 'Barro Vermelho', 'Nova Parnamirim', 'Neópolis'],
  Maceió: ['Ponta Verde', 'Pajuçara', 'Jatiúca', 'Cruz das Almas', 'Jacarecica', 'Guaxuma', 'Mangabeiras', 'Farol', 'Garça Torta', 'Riacho Doce', 'Ipioca', 'Murilópolis', 'Stella Maris', 'Poço', 'Gruta de Lourdes', 'Pinheiro'],
  'João Pessoa': ['Cabo Branco', 'Tambaú', 'Manaíra', 'Altiplano', 'Bessa', 'Miramar', 'Brisamar', 'Jardim Oceania', 'Aeroclube', 'Ponta do Seixas', 'Torre', 'Tambauzinho', 'Expedicionários', 'Estados'],
  Caucaia: ['Cumbuco'],
  Aquiraz: ['Porto das Dunas', 'Prainha'],
  Camaçari: ['Guarajuba'],
  Ipojuca: ['Porto de Galinhas', 'Muro Alto'],
};

export const MESES: Record<string, number> = {
  jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12,
};
