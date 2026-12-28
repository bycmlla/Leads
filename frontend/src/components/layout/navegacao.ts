import { Activity, BarChart3, Bot, Building2, Cable, FileClock, Headset, LayoutDashboard, MessageSquareText, ScrollText, Settings, Smartphone, UserRound, Users, UsersRound } from 'lucide-react';

export interface ItemMenu {
  rotulo: string;
  para: string;
  icone: typeof Activity;
  fim?: boolean;
  /** Rótulo da barra inferior do celular. */
  curto?: string;
  /** Fora da barra inferior: no celular fica no menu do perfil. */
  soLateral?: boolean;
}

/** Menus da corretora: acompanhamento e as próprias mensagens automáticas. Nada administrativo é exibido. */
export function menuCorretor(base = ''): ItemMenu[] {
  return [
    { rotulo: 'Visão geral', para: base || '/', icone: LayoutDashboard, fim: true },
    { rotulo: 'Clientes', para: `${base}/clientes`, icone: Users },
    { rotulo: 'Atendimentos', para: `${base}/atendimentos`, icone: Headset },
    { rotulo: 'Mensagens', para: `${base}/mensagens`, icone: MessageSquareText },
    { rotulo: 'Meu WhatsApp', para: `${base}/whatsapp`, icone: Smartphone, curto: 'WhatsApp' },
    { rotulo: 'Meu perfil', para: `${base}/perfil`, icone: UserRound, soLateral: true },
  ];
}

export const MENU_ADMIN: { grupo: string; itens: ItemMenu[] }[] = [
  {
    grupo: 'Operação',
    itens: [
      { rotulo: 'Dashboard', para: '/admin', icone: BarChart3, fim: true },
      { rotulo: 'Corretores', para: '/admin/corretores', icone: UsersRound },
      { rotulo: 'Clientes', para: '/admin/clientes', icone: Users },
    ],
  },
  {
    grupo: 'Automação',
    itens: [
      { rotulo: 'Automações', para: '/admin/automacoes', icone: Bot },
      { rotulo: 'Conexões', para: '/admin/conexoes', icone: Cable },
      { rotulo: 'Empreendimentos', para: '/admin/empreendimentos', icone: Building2 },
      { rotulo: 'Mensagens', para: '/admin/mensagens', icone: MessageSquareText },
    ],
  },
  {
    grupo: 'Acompanhamento',
    itens: [
      { rotulo: 'Monitoramento', para: '/admin/monitoramento', icone: Activity },
      { rotulo: 'Histórico de atividades', para: '/admin/historico', icone: FileClock },
      { rotulo: 'Logs técnicos', para: '/admin/logs', icone: ScrollText },
      { rotulo: 'Configurações', para: '/admin/configuracoes', icone: Settings },
    ],
  },
];
