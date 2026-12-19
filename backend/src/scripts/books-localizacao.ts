/**
 * Correção/confirmação de bairro e cidade, conferidos no TEXTO dos books (a extração automática deduz o bairro
 * pela palavra mais citada e erra, ex.: "Torre" do prédio). Sem --aplicar, só mostra o que mudaria.
 *   npx tsx src/scripts/books-localizacao.ts [--aplicar]
 * Os campos passam a ser "manuais": entram nas mensagens e uma nova importação não os sobrescreve.
 */
import { disconnectPrisma, getPrisma } from '../db/client';
import { registrarAuditoria } from '../db/repositorio';
import { safeError } from '../lib/redact';

type Local = [nome: string, bairro: string | null, cidade?: string, estado?: string];

const CORRECOES: Local[] = [
  ['Salvador 220', 'Rio Vermelho', 'Salvador', 'BA'], // "Rua Fonte do Boi, 220, Rio Vermelho, Salvador"
  ['Rivê', 'Rio Vermelho', 'Salvador', 'BA'], // "Um novo olhar sobre o Rio Vermelho"
  ['Beach Class Natal', 'Capim Macio', 'Natal', 'RN'], // "Rua Doutor Hernani Hugo Gomes, 2930 - Capim Macio"
  ['Les Amis', 'Lagoa Nova', 'Natal', 'RN'], // "o Les Amis Lagoa Nova"; Av. Amintas Barros / Av. Jaguarari
  ['Mirante Ruy Carneiro', 'Jardim Luna', 'João Pessoa', 'PB'], // "no bairro do Jardim Luna"
  ['Concept Jardins', 'Jardins', 'Aracaju', 'SE'], // "JARDINS Um bairro onde…"; Av. Dr. José Machado de Souza
  // Palavra comum lida como bairro; o book não informa o bairro com clareza.
  ['Arthur Bruno Schwambach', null],
  ['Beach Class Milagres', null],
  ['Casa Moser', null],
  ['Lucena Plaza', null],
  ['Mood Aurora', null],
  ['Moura Dubeux Plaza', null],
];
/** Bairro já cadastrado e confirmado por endereço ou frase explícita do book. */
const CONFIRMADOS = [
  'Beach Class Cumbuco', 'Beach Class Iracema', 'Beach Class Jaguaribe', 'Beach Class Ponta Negra', 'Beach Class Rio Vermelho', 'Casa Boris', 'Casa Sombreiros',
  'Concept Jatiúca', 'Concept Joao Pessoa', 'Elleve Horto', 'Infinity Recife', 'Miraflor', 'Mirat Martins de Sá', 'Mood Candelária', 'Mood Club', 'Mood Colina',
  'Mood Costa Azul', 'Mood Jacarecica', 'Mood Murilópolis', 'Mood Parque das Dunas', 'Poème Horto', 'Traíri 517', 'Vivant',
];

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const db = getPrisma();
  const itens: Local[] = [...CORRECOES, ...CONFIRMADOS.map((n): Local => [n, '='])];
  for (const [nome, bairro, cidade, estado] of itens) {
    const e = await db.empreendimento.findFirst({ where: { nome } });
    if (!e) throw new Error(`Empreendimento não encontrado: ${nome}`);
    const antes = { bairro: e.bairro, cidade: e.cidade, estado: e.estado };
    const depois = { bairro: bairro === '=' ? e.bairro : bairro, cidade: cidade ?? e.cidade, estado: estado ?? e.estado };
    const campos = ['bairro', ...(cidade ? ['cidade', 'estado'] : [])];
    const f = (x: typeof antes) => `${x.bairro ?? '—'}, ${x.cidade ?? '—'}/${x.estado ?? '—'}`;
    console.log(bairro === '=' ? `confirma  ${nome}: ${f(depois)}` : `corrige   ${nome}: ${f(antes)}  →  ${f(depois)}`);
    if (!aplicar) continue;
    await db.$transaction(async (tx) => {
      await tx.empreendimento.update({ where: { id: e.id }, data: { ...depois, camposManuais: [...new Set([...e.camposManuais, ...campos])] } });
      await registrarAuditoria(tx, { ator: 'SISTEMA', acao: 'localizacao_conferida', entidade: 'empreendimento', entidadeId: e.id, antes, depois, origem: 'SCRIPT' });
    });
  }
  console.log(aplicar ? `\n${itens.length} cadastros atualizados.` : '\nNada foi gravado. Use --aplicar para gravar.');
}

main()
  .catch((e) => {
    console.error('Erro:', safeError(e));
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
