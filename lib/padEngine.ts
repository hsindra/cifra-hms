// Motor de áudio do modo Show (Web Audio, só no navegador).
//
// Dois canais independentes: `base` (o pad da música, toca o tempo todo) e
// `comp` (o complemento do trecho, por cima da base). Cada canal toca um
// arquivo em loop contínuo — o fim de uma volta se sobrepõe ao começo da
// próxima com crossfade, sem emenda audível — e transposto em semitons
// (mudando a velocidade, o que em pad quase não se nota).

import { ensureLocalPad } from './padCache';

export type PadChannel = 'base' | 'comp';

export interface PadSlot {
  fileId: string;
  url: string | null;
  semitones: number;
  /** Texto pra mostrar o que está tocando (ex: "Warm leve (E)"). */
  label: string;
}

export interface PadEngineState {
  base: PadSlot | null;
  comp: PadSlot | null;
  loading: PadChannel | null;
  error: string | null;
  volume: Record<PadChannel, number>;
}

const FADE_IN = 2.5;
const FADE_OUT = 2.5;
const MAX_LOOP_OVERLAP = 4;
const MAX_BUFFERS = 4;

type Voice = { stop: (fade: number) => void };

function equalPowerCurve(rising: boolean): Float32Array {
  const n = 64;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    curve[i] = rising ? Math.sin((x * Math.PI) / 2) : Math.cos((x * Math.PI) / 2);
  }
  return curve;
}
const RISE = equalPowerCurve(true);
const FALL = equalPowerCurve(false);

class PadEngine {
  private ctx: AudioContext | null = null;
  private channelGain: Partial<Record<PadChannel, GainNode>> = {};
  private voices: Partial<Record<PadChannel, Voice>> = {};
  private buffers = new Map<string, AudioBuffer>();
  private loads = new Map<string, Promise<AudioBuffer>>();
  private wakeLock: { release: () => Promise<void> } | null = null;
  private listeners = new Set<(s: PadEngineState) => void>();
  private requestSeq: Record<PadChannel, number> = { base: 0, comp: 0 };
  state: PadEngineState = {
    base: null,
    comp: null,
    loading: null,
    error: null,
    volume: { base: 0.8, comp: 0.7 },
  };

  subscribe(fn: (s: PadEngineState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<PadEngineState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
  }

  /** Cria/retoma o áudio — precisa ser chamado dentro de um toque (regra do
   * iOS pra liberar som). */
  unlock(): AudioContext {
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      // iOS 17+: toca mesmo com a chave do silencioso ligada.
      const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (session) {
        try {
          session.type = 'playback';
        } catch {
          /* ignora */
        }
      }
      for (const ch of ['base', 'comp'] as PadChannel[]) {
        const g = this.ctx.createGain();
        g.gain.value = this.state.volume[ch];
        g.connect(this.ctx.destination);
        this.channelGain[ch] = g;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  setVolume(ch: PadChannel, v: number) {
    const vol = Math.max(0, Math.min(1, v));
    const g = this.channelGain[ch];
    if (g && this.ctx) g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.05);
    this.set({ volume: { ...this.state.volume, [ch]: vol } });
  }

  private async loadBuffer(slot: PadSlot): Promise<AudioBuffer> {
    const hit = this.buffers.get(slot.fileId);
    if (hit) {
      // LRU: reinsere no fim.
      this.buffers.delete(slot.fileId);
      this.buffers.set(slot.fileId, hit);
      return hit;
    }
    let p = this.loads.get(slot.fileId);
    if (!p) {
      p = (async () => {
        const blob = await ensureLocalPad({ id: slot.fileId, url: slot.url });
        const data = await blob.arrayBuffer();
        const ctx = this.unlock();
        const buf = await new Promise<AudioBuffer>((resolve, reject) =>
          ctx.decodeAudioData(data, resolve, reject)
        );
        this.buffers.set(slot.fileId, buf);
        // Áudio decodificado ocupa muita memória: guarda só os últimos.
        while (this.buffers.size > MAX_BUFFERS) {
          const oldest = this.buffers.keys().next().value as string;
          const inUse = [this.state.base?.fileId, this.state.comp?.fileId].includes(oldest);
          if (inUse) break;
          this.buffers.delete(oldest);
        }
        return buf;
      })().finally(() => this.loads.delete(slot.fileId));
      this.loads.set(slot.fileId, p);
    }
    return p;
  }

  /** Já baixa/decodifica o arquivo pra trocar sem demora depois. */
  preload(slot: PadSlot | null) {
    if (slot) void this.loadBuffer(slot).catch(() => null);
  }

  /** Toca `slot` no canal (crossfade com o que estava), ou para com fade
   * se `slot` for null. Mesmo arquivo e tom: continua sem reiniciar. */
  async play(ch: PadChannel, slot: PadSlot | null): Promise<void> {
    const ctx = this.unlock();
    const current = this.state[ch];
    if (
      slot &&
      current &&
      current.fileId === slot.fileId &&
      current.semitones === slot.semitones &&
      this.voices[ch]
    ) {
      return;
    }
    const seq = ++this.requestSeq[ch];
    if (!slot) {
      this.voices[ch]?.stop(FADE_OUT);
      this.voices[ch] = undefined;
      this.set({ [ch]: null } as Partial<PadEngineState>);
      this.updateWakeLock();
      return;
    }
    this.set({ loading: ch, error: null });
    let buffer: AudioBuffer;
    try {
      buffer = await this.loadBuffer(slot);
    } catch (err) {
      if (seq === this.requestSeq[ch]) this.set({ loading: null, error: (err as Error).message });
      return;
    }
    // Enquanto carregava, chegou outro pedido pro canal: esse fica pra trás.
    if (seq !== this.requestSeq[ch]) return;
    this.voices[ch]?.stop(FADE_OUT);
    this.voices[ch] = this.startVoice(ctx, buffer, 2 ** (slot.semitones / 12), this.channelGain[ch]!);
    this.set({ [ch]: slot, loading: null } as Partial<PadEngineState>);
    this.updateWakeLock();
  }

  stopAll() {
    this.requestSeq.base++;
    this.requestSeq.comp++;
    for (const ch of ['base', 'comp'] as PadChannel[]) {
      this.voices[ch]?.stop(FADE_OUT);
      this.voices[ch] = undefined;
    }
    this.set({ base: null, comp: null, loading: null });
    this.updateWakeLock();
  }

  private startVoice(ctx: AudioContext, buffer: AudioBuffer, rate: number, dest: AudioNode): Voice {
    const out = ctx.createGain();
    out.connect(dest);
    const t0 = ctx.currentTime + 0.05;
    // Rampas (e não curvas) no ganho do canal: podem ser canceladas no stop.
    out.gain.setValueAtTime(0, t0);
    out.gain.linearRampToValueAtTime(1, t0 + FADE_IN);

    const period = buffer.duration / rate;
    const overlap = Math.min(MAX_LOOP_OVERLAP, period / 4);
    const step = period - overlap;
    const sources: AudioBufferSourceNode[] = [];
    let next = 0;
    let stopped = false;

    // Cada volta entra com fade (menos a primeira) e sai com fade nos últimos
    // `overlap` segundos, cruzando com a volta seguinte.
    const scheduleAhead = () => {
      if (stopped) return;
      while (t0 + next * step < ctx.currentTime + 3) {
        const start = t0 + next * step;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = rate;
        const g = ctx.createGain();
        src.connect(g);
        g.connect(out);
        // Curvas não podem coincidir com outro evento no mesmo parâmetro.
        if (next > 0) g.gain.setValueCurveAtTime(RISE, start, overlap);
        g.gain.setValueCurveAtTime(FALL, start + period - overlap, overlap);
        src.start(start);
        src.stop(start + period + 0.05);
        src.onended = () => {
          const i = sources.indexOf(src);
          if (i >= 0) sources.splice(i, 1);
          g.disconnect();
        };
        sources.push(src);
        next++;
      }
    };
    scheduleAhead();
    const timer = window.setInterval(scheduleAhead, 500);

    return {
      stop: (fade: number) => {
        if (stopped) return;
        stopped = true;
        window.clearInterval(timer);
        const now = ctx.currentTime;
        out.gain.cancelScheduledValues(now);
        out.gain.setValueAtTime(out.gain.value, now);
        out.gain.linearRampToValueAtTime(0, now + fade);
        for (const s of sources) {
          try {
            s.stop(now + fade + 0.05);
          } catch {
            /* já parado */
          }
        }
        window.setTimeout(() => out.disconnect(), (fade + 0.3) * 1000);
      },
    };
  }

  // Tela acesa enquanto toca: com a tela apagada o iOS pausa o áudio.
  private async updateWakeLock() {
    const playing = Boolean(this.voices.base || this.voices.comp);
    const nav = navigator as unknown as {
      wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (playing && !this.wakeLock && nav.wakeLock) {
      try {
        this.wakeLock = await nav.wakeLock.request('screen');
      } catch {
        /* sem permissão: segue sem */
      }
    } else if (!playing && this.wakeLock) {
      const lock = this.wakeLock;
      this.wakeLock = null;
      await lock.release().catch(() => null);
    }
  }

  /** Ao voltar pro app, o wake lock solto pelo sistema é pedido de novo. */
  reacquireWakeLock() {
    this.wakeLock = null;
    void this.updateWakeLock();
  }
}

let engine: PadEngine | null = null;

export function getPadEngine(): PadEngine {
  if (!engine) {
    engine = new PadEngine();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') engine?.reacquireWakeLock();
      });
    }
  }
  return engine;
}

export type { PadEngine };
