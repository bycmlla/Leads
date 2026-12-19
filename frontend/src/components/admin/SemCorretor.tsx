import { UsersRound } from 'lucide-react';
import { Link } from 'react-router';
import { Vazio } from '@/components/common/Estados';
import { Button } from '@/components/ui/button';

export function SemCorretor() {
  return (
    <div className="card-surface">
      <Vazio
        icone={UsersRound}
        titulo="Nenhum corretor selecionado"
        descricao="Cadastre um corretor ou selecione um no topo da tela para configurar a operação dele."
        acao={
          <Button asChild>
            <Link to="/admin/corretores">Ir para Corretores</Link>
          </Button>
        }
      />
    </div>
  );
}
