import { useEffect, useState } from 'react';
import { formatarDiaSemanaLongo, formatarHora } from '@/lib/format';

export function useAgora(intervalo = 30_000) {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), intervalo);
    return () => clearInterval(t);
  }, [intervalo]);
  return agora;
}

export function DataHora() {
  const agora = useAgora();
  return (
    <span className="first-letter:uppercase">
      {formatarDiaSemanaLongo(agora)} · {formatarHora(agora)}
    </span>
  );
}
