import { formatTrackLanguage } from './subtitleUtils';

export interface MediabunnyAudioTrackMeta {
  index: number;
  id: number;
  codec: string | null;
  internalCodec: string;
  language: string;
  name: string;
  channels: number;
  sampleRate: number;
  canDecode: boolean;
  isBrowserUnsupportedCodec: boolean;
  displayLabel: string;
}

export interface MediabunnyInspectionResult {
  supportedContainer: boolean;
  tracks: MediabunnyAudioTrackMeta[];
  recommendedTrackIndex: number;
}

export type MediabunnyAudioStatus =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'suspended'
  | 'error';

export interface MediabunnyAudioPlayerCallbacks {
  onStatusChange?: (status: MediabunnyAudioStatus, detail?: string) => void;
  onVolumeChange?: (volume: number, muted: boolean) => void;
}

type MediabunnyModule = typeof import('mediabunny');
type MediabunnyInput = import('mediabunny').Input;
type MediabunnyAudioSink = import('mediabunny').AudioBufferSink;
type WrappedAudioBuffer = import('mediabunny').WrappedAudioBuffer;

interface CapturedNativeAudio {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  nativeGain: GainNode;
}

let decodersRegistered = false;
let initPromise: Promise<MediabunnyModule> | null = null;
let sharedAudioCtx: AudioContext | null = null;
const capturedVideoElements = new WeakMap<HTMLVideoElement, CapturedNativeAudio>();

function getOrCreateSharedAudioContext(): AudioContext {
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/**
 * Call synchronously inside user click/pointer handlers (e.g. "Assistir") so the
 * browser grants Web Audio playback permission before async demuxing completes.
 */
export function primeAudioContext(): void {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getOrCreateSharedAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    // Ignore if AudioContext cannot be constructed yet
  }
}

async function ensureMediabunnyReady(): Promise<MediabunnyModule> {
  if (!initPromise) {
    initPromise = (async () => {
      const [mb, ac3, dts] = await Promise.all([
        import('mediabunny'),
        import('@mediabunny/ac3'),
        import('@mediabunny/dts'),
      ]);
      if (!decodersRegistered) {
        ac3.registerAc3Decoder();
        dts.registerDtsDecoder();
        decodersRegistered = true;
      }
      return mb;
    })();
  }
  return initPromise;
}

export function isUnsupportedBrowserAudioCodec(
  codec: string | null,
  internalCodec: string
): boolean {
  const c = (codec ?? '').toLowerCase();
  if (c === 'ac3' || c === 'eac3' || c === 'dts' || c === 'truehd') {
    return true;
  }
  const ic = internalCodec.toLowerCase();
  return /(a_ac3|a_eac3|ac-?3|ec-?3|a_dts|dts|truehd)/i.test(ic);
}

function formatCodecBadge(codec: string | null, internalCodec: string): string {
  const c = (codec ?? '').toLowerCase();
  if (c === 'eac3' || /eac3|ec-?3/i.test(internalCodec)) return 'E-AC3';
  if (c === 'ac3' || /ac3|ac-?3/i.test(internalCodec)) return 'AC-3';
  if (c === 'dts' || /dts/i.test(internalCodec)) return 'DTS';
  if (c === 'aac') return 'AAC';
  if (c === 'opus') return 'Opus';
  if (c === 'mp3') return 'MP3';
  if (c === 'vorbis') return 'Vorbis';
  if (c === 'flac') return 'FLAC';
  if (c === 'truehd' || /truehd/i.test(internalCodec)) return 'TrueHD';
  if (c.startsWith('pcm')) return 'PCM';
  if (c) return c.toUpperCase();
  const cleanInternal = internalCodec.replace(/^[AVS]_/, '').trim();
  return cleanInternal || '';
}

function formatChannelLayout(channels: number): string {
  if (channels >= 8) return '7.1';
  if (channels >= 6) return '5.1';
  if (channels === 2) return '2.0';
  if (channels === 1) return '1.0';
  return channels > 0 ? `${channels}ch` : '';
}

export function isPortugueseAudioMeta(track: { language: string; name: string }): boolean {
  const combined = `${track.language || ''} ${track.name || ''}`.toLowerCase();
  return /\b(por|pt|pt-br|pob|bra|portug[uê]s|dublado|dub|nacional)\b/.test(combined);
}

export async function inspectMediabunnyTracks(file: File): Promise<MediabunnyInspectionResult> {
  let input: MediabunnyInput | null = null;
  try {
    const mb = await ensureMediabunnyReady();
    input = new mb.Input({
      formats: mb.ALL_FORMATS,
      source: new mb.BlobSource(file, {
        useStreamReader: false,
        maxCacheSize: 16 * 1024 * 1024,
      }),
    });

    const readable = await input.canRead();
    if (!readable) {
      return {
        supportedContainer: false,
        tracks: [],
        recommendedTrackIndex: 0,
      };
    }

    const audioTracks = await input.getAudioTracks();
    const parsedTracks: MediabunnyAudioTrackMeta[] = [];

    for (let i = 0; i < audioTracks.length; i++) {
      const t = audioTracks[i];
      const [codec, rawInternal, language, rawName, channels, sampleRate, canDecode] =
        await Promise.all([
          t.getCodec().catch(() => null),
          t.getInternalCodecId().catch(() => null),
          t.getLanguageCode().catch(() => 'und'),
          t.getName().catch(() => null),
          t.getNumberOfChannels().catch(() => 2),
          t.getSampleRate().catch(() => 48000),
          t.canDecode().catch(() => false),
        ]);

      const internalCodec =
        typeof rawInternal === 'string'
          ? rawInternal
          : typeof rawInternal === 'number'
            ? String(rawInternal)
            : '';
      const name = (rawName ?? '').trim();
      const langCode = (language || 'und').trim();
      const langLabel = langCode && langCode !== 'und' ? formatTrackLanguage(langCode) : '';
      const codecLabel = formatCodecBadge(codec, internalCodec);
      const chLabel = formatChannelLayout(channels);
      const techSuffix = [codecLabel, chLabel].filter(Boolean).join(' ');

      let baseName = '';
      if (name && langLabel && !name.toLowerCase().includes(langLabel.toLowerCase())) {
        baseName = `${langLabel} — ${name}`;
      } else {
        baseName = name || langLabel || `Faixa ${i + 1}`;
      }

      const displayLabel = techSuffix ? `${baseName} (${techSuffix})` : baseName;

      parsedTracks.push({
        index: i,
        id: t.id,
        codec,
        internalCodec,
        language: langCode,
        name,
        channels,
        sampleRate,
        canDecode,
        isBrowserUnsupportedCodec: isUnsupportedBrowserAudioCodec(codec, internalCodec),
        displayLabel,
      });
    }

    let recommendedTrackIndex = 0;
    const ptTrack =
      parsedTracks.find((t) => isPortugueseAudioMeta(t) && t.canDecode) ??
      parsedTracks.find((t) => isPortugueseAudioMeta(t));
    if (ptTrack) {
      recommendedTrackIndex = ptTrack.index;
    } else {
      const firstDecodable = parsedTracks.find((t) => t.canDecode);
      if (firstDecodable) {
        recommendedTrackIndex = firstDecodable.index;
      }
    }

    return {
      supportedContainer: true,
      tracks: parsedTracks,
      recommendedTrackIndex,
    };
  } catch {
    return {
      supportedContainer: false,
      tracks: [],
      recommendedTrackIndex: 0,
    };
  } finally {
    try {
      input?.dispose();
    } catch {
      // Ignore dispose errors
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class MediabunnyAudioSyncPlayer {
  private readonly file: File;
  private readonly videoEl: HTMLVideoElement;
  private readonly callbacks?: MediabunnyAudioPlayerCallbacks;

  private trackIndex: number;
  private volume: number;
  private muted: boolean;

  private input: MediabunnyInput | null = null;
  private audioSink: MediabunnyAudioSink | null = null;
  private audioCtx: AudioContext | null = null;
  private gainNode: GainNode | null = null;

  private activeSources = new Set<AudioBufferSourceNode>();
  private activeIterator: AsyncGenerator<WrappedAudioBuffer, void, unknown> | null = null;
  private loopGeneration = 0;
  private disposed = false;
  private originalVideoMuted = false;
  private nativeAudioCaptured = false;
  private syncingVideoVolume = false;
  private isSeeking = false;
  private unlockListenersAttached = false;

  private readonly boundOnPlaying = () => this.handlePlaying();
  private readonly boundOnPlay = () => this.handlePlay();
  private readonly boundOnPause = () => this.handlePause();
  private readonly boundOnWaiting = () => this.handleWaiting();
  private readonly boundOnSeeking = () => this.handleSeeking();
  private readonly boundOnSeeked = () => this.handleSeeked();
  private readonly boundOnRateChange = () => this.handleRateChange();
  private readonly boundOnEnded = () => this.handleEnded();
  private readonly boundOnVolumeChange = () => this.handleVideoVolumeChange();
  private readonly boundOnCtxStateChange = () => this.handleCtxStateChange();
  private readonly boundUnlockOnGesture = () => {
    void this.unlockAudio();
  };

  constructor(
    file: File,
    trackIndex: number,
    videoEl: HTMLVideoElement,
    initialVolume = 0.9,
    initialMuted = false,
    callbacks?: MediabunnyAudioPlayerCallbacks
  ) {
    this.file = file;
    this.trackIndex = trackIndex;
    this.videoEl = videoEl;
    this.volume = Math.max(0, Math.min(1, initialVolume));
    this.muted = initialMuted;
    this.callbacks = callbacks;
  }

  async attach(): Promise<void> {
    if (this.disposed) return;
    this.callbacks?.onStatusChange?.('loading');

    const mb = await ensureMediabunnyReady();
    if (this.disposed) return;

    this.originalVideoMuted = this.videoEl.muted;

    this.input = new mb.Input({
      formats: mb.ALL_FORMATS,
      source: new mb.BlobSource(this.file, {
        useStreamReader: false,
        maxCacheSize: 16 * 1024 * 1024,
      }),
    });

    const tracks = await this.input.getAudioTracks();
    if (this.disposed) return;

    const selectedTrack = tracks[this.trackIndex] ?? tracks[0];
    if (!selectedTrack) {
      this.callbacks?.onStatusChange?.('error', 'Nenhuma faixa de áudio encontrada neste arquivo.');
      return;
    }

    const canDecode = await selectedTrack.canDecode().catch(() => false);
    if (!canDecode) {
      const codec = (await selectedTrack.getCodec().catch(() => null)) ?? 'desconhecido';
      this.callbacks?.onStatusChange?.(
        'error',
        `O codec de áudio "${String(codec).toUpperCase()}" ainda não pode ser decodificado pelo navegador.`
      );
      return;
    }

    this.audioCtx = getOrCreateSharedAudioContext();
    this.audioCtx.addEventListener('statechange', this.boundOnCtxStateChange);

    // Silence native <video> audio through Web Audio instead of videoEl.muted = true
    // so browser Picture-in-Picture shows active sound (🔊) and lets users mute/unmute from PiP.
    const existingCapture = capturedVideoElements.get(this.videoEl);
    if (existingCapture && existingCapture.ctx === this.audioCtx) {
      try {
        existingCapture.nativeGain.gain.setValueAtTime(0, this.audioCtx.currentTime);
        this.nativeAudioCaptured = true;
      } catch {
        this.nativeAudioCaptured = false;
      }
    } else if (!existingCapture) {
      try {
        const source = this.audioCtx.createMediaElementSource(this.videoEl);
        const nativeGain = this.audioCtx.createGain();
        nativeGain.gain.setValueAtTime(0, this.audioCtx.currentTime);
        source.connect(nativeGain);
        nativeGain.connect(this.audioCtx.destination);
        capturedVideoElements.set(this.videoEl, {
          ctx: this.audioCtx,
          source,
          nativeGain,
        });
        this.nativeAudioCaptured = true;
      } catch {
        this.nativeAudioCaptured = false;
      }
    } else {
      this.nativeAudioCaptured = false;
    }

    this.syncingVideoVolume = true;
    try {
      if (this.nativeAudioCaptured) {
        this.videoEl.muted = this.muted;
        this.videoEl.volume = this.volume;
      } else {
        this.videoEl.muted = true;
      }
    } finally {
      this.syncingVideoVolume = false;
    }

    this.gainNode = this.audioCtx.createGain();
    // Force proper 5.1/7.1 -> Stereo speaker downmix so Center dialogue never disappears
    this.gainNode.channelCount = 2;
    this.gainNode.channelCountMode = 'explicit';
    this.gainNode.channelInterpretation = 'speakers';
    this.gainNode.gain.value = this.muted ? 0 : this.volume;
    this.gainNode.connect(this.audioCtx.destination);

    this.audioSink = new mb.AudioBufferSink(selectedTrack);
    this.bindVideoEvents();

    // Non-blocking resume attempt — NEVER await unconditionally (Chromium hangs without gesture)
    if (this.audioCtx.state === 'suspended') {
      this.attachGestureUnlockers();
      void Promise.race([this.audioCtx.resume().catch(() => {}), sleep(60)]).then(() => {
        if (!this.disposed) {
          this.syncInitialPlaybackState();
        }
      });
      return;
    }

    this.syncInitialPlaybackState();
  }

  private syncInitialPlaybackState(): void {
    if (this.disposed || !this.audioCtx) return;

    if (this.audioCtx.state === 'suspended') {
      this.attachGestureUnlockers();
      this.callbacks?.onStatusChange?.('suspended');
      return;
    }

    this.detachGestureUnlockers();
    if (!this.videoEl.paused && !this.videoEl.ended) {
      this.startPlaybackLoop(this.videoEl.currentTime);
    } else {
      this.callbacks?.onStatusChange?.('paused');
    }
  }

  async switchTrack(newTrackIndex: number): Promise<void> {
    if (this.disposed || !this.input) return;
    if (newTrackIndex === this.trackIndex && this.audioSink) return;

    // Trigger resume synchronously inside the click/change event BEFORE any await
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }

    this.stopScheduledAudio();
    this.callbacks?.onStatusChange?.('loading');

    try {
      const mb = await ensureMediabunnyReady();
      if (this.disposed || !this.input) return;

      const tracks = await this.input.getAudioTracks();
      const nextTrack = tracks[newTrackIndex];
      if (!nextTrack) return;

      const canDecode = await nextTrack.canDecode().catch(() => false);
      if (!canDecode) {
        const codec = (await nextTrack.getCodec().catch(() => null)) ?? 'desconhecido';
        this.callbacks?.onStatusChange?.(
          'error',
          `A faixa selecionada usa codec "${String(codec).toUpperCase()}", não suportado pelo decodificador.`
        );
        return;
      }

      this.trackIndex = newTrackIndex;
      this.audioSink = new mb.AudioBufferSink(nextTrack);

      if (this.audioCtx?.state === 'suspended') {
        this.attachGestureUnlockers();
        this.callbacks?.onStatusChange?.('suspended');
        return;
      }

      if (!this.videoEl.paused && !this.videoEl.ended && this.audioCtx?.state === 'running') {
        this.startPlaybackLoop(this.videoEl.currentTime);
      } else {
        this.callbacks?.onStatusChange?.('paused');
      }
    } catch (err) {
      this.callbacks?.onStatusChange?.(
        'error',
        err instanceof Error ? err.message : 'Erro ao trocar faixa de áudio.'
      );
    }
  }

  async unlockAudio(): Promise<void> {
    if (this.disposed || !this.audioCtx) return;
    try {
      await this.audioCtx.resume();
    } catch {
      return;
    }
    if (this.disposed || !this.audioCtx) return;

    if (this.audioCtx.state === 'running') {
      this.detachGestureUnlockers();
      if (!this.videoEl.paused && !this.videoEl.ended) {
        if (!this.activeIterator) {
          this.startPlaybackLoop(this.videoEl.currentTime);
        } else {
          this.callbacks?.onStatusChange?.('playing');
        }
      } else {
        this.callbacks?.onStatusChange?.('paused');
      }
    }
  }

  setVolume(nextVolume: number): void {
    this.volume = Math.max(0, Math.min(1, nextVolume));
    if (this.gainNode && this.audioCtx) {
      const target = this.muted ? 0 : this.volume;
      this.gainNode.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.015);
    }
    if (this.nativeAudioCaptured) {
      this.syncingVideoVolume = true;
      try {
        this.videoEl.volume = this.volume;
      } finally {
        this.syncingVideoVolume = false;
      }
    }
  }

  setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (this.gainNode && this.audioCtx) {
      const target = this.muted ? 0 : this.volume;
      this.gainNode.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.015);
    }
    if (this.nativeAudioCaptured) {
      this.syncingVideoVolume = true;
      try {
        this.videoEl.muted = this.muted;
      } finally {
        this.syncingVideoVolume = false;
      }
    }
  }

  private attachGestureUnlockers(): void {
    if (this.unlockListenersAttached || typeof window === 'undefined') return;
    this.unlockListenersAttached = true;
    window.addEventListener('pointerdown', this.boundUnlockOnGesture, true);
    window.addEventListener('click', this.boundUnlockOnGesture, true);
    window.addEventListener('keydown', this.boundUnlockOnGesture, true);
  }

  private detachGestureUnlockers(): void {
    if (!this.unlockListenersAttached || typeof window === 'undefined') return;
    this.unlockListenersAttached = false;
    window.removeEventListener('pointerdown', this.boundUnlockOnGesture, true);
    window.removeEventListener('click', this.boundUnlockOnGesture, true);
    window.removeEventListener('keydown', this.boundUnlockOnGesture, true);
  }

  private handleCtxStateChange(): void {
    if (this.disposed || !this.audioCtx) return;
    if (this.audioCtx.state === 'running') {
      this.detachGestureUnlockers();
      if (!this.videoEl.paused && !this.videoEl.ended && !this.activeIterator) {
        this.startPlaybackLoop(this.videoEl.currentTime);
      }
    }
  }

  private bindVideoEvents(): void {
    this.videoEl.addEventListener('playing', this.boundOnPlaying);
    this.videoEl.addEventListener('play', this.boundOnPlay);
    this.videoEl.addEventListener('pause', this.boundOnPause);
    this.videoEl.addEventListener('waiting', this.boundOnWaiting);
    this.videoEl.addEventListener('seeking', this.boundOnSeeking);
    this.videoEl.addEventListener('seeked', this.boundOnSeeked);
    this.videoEl.addEventListener('ratechange', this.boundOnRateChange);
    this.videoEl.addEventListener('ended', this.boundOnEnded);
    this.videoEl.addEventListener('volumechange', this.boundOnVolumeChange);
  }

  private unbindVideoEvents(): void {
    this.videoEl.removeEventListener('playing', this.boundOnPlaying);
    this.videoEl.removeEventListener('play', this.boundOnPlay);
    this.videoEl.removeEventListener('pause', this.boundOnPause);
    this.videoEl.removeEventListener('waiting', this.boundOnWaiting);
    this.videoEl.removeEventListener('seeking', this.boundOnSeeking);
    this.videoEl.removeEventListener('seeked', this.boundOnSeeked);
    this.videoEl.removeEventListener('ratechange', this.boundOnRateChange);
    this.videoEl.removeEventListener('ended', this.boundOnEnded);
    this.videoEl.removeEventListener('volumechange', this.boundOnVolumeChange);
  }

  private handlePlay(): void {
    if (this.disposed || !this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  private handlePlaying(): void {
    if (this.disposed || this.isSeeking) return;
    if (this.audioCtx?.state === 'suspended') {
      this.attachGestureUnlockers();
      this.callbacks?.onStatusChange?.('suspended');
      void this.audioCtx.resume().catch(() => {});
      return;
    }
    this.startPlaybackLoop(this.videoEl.currentTime);
  }

  private handlePause(): void {
    this.stopScheduledAudio();
    if (!this.disposed) {
      this.callbacks?.onStatusChange?.(
        this.audioCtx?.state === 'suspended' ? 'suspended' : 'paused'
      );
    }
  }

  private handleWaiting(): void {
    this.stopScheduledAudio();
  }

  private handleSeeking(): void {
    this.isSeeking = true;
    this.stopScheduledAudio();
  }

  private handleSeeked(): void {
    this.isSeeking = false;
    if (!this.disposed && !this.videoEl.paused && !this.videoEl.ended) {
      if (this.audioCtx?.state === 'suspended') {
        this.attachGestureUnlockers();
        this.callbacks?.onStatusChange?.('suspended');
        void this.audioCtx.resume().catch(() => {});
      } else {
        this.startPlaybackLoop(this.videoEl.currentTime);
      }
    }
  }

  private handleRateChange(): void {
    if (!this.disposed && !this.videoEl.paused && !this.videoEl.ended) {
      this.startPlaybackLoop(this.videoEl.currentTime);
    }
  }

  private handleEnded(): void {
    this.stopScheduledAudio();
    if (!this.disposed) {
      this.callbacks?.onStatusChange?.('paused');
    }
  }

  private handleVideoVolumeChange(): void {
    if (this.disposed || this.syncingVideoVolume) return;
    if (!this.nativeAudioCaptured) {
      if (!this.videoEl.muted) {
        this.videoEl.muted = true;
      }
      return;
    }

    const nextMuted = this.videoEl.muted;
    const nextVolume = Math.max(0, Math.min(1, this.videoEl.volume));
    const changed = nextMuted !== this.muted || Math.abs(nextVolume - this.volume) > 0.001;
    if (!changed) return;

    this.muted = nextMuted;
    this.volume = nextVolume;
    if (this.gainNode && this.audioCtx) {
      const target = this.muted ? 0 : this.volume;
      this.gainNode.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.015);
    }
    this.callbacks?.onVolumeChange?.(this.volume, this.muted);
  }

  private stopScheduledAudio(): void {
    this.loopGeneration++;
    const iter = this.activeIterator;
    this.activeIterator = null;
    if (iter) {
      void iter.return?.().catch(() => {});
    }
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources.clear();
  }

  private startPlaybackLoop(startTimeSeconds: number): void {
    if (this.disposed || !this.audioSink || !this.audioCtx || !this.gainNode) return;
    if (this.audioCtx.state !== 'running') {
      this.attachGestureUnlockers();
      this.callbacks?.onStatusChange?.('suspended');
      return;
    }

    this.stopScheduledAudio();
    const gen = ++this.loopGeneration;
    const seekStart = Math.max(0, startTimeSeconds - 0.05);
    const iterator = this.audioSink.buffers(seekStart);
    this.activeIterator = iterator;
    this.callbacks?.onStatusChange?.('playing');

    void (async () => {
      let nextCtxTime: number | null = null;
      const audioCtx = this.audioCtx;
      const gainNode = this.gainNode;
      if (!audioCtx || !gainNode) return;

      let decodedBuffersCount = 0;
      try {
        while (!this.disposed && gen === this.loopGeneration) {
          // Keep ~3.5s of decoded audio queued ahead so minimized browser timer throttling never causes dropouts
          while (
            !this.disposed &&
            gen === this.loopGeneration &&
            nextCtxTime !== null &&
            nextCtxTime - audioCtx.currentTime > 3.5
          ) {
            await sleep(75);
          }

          if (this.disposed || gen !== this.loopGeneration || this.videoEl.paused) {
            break;
          }

          const step = await iterator.next();
          if (step.done) {
            if (
              decodedBuffersCount === 0 &&
              !this.disposed &&
              gen === this.loopGeneration &&
              !this.videoEl.ended
            ) {
              this.callbacks?.onStatusChange?.(
                'error',
                'Não foi possível extrair amostras de áudio desta faixa.'
              );
            }
            break;
          }
          if (this.disposed || gen !== this.loopGeneration || this.videoEl.paused) {
            break;
          }

          decodedBuffersCount++;
          const { buffer, timestamp, duration } = step.value;
          const rate = Math.max(0.25, Math.min(4, this.videoEl.playbackRate || 1));
          const nowCtx = audioCtx.currentTime;
          const videoTime = this.videoEl.currentTime;

          let when = 0;
          let offset = 0;
          let playDuration = buffer.duration / rate;

          if (nextCtxTime === null) {
            const lead = 0.03;
            const targetMediaStart = videoTime + lead * rate;
            if (timestamp + duration <= videoTime) {
              continue;
            }
            if (timestamp < targetMediaStart) {
              offset = Math.max(0, targetMediaStart - timestamp);
              if (offset >= buffer.duration) continue;
              when = nowCtx + lead;
              playDuration = (buffer.duration - offset) / rate;
            } else {
              offset = 0;
              when = nowCtx + (timestamp - videoTime) / rate;
              playDuration = buffer.duration / rate;
            }
            nextCtxTime = when + playDuration;
          } else {
            const expectedWhen = nowCtx + (timestamp - videoTime) / rate;
            const drift = expectedWhen - nextCtxTime;

            if (Math.abs(drift) > 0.14) {
              if (expectedWhen < nowCtx - 0.02) {
                if (timestamp + duration <= videoTime) {
                  continue;
                }
                const lead = 0.025;
                offset = Math.max(0, videoTime + lead * rate - timestamp);
                if (offset >= buffer.duration) continue;
                when = nowCtx + lead;
                playDuration = (buffer.duration - offset) / rate;
              } else {
                when = expectedWhen;
                offset = 0;
                playDuration = buffer.duration / rate;
              }
            } else {
              when = Math.max(nowCtx, nextCtxTime);
              offset = 0;
              playDuration = buffer.duration / rate;
            }
            nextCtxTime = when + playDuration;
          }

          const src = audioCtx.createBufferSource();
          src.buffer = buffer;
          src.playbackRate.value = rate;
          src.connect(gainNode);
          this.activeSources.add(src);
          src.onended = () => {
            this.activeSources.delete(src);
            try {
              src.disconnect();
            } catch {
              // Ignore disconnect errors
            }
          };
          src.start(when, offset);
        }
      } catch (err) {
        if (!this.disposed && gen === this.loopGeneration) {
          this.callbacks?.onStatusChange?.(
            'error',
            err instanceof Error ? err.message : 'Falha ao decodificar faixa de áudio.'
          );
        }
      } finally {
        if (this.activeIterator === iterator) {
          this.activeIterator = null;
        }
        try {
          await iterator.return?.();
        } catch {
          // Ignore close errors
        }
      }
    })();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopScheduledAudio();
    this.detachGestureUnlockers();
    this.unbindVideoEvents();

    const captured = capturedVideoElements.get(this.videoEl);
    if (captured && captured.ctx === this.audioCtx && this.audioCtx) {
      try {
        captured.nativeGain.gain.setValueAtTime(1, this.audioCtx.currentTime);
        if (this.audioCtx.state === 'suspended') {
          void this.audioCtx.resume().catch(() => {});
        }
      } catch {
        // Ignore
      }
    } else if (!this.nativeAudioCaptured) {
      try {
        this.videoEl.muted = this.originalVideoMuted;
      } catch {
        // Ignore if element detached
      }
    }

    if (this.audioCtx) {
      this.audioCtx.removeEventListener('statechange', this.boundOnCtxStateChange);
      this.audioCtx = null;
    }

    try {
      this.gainNode?.disconnect();
    } catch {
      // Ignore
    }
    this.gainNode = null;

    if (this.input) {
      try {
        this.input.dispose();
      } catch {
        // Ignore
      }
      this.input = null;
    }

    this.audioSink = null;
  }
}
