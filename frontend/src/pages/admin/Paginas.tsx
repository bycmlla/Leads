import { useAuth } from '@/auth/AuthContext';
import { EditorMensagens } from '@/components/admin/EditorMensagens';
import { PainelAutomacoes } from '@/components/admin/PainelAutomacoes';
import { PainelConexoes } from '@/components/admin/PainelConexoes';
import { PainelHorarios } from '@/components/admin/PainelHorarios';
import { SemCorretor } from '@/components/admin/SemCorretor';
import { PageHeader } from '@/components/common/PageHeader';
import { ClientesPagina } from '@/components/leads/ClientesPagina';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

/** Páginas do menu administrativo que operam sobre o corretor selecionado no cabeçalho. */
function comCorretor(render: (id: string) => React.ReactNode) {
  return function Pagina() {
    const { corretorSelecionado } = useAuth();
    return corretorSelecionado ? <>{render(corretorSelecionado)}</> : <SemCorretor />;
  };
}

export const ClientesAdmin = comCorretor((id) => <ClientesPagina key={id} corretorId={id} descricao="Clientes do corretor selecionado no topo da tela." />);

export const Automacoes = comCorretor((id) => (
  <div key={id}>
    <PageHeader titulo="Central de automações" descricao="Ligue e desligue cada automação. O selo mostra o estado REAL de execução informado pelo backend." />
    <Tabs defaultValue="automacoes">
      <TabsList className="mb-4">
        <TabsTrigger value="automacoes">Automações</TabsTrigger>
        <TabsTrigger value="horarios">Horários de funcionamento</TabsTrigger>
      </TabsList>
      <TabsContent value="automacoes">
        <PainelAutomacoes corretorId={id} />
      </TabsContent>
      <TabsContent value="horarios">
        <PainelHorarios corretorId={id} />
      </TabsContent>
    </Tabs>
  </div>
));

export const Conexoes = comCorretor((id) => (
  <div key={id}>
    <PageHeader titulo="Central de conexões" descricao="Integrações do corretor selecionado: Portal GO, WhatsApp oficial e Telegram." />
    <PainelConexoes corretorId={id} />
  </div>
));

export const Mensagens = comCorretor((id) => (
  <div key={id}>
    <PageHeader titulo="Mensagens automáticas" descricao="Modelos de boas-vindas com variáveis preenchidas a partir das informações aprovadas de cada empreendimento." />
    <EditorMensagens corretorId={id} />
  </div>
));
