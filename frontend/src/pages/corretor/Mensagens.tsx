import { EditorMensagens } from '@/components/admin/EditorMensagens';
import { Vazio } from '@/components/common/Estados';
import { PageHeader } from '@/components/common/PageHeader';
import { useCorretorEscopo } from '@/hooks/useEscopo';

/** Mensagens automáticas da própria corretora (o backend garante que ela só vê e altera os dela). */
export function MensagensCorretor() {
  const { corretorId } = useCorretorEscopo();
  return (
    <div className="space-y-6">
      <PageHeader titulo="Mensagens automáticas" descricao="O primeiro contato enviado pelo WhatsApp oficial quando um lead é aceito. Veja como fica para cada empreendimento antes de usar." />
      {corretorId ? <EditorMensagens corretorId={corretorId} /> : <Vazio titulo="Corretora não identificada" />}
    </div>
  );
}
