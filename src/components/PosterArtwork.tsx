import { useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import type { CatalogStatus } from '../types/movie';

interface PosterArtworkProps {
  posterUrl: string | null;
  title: string;
  year: number | null;
  extension?: string;
  status?: CatalogStatus;
  className?: string;
}

export function PosterArtwork({
  posterUrl,
  title,
  year,
  extension,
  status,
  className = '',
}: PosterArtworkProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [posterUrl]);

  const showImage = Boolean(posterUrl) && !failed;

  return (
    <div
      className={`relative overflow-hidden bg-[#161A23] border border-white/[0.07] select-none ${className}`}
    >
      {showImage ? (
        <img
          src={posterUrl!}
          alt={`Capa do filme ${title}`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[#1B202C] via-[#13161F] to-[#0D1016] p-4">
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
            <span>{year ?? '----'}</span>
            {extension && <span>{extension}</span>}
          </div>
          <div className="my-auto flex flex-col items-center text-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/[0.04] border border-white/[0.07] text-amber-400/80">
              <Film className="h-5 w-5" />
            </div>
            <p className="font-display text-sm font-semibold leading-snug text-slate-200 break-words">
              {title}
            </p>
          </div>
          <div className="text-center text-[11px] text-slate-500">
            {status === 'pending' ? 'Buscando capa...' : 'Sem capa catalogada'}
          </div>
        </div>
      )}
    </div>
  );
}
