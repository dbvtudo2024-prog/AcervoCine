import { useEffect, useRef, useState } from 'react';
import { FolderSearch, HardDrive, Upload, X, FileVideo, Sparkles } from 'lucide-react';

interface ScanDriveModalProps {
  open: boolean;
  onClose: () => void;
  onScanDirectoryHandle: () => void;
  onScanFolderInput: (files: FileList) => void;
  onScanFilesInput: (files: FileList) => void;
  onDropFiles: (dataTransfer: DataTransfer) => void;
  onRunSampleScan: () => void;
  escapeEnabled?: boolean;
}

export function ScanDriveModal({
  open,
  onClose,
  onScanDirectoryHandle,
  onScanFolderInput,
  onScanFilesInput,
  onDropFiles,
  onRunSampleScan,
  escapeEnabled = true,
}: ScanDriveModalProps) {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!open || !escapeEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, escapeEnabled, onClose]);

  if (!open) return null;

  const supportsDirectoryPicker =
    typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92dvh] flex flex-col rounded-xl bg-[#13161D] border border-white/[0.1] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/[0.08] shrink-0">
          <div>
            <h2 id="scan-modal-title" className="font-display text-base sm:text-lg font-semibold text-white">
              Escanear HDs e Pastas do PC
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Suporta .mkv, .mp4, .avi, .mov, .wmv, .m4v e subpastas recursivamente
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors shrink-0"
            aria-label="Fechar janela de escaneamento"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5 overflow-y-auto">
          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              onDropFiles(e.dataTransfer);
              onClose();
            }}
            className={`rounded-xl border border-dashed p-7 text-center transition-colors ${
              dragging
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-white/[0.14] bg-[#0E1117] hover:border-white/[0.24]'
            }`}
          >
            <Upload className="h-8 w-8 mx-auto text-amber-400 mb-3" />
            <p className="text-sm font-medium text-slate-100">
              Arraste pastas inteiras ou arquivos de filme para cá
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Os vídeos não são enviados para nenhum servidor — apenas os nomes dos arquivos são
              consultados na internet para baixar capas e sinopses.
            </p>
          </div>

          {/* Primary picker actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {supportsDirectoryPicker && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onScanDirectoryHandle();
                }}
                className="flex items-start gap-3 p-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-left transition-colors"
              >
                <HardDrive className="h-5 w-5 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-semibold">Conectar Disco / Pasta</div>
                  <div className="text-xs text-slate-900/80 mt-0.5">
                    Permite reescanear o HD e reproduzir filmes salvos
                  </div>
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className={`flex items-start gap-3 p-4 rounded-lg border border-white/[0.1] bg-[#191D26] hover:bg-[#202632] text-left transition-colors ${
                !supportsDirectoryPicker ? 'sm:col-span-2 bg-amber-500 hover:bg-amber-400 text-slate-950 border-transparent' : ''
              }`}
            >
              <FolderSearch
                className={`h-5 w-5 shrink-0 mt-0.5 ${
                  supportsDirectoryPicker ? 'text-amber-400' : 'text-slate-950'
                }`}
              />
              <div>
                <div
                  className={`text-sm font-semibold ${
                    supportsDirectoryPicker ? 'text-white' : 'text-slate-950'
                  }`}
                >
                  Selecionar Pasta do Computador
                </div>
                <div
                  className={`text-xs mt-0.5 ${
                    supportsDirectoryPicker ? 'text-slate-400' : 'text-slate-900/80'
                  }`}
                >
                  Compatível com todos os navegadores e subpastas
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => filesInputRef.current?.click()}
              className="flex items-start gap-3 p-4 rounded-lg border border-white/[0.1] bg-[#191D26] hover:bg-[#202632] text-left transition-colors"
            >
              <FileVideo className="h-5 w-5 shrink-0 mt-0.5 text-slate-300" />
              <div>
                <div className="text-sm font-semibold text-white">Selecionar Arquivos</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Escolha um ou mais vídeos específicos
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onRunSampleScan();
              }}
              className="flex items-start gap-3 p-4 rounded-lg border border-white/[0.1] bg-[#191D26] hover:bg-[#202632] text-left transition-colors"
            >
              <Sparkles className="h-5 w-5 shrink-0 mt-0.5 text-amber-400" />
              <div>
                <div className="text-sm font-semibold text-white">Testar Catalogação</div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Simular HD com 8 arquivos e buscar capas reais online
                </div>
              </div>
            </button>
          </div>

          <input
            ref={folderInputRef}
            type="file"
            className="hidden"
            webkitdirectory=""
            multiple
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onScanFolderInput(e.target.files);
                e.target.value = '';
                onClose();
              }
            }}
          />
          <input
            ref={filesInputRef}
            type="file"
            className="hidden"
            multiple
            accept="video/*,.mkv,.avi,.mov,.wmv,.m4v,.flv,.ts,.webm"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onScanFilesInput(e.target.files);
                e.target.value = '';
                onClose();
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}
