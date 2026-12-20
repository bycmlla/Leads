/**
 * Associa os links oficiais do site (https://mdioneimoveis.com.br/#empreendimento/<slug>) aos empreendimentos.
 *
 *   npm run emp:links                 → SIMULAÇÃO: só mostra o relatório, não grava nada
 *   npm run emp:links -- --aplicar    → grava os links associados com segurança
 *   npm run emp:links -- --aplicar --confirmar=miratmartins:mirat-martins-de-sa
 *                                     → resolve uma pendência por decisão humana (slug do site:slug do cadastro)
 *
 * Idempotente: rodar de novo não duplica nem sobrescreve; um link diferente já cadastrado é preservado e
 * aparece como pendência. URLs são gravadas exatamente como estão abaixo (inclusive "#empreendimento/").
 */
import { disconnectPrisma, getPrisma } from '../db/client';
import { importarLinks, SITE_EMPREENDIMENTOS } from '../servicos/materiais';

const SLUGS = [
  'elleve-horto', 'casa-sombreiros', 'infinity-salvador-business', 'beachclassbahia', 'beachclassjaguaribe', 'beachclassriovermelho', 'cyano', 'hortoessence', 'mansaoothon',
  'miratmartins', 'poeme-horto', 'rive', 'salvador220', 'vivant', 'unica-cardeal', 'mood-colina', 'mood-club', 'mood-costa-azul', 'mood-sol-bahia', 'jardinsdoparque',
  'concept-jatiuca', 'lanai-beach', 'mood-murilopolis', 'beach-class-milagres', 'mood-jacarecica', 'mirage', 'parque-das-palmeiras', 'venancio-barbosa', 'verdano',
  'arthur-bruno-schwambach', 'beach-class-manguinhos', 'beach-class-marine', 'concept-joao-farinha', 'edificio-libano', 'lucena-plaza', 'infinity-recife', 'beach-class-solare',
  'beach-class-wave', 'beach-class-porto-das-dunas', 'beach-class-cumbuco', 'miraflor-passeio-kennedy', 'casa-boris', 'beach-class-iracema', 'mood-candelaria', 'trairi-517',
  'mood-parque-das-dunas', 'beach-class-ponta-negra', 'les-amis-lagoa-nova', 'florata-tirol', 'beach-class-natal', 'concept-jardins', 'casa-jardins', 'mirante-ruy-carneiro',
  'concept-joao-pessoa',
];
export const LINKS_SITE = SLUGS.map((s) => `${SITE_EMPREENDIMENTOS}${s}`);

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const confirmacoes = Object.fromEntries(
    process.argv
      .filter((a) => a.startsWith('--confirmar='))
      .flatMap((a) => a.slice('--confirmar='.length).split(','))
      .map((par) => par.split(':').map((x) => x.trim().toLowerCase()))
      .filter((p) => p.length === 2 && p[0] && p[1]),
  );
  const r = await importarLinks(getPrisma(), LINKS_SITE, { aplicar, confirmacoes });
  const grupo = (s: string) => r.filter((x) => x.situacao === s);
  console.log(aplicar ? '\nLinks GRAVADOS no banco.\n' : '\nSIMULAÇÃO (nada foi gravado). Use --aplicar para gravar.\n');
  for (const [titulo, s] of [['Associados agora', 'ASSOCIADO'], ['Já associados (sem mudança)', 'JA_ASSOCIADO'], ['Pendentes (precisam de confirmação)', 'PENDENTE'], ['Não encontrados no cadastro', 'NAO_ENCONTRADO']] as const) {
    const xs = grupo(s);
    console.log(`${titulo}: ${xs.length}`);
    for (const x of xs) console.log(`  • ${x.slugSite}${'empreendimento' in x ? ` → ${x.empreendimento}` : ''}${'motivo' in x ? ` — ${x.motivo}` : ''}${'sugestao' in x && x.sugestao ? ` (sugestão: ${x.sugestao})` : ''}`);
  }
  console.log(`\nTotal: ${r.length} links.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
