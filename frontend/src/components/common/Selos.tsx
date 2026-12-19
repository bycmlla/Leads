import { ESTADO_AUTOMACAO, ESTADO_CONEXAO, ETAPA, GRAVIDADE, STATUS_EMPREENDIMENTO, STATUS_MENSAGEM } from '@/lib/rotulos';
import type { EstadoAutomacao, EstadoConexao, Etapa, Gravidade, StatusEmpreendimento, StatusMensagem } from '@/types';
import { Pill } from './Pill';

export const SeloEtapa = ({ etapa }: { etapa: Etapa }) => <Pill tom={ETAPA[etapa].tom} icone={false}>{ETAPA[etapa].rotulo}</Pill>;
export const SeloMensagem = ({ status }: { status: StatusMensagem }) => <Pill tom={STATUS_MENSAGEM[status].tom}>{STATUS_MENSAGEM[status].rotulo}</Pill>;
export const SeloAutomacao = ({ estado }: { estado: EstadoAutomacao }) => (
  <Pill tom={ESTADO_AUTOMACAO[estado].tom} girando={estado === 'INICIANDO' || estado === 'RECONECTANDO'} icone={estado === 'PAUSADO' || estado === 'DESLIGADO' ? 'pausa' : undefined}>
    {ESTADO_AUTOMACAO[estado].rotulo}
  </Pill>
);
export const SeloConexao = ({ estado }: { estado: EstadoConexao }) => <Pill tom={ESTADO_CONEXAO[estado].tom} girando={estado === 'CONECTANDO'}>{ESTADO_CONEXAO[estado].rotulo}</Pill>;
export const SeloEmpreendimento = ({ status }: { status: StatusEmpreendimento }) => <Pill tom={STATUS_EMPREENDIMENTO[status].tom} girando={status === 'PROCESSANDO'}>{STATUS_EMPREENDIMENTO[status].rotulo}</Pill>;
export const SeloGravidade = ({ g }: { g: Gravidade }) => <Pill tom={GRAVIDADE[g].tom}>{GRAVIDADE[g].rotulo}</Pill>;
