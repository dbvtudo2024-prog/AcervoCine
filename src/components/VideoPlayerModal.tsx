import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, FileVideo, FolderOpen, X } from 'lucide-react';
import type { MovieEntry } from '../types/movie';

import { formatEpisodeCode } from '../utils/filenameParser';

interface VideoPlayerModalProps {
  movie: MovieEntry | null;
  videoFile: File | null;
  onClose: () => void;
  onSelectLocalFile?: (movieId: string, file: File) => void;
  onReconnectFolder?: () => void;
}

export function VideoPlayerModal({
  movie,
  videoFile,
  onClose,
  onSelectLocalFile,
  onReconnectFolder,
}: VideoPlayerModalProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPlaybackError(false);
    if (!videoFile) {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [videoFile]);

  if (!movie) return null;

  const fullDisplayPath = `${movie.driveName}/${movie.relativePath}`;
  const headerTitle =
    movie.mediaType === 'series'
      ? `${movie.title} · ${formatEpisodeCode(movie.seasonNumber, movie.episodeNumber)}${
          movie.episodeTitle ? ` — ${movie.episodeTitle}` : ''
        }`
      : `${movie.title}${movie.year ? ` (${movie.year})` : ''}`;

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(fullDisplayPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl rounded-xl bg-[#0F1218] border border-white/[0.1] overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between px-5 py-3.5 border-b border-white/[0.08] gap-4">
          <div className="min-w-0">
            <h3 className="font-display text-base font-semibold text-white leading-snug break-words">
              {headerTitle}
            </h3>
            <p className="font-mono text-xs text-slate-400 break-all mt-0.5">{fullDisplayPath}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyPath}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Caminho copiado' : 'Copiar caminho'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              aria-label="Fechar player"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="bg-black aspect-video flex items-center justify-center">
          {objectUrl && !playbackError ? (
            <video
              src={objectUrl}
              controls
              autoPlay
              onError={() => setPlaybackError(true)}
              className="w-full h-full max-h-[75vh] outline-none"
            />
          ) : (
            <div className="max-w-lg text-center px-6 py-10 space-y-4">
              <AlertCircle className="h-10 w-10 text-amber-400 mx-auto" />
              <h4 className="font-display text-base font-semibold text-white">
                {playbackError
                  ? 'Formato de áudio/vídeo não suportado pelo navegador'
                  : 'Arquivo local indisponível nesta sessão'}
              </h4>
              <p className="text-sm text-slate-400 leading-relaxed">
                {playbackError
                  ? `O navegador não conseguiu decodificar o áudio/vídeo deste ${movie.extension} (comum em faixas DTS/AC3 ou HEVC). Você pode copiar o caminho no topo para abrir em outro player do PC.`
                  : 'Para reproduzir aqui dentro do app, selecione a pasta do seu HD abaixo (o navegador zera a permissão de pastas ao recarregar a página dentro desta janela). Se abrir o app em uma aba própria fora da janela embutida, a conexão direta com o HD fica salva.'}
              </p>

              {!playbackError && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  {onReconnectFolder && (
                    <button
                      type="button"
                      onClick={onReconnectFolder}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Reconectar Pasta do HD
                    </button>
                  )}
                  {onSelectLocalFile && (
                    <>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-slate-100 font-medium text-xs transition-colors"
                      >
                        <FileVideo className="h-3.5 w-3.5" />
                        Selecionar Só Este Vídeo
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="video/*,.mkv,.avi,.mov,.m4v,.wmv,.webm,.ts,.m2ts,.mpg,.mpeg,.flv,.vob"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            onSelectLocalFile(movie.id, f);
                            e.target.value = '';
                          }
                        }}
                      />
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
