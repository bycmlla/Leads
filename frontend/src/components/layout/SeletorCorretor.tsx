import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/api';
import { useAuth } from '@/auth/AuthContext';
import { PontoStatus } from '@/components/common/Pill';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SITUACAO } from '@/lib/rotulos';

/** Corretor sobre o qual o administrador está operando (persistido entre sessões). */
export function SeletorCorretor() {
  const { corretorSelecionado, selecionarCorretor } = useAuth();
  const { data = [] } = useQuery({ queryKey: ['corretores'], queryFn: () => api.corretores() });
  useEffect(() => {
    if (!data.length) return;
    if (!corretorSelecionado || !data.some((c) => c.id === corretorSelecionado)) selecionarCorretor(data[0]!.id);
  }, [data, corretorSelecionado, selecionarCorretor]);
  if (!data.length) return null;
  return (
    <Select value={corretorSelecionado ?? undefined} onValueChange={selecionarCorretor}>
      <SelectTrigger className="h-9 w-[min(52vw,230px)] bg-card" aria-label="Corretor selecionado">
        <SelectValue placeholder="Selecione o corretor" />
      </SelectTrigger>
      <SelectContent>
        {data.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            <span className="flex items-center gap-2">
              <PontoStatus tom={SITUACAO[c.situacao].tom} />
              {c.nome}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
