/** Escolha do provedor de cada corretor. É o único lugar que conhece as implementações. */
import { AMBIENTE } from '../../servidor/ambiente';
import { lerIntegracao, lerSegredos, provedorDaConfig } from '../../servicos/integracoes';
import { Baileys } from './baileys';
import { CloudApi, transporte360dialog, transporteMeta } from './cloud-api';
import { Simulado } from './simulado';
import type { IdProvedor, ProvedorWhatsapp } from './tipos';

export * from './tipos';

export async function provedorEscolhido(corretorId: string): Promise<IdProvedor> {
  return provedorDaConfig((await lerIntegracao(corretorId, 'WHATSAPP')).config, null).provedor;
}

/** Provedores que enviam texto livre, sem modelo aprovado pela Meta. */
export const semTemplate = (p: IdProvedor) => p === 'baileys';

/** null = sem API utilizável: envio assistido ou credenciais ainda não cadastradas. */
export async function provedorDoCorretor(corretorId: string): Promise<ProvedorWhatsapp | null> {
  const { config } = await lerIntegracao(corretorId, 'WHATSAPP');
  const s = await lerSegredos(corretorId, 'WHATSAPP').catch(() => null);
  const { provedor, configurado } = provedorDaConfig(config, s);
  if (!configurado || provedor === 'assistido') return null;
  if (provedor === 'simulado') return new Simulado();
  if (provedor === 'baileys') return new Baileys(corretorId);
  if (provedor === '360dialog') return new CloudApi(transporte360dialog({ chave: s!.chave360dialog }));
  return new CloudApi(transporteMeta({ versao: AMBIENTE.whatsappApiVersao, phoneNumberId: String(config.phoneNumberId), wabaId: (config.wabaId as string | undefined) ?? null, token: s!.accessToken }));
}
