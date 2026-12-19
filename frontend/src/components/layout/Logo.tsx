import { useId } from 'react';
import marca from '@/assets/logo2vermelho.webp';
import complemento from '@/assets/logocomplementar1.webp';
import { cn } from '@/lib/utils';

/** Usa a transparência dos arquivos originais para aplicar as cores exatas da marca. */
function LogoColorida({ arquivo, largura, altura, recorte, className }: { arquivo: string; largura: number; altura: number; recorte: string; className?: string }) {
  const id = useId();
  return (
    <svg viewBox={recorte} className={cn('block', className)} aria-hidden="true">
      <defs>
        <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width={largura} height={altura} style={{ maskType: 'alpha' }}>
          <image href={arquivo} width={largura} height={altura} />
        </mask>
      </defs>
      <rect width={largura} height={altura} fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}

export function LogoMarca({ className = 'w-12' }: { className?: string }) {
  return <LogoColorida arquivo={marca} largura={577} altura={433} recorte="32 117 507 199" className={cn('text-primary', className)} />;
}

export function Logo({ recolhido, className }: { recolhido?: boolean; className?: string }) {
  return (
    <div className={cn('brand-logo', className)} role="img" aria-label="Dione Menezes, especialista de vendas Moura Dubeux, CRECI 36634">
      <LogoMarca className="brand-logo__mark" />
      {!recolhido && (
        <div className="brand-logo__complement">
          <LogoColorida arquivo={complemento} largura={780} altura={221} recorte="11 25 758 186" />
        </div>
      )}
    </div>
  );
}
