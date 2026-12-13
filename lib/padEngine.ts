// Motor de áudio do modo Show (só no navegador).
//
// Dois canais independentes: `base` (o pad da música, toca o tempo todo) e
// `comp` (o complemento do trecho, por cima da base).
//
// Pads costumam ser arquivos longos (10+ minutos, dezenas de MB): decodificar
// tudo na memória (AudioBuffer) passaria de 200 MB por arquivo e o iPhone
// fecharia o app. Por isso cada pad toca num <audio> em streaming, lendo do
// arquivo guardado no aparelho, ligado ao Web Audio só pra controlar o volume
// e os fades. A transposição muda a velocidade sem preservar a afinação
// (playbackRate com preservesPitch desligado), e o loop cruza o fim de uma
// volta com o começo da próxima usando um segundo <audio>.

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
/** Players por canal: o que toca, o que entra no loop e o que sai num fade. */
const DECKS_PER_CHANNEL = 3;

type Deck = { el: HTMLAudioElement; gain: GainNode; busy: boolean };
type Voice = { stop: (fade: number) => void };

/** WAV curtinho em silêncio, usado pra "liberar" os players dentro do toque
 * (no iOS, um <audio> só toca sozinho depois de ter tocado num toque). */
function silentWavUrl(): string {
  const rate = 8000;
  const samples = 800;
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, samples * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

function setRate(el: HTMLAudioElement, rate: number) {
  const anyEl = el as HTMLAudioElement & {
    preservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
    mozPreservesPitch?: boolean;
  };
  // Sem preservar a afinação: mais rápido = mais agudo (é a transposição).
  anyEl.preservesPitch = false;
  anyEl.webkitPreservesPitch = false;
  anyEl.mozPreservesPitch = false;
  el.defaultPlaybackRate = rate;
  el.playbackRate = rate;
}

class PadEngine {
  private ctx: AudioContext | null = null;
  private channelGain: Partial<Record<PadChannel, GainNode>> = {};
  private decks: Partial<Record<PadChannel, Deck[]>> = {};
  private voices: Partial<Record<PadChannel, Voice>> = {};
  private wakeLock: { release: () => Promise<void> } | null = null;
  private listeners = new Set<(s: PadEngineState) => void>();
  private requestSeq: Record<PadChannel, number> = { base: 0, comp: 0 };
  private silentUrl: string | null = null;
  private playersUnlocked = false;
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
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(patch: Partial<PadEngineState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn(this.state);
    this.updateMediaSession();
  }

  /** Nome que aparece na Central de Controle / tela bloqueada. */
  private mediaTitle = 'Pad';

  setMediaTitle(title: string) {
    this.mediaTitle = title;
    this.updateMediaSession();
  }

  /** Central de Controle / tela bloqueada: mostra o que está tocando, e o
   * pausar de lá para o Show de verdade (senão o app acharia que continua). */
  private updateMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const playing = Boolean(this.state.base || this.state.comp);
    try {
      if (playing && typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: this.mediaTitle,
          artist: [this.state.base?.label, this.state.comp?.label].filter(Boolean).join(' + '),
          album: 'CifraX · Show',
        });
      }
      ms.playbackState = playing ? 'playing' : 'paused';
      const stop = () => this.stopAll();
      ms.setActionHandler('pause', stop);
      ms.setActionHandler('stop', stop);
    } catch {
      /* navegador sem suporte a alguma ação */
    }
  }

  /** Cria/retoma o áudio e libera os players — precisa ser chamado dentro de
   * um toque (regra do iOS). Depois disso, o Show troca de pad sozinho. */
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
      this.silentUrl = silentWavUrl();
      for (const ch of ['base', 'comp'] as PadChannel[]) {
        const g = this.ctx.createGain();
        g.gain.value = this.state.volume[ch];
        g.connect(this.ctx.destination);
        this.channelGain[ch] = g;
        const decks: Deck[] = [];
        for (let i = 0; i < DECKS_PER_CHANNEL; i++) {
          const el = new Audio();
          el.preload = 'auto';
          el.setAttribute('playsinline', '');
          // Permite a janela de saída de áudio do iOS (AirPlay/Bluetooth).
          el.setAttribute('x-webkit-airplay', 'allow');
          const gain = this.ctx.createGain();
          gain.gain.value = 0;
          this.ctx.createMediaElementSource(el).connect(gain);
          gain.connect(g);
          decks.push({ el, gain, busy: false });
        }
        this.decks[ch] = decks;
      }
    }
    this.ensureRunning();
    // Libera os players parados (toca o silêncio e pausa), ainda no toque —
    // uma vez basta: depois o iOS deixa cada player tocar sozinho.
    if (!this.playersUnlocked) {
      this.playersUnlocked = true;
      for (const ch of ['base', 'comp'] as PadChannel[]) {
        for (const d of this.decks[ch] ?? []) {
          if (d.busy || !this.silentUrl) continue;
          d.el.src = this.silentUrl;
          d.el
            .play()
            .then(() => {
              // Se nesse meio-tempo o player já recebeu um pad, não pausa.
              if (!d.busy) d.el.pause();
            })
            .catch(() => null);
        }
      }
    }
    return this.ctx;
  }

  /** Religa o mixer de áudio. No iPhone, com tudo pausado o Safari deixa o
   * AudioContext em "interrupted" (não só "suspended"): o <audio> volta a
   * tocar, mas sem som saindo. Por isso: qualquer estado que não seja
   * "running" pede resume. */
  private ensureRunning(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || (ctx.state as string) === 'running') return Promise.resolve();
    return ctx.resume().catch(() => undefined);
  }

  /** O app voltou pra frente / alguém tocou: religa o mixer se preciso. */
  wake() {
    void this.ensureRunning();
  }

  /** O navegador tem a janela de escolha de saída de áudio (Safari/iOS)? */
  canPickOutput(): boolean {
    return (
      typeof HTMLMediaElement !== 'undefined' &&
      typeof (HTMLMediaElement.prototype as unknown as { webkitShowPlaybackTargetPicker?: unknown })
        .webkitShowPlaybackTargetPicker === 'function'
    );
  }

  /** Abre a janela do iOS de saída de áudio (onde o som vai sair: alto-falante,
   * fone/caixa Bluetooth, AirPlay). Precisa ser chamado num toque. */
  pickOutput(): boolean {
    this.unlock();
    const decks = [...(this.decks.base ?? []), ...(this.decks.comp ?? [])];
    const el = (decks.find((d) => d.busy && !d.el.paused) ?? decks[0])?.el as
      | (HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void })
      | undefined;
    if (!el?.webkitShowPlaybackTargetPicker) return false;
    try {
      el.webkitShowPlaybackTargetPicker();
      return true;
    } catch {
      return false;
    }
  }

  setVolume(ch: PadChannel, v: number) {
    const vol = Math.max(0, Math.min(1, v));
    const g = this.channelGain[ch];
    if (g && this.ctx) g.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.05);
    this.set({ volume: { ...this.state.volume, [ch]: vol } });
  }

  /** Garante a cópia do arquivo no aparelho, pra trocar sem demora depois. */
  preload(slot: PadSlot | null) {
    if (slot) void ensureLocalPad({ id: slot.fileId, url: slot.url }).catch(() => null);
  }

  /** Toca `slot` no canal (crossfade com o que estava), ou para com fade
   * se `slot` for null. Mesmo arquivo e tom: continua sem reiniciar. */
  async play(ch: PadChannel, slot: PadSlot | null): Promise<void> {
    this.unlock();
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
      void this.updateWakeLock();
      return;
    }
    this.set({ loading: ch, error: null });
    let blob: Blob;
    try {
      blob = await ensureLocalPad({ id: slot.fileId, url: slot.url });
    } catch (err) {
      if (seq === this.requestSeq[ch]) this.set({ loading: null, error: (err as Error).message });
      return;
    }
    // Enquanto carregava, chegou outro pedido pro canal: esse fica pra trás.
    if (seq !== this.requestSeq[ch]) return;
    await this.ensureRunning();
    if (seq !== this.requestSeq[ch]) return;
    this.voices[ch]?.stop(FADE_OUT);
    this.voices[ch] = this.startVoice(ch, blob, 2 ** (slot.semitones / 12));
    this.set({ [ch]: slot, loading: null } as Partial<PadEngineState>);
    void this.updateWakeLock();
  }

  stopAll() {
    this.requestSeq.base++;
    this.requestSeq.comp++;
    for (const ch of ['base', 'comp'] as PadChannel[]) {
      this.voices[ch]?.stop(FADE_OUT);
      this.voices[ch] = undefined;
    }
    this.set({ base: null, comp: null, loading: null });
    void this.updateWakeLock();
  }

  private takeDeck(ch: PadChannel): Deck {
    const decks = this.decks[ch]!;
    const free = decks.find((d) => !d.busy);
    // Todos ocupados (trocas muito rápidas): reaproveita o primeiro.
    const deck = free ?? decks[0];
    deck.busy = true;
    return deck;
  }

  private fadeOut(deck: Deck, fade: number) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    deck.gain.gain.cancelScheduledValues(now);
    deck.gain.gain.setValueAtTime(deck.gain.gain.value, now);
    deck.gain.gain.linearRampToValueAtTime(0, now + fade);
    window.setTimeout(() => {
      deck.el.pause();
      deck.busy = false;
    }, (fade + 0.2) * 1000);
  }

  private fadeIn(deck: Deck, fade: number) {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    deck.gain.gain.cancelScheduledValues(now);
    deck.gain.gain.setValueAtTime(0, now);
    deck.gain.gain.linearRampToValueAtTime(1, now + fade);
  }

  private startVoice(ch: PadChannel, blob: Blob, rate: number): Voice {
    const url = URL.createObjectURL(blob);
    let stopped = false;
    let current = this.takeDeck(ch);
    const owned = new Set<Deck>([current]);

    const startDeck = (deck: Deck, fade: number) => {
      deck.el.src = url;
      setRate(deck.el, rate);
      deck.el.currentTime = 0;
      this.fadeIn(deck, fade);
      void deck.el.play().catch((err) => this.set({ error: `Não foi possível tocar: ${err.message}` }));
    };
    startDeck(current, FADE_IN);

    // Perto do fim da volta, a próxima começa noutro player e as duas se
    // cruzam — sem o "buraco" do loop simples.
    const timer = window.setInterval(() => {
      if (stopped) return;
      const el = current.el;
      const duration = el.duration;
      if (!Number.isFinite(duration) || duration <= 0) return;
      const overlapMedia = Math.min(MAX_LOOP_OVERLAP * rate, duration / 4);
      if (el.currentTime < duration - overlapMedia) return;
      const next = this.takeDeck(ch);
      owned.add(next);
      const fade = overlapMedia / rate;
      startDeck(next, fade);
      const old = current;
      this.fadeOut(old, fade);
      window.setTimeout(() => owned.delete(old), (fade + 0.3) * 1000);
      current = next;
    }, 250);

    return {
      stop: (fade: number) => {
        if (stopped) return;
        stopped = true;
        window.clearInterval(timer);
        for (const d of owned) this.fadeOut(d, fade);
        window.setTimeout(() => URL.revokeObjectURL(url), (fade + 1) * 1000);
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
        if (document.visibilityState === 'visible') {
          engine?.wake();
          engine?.reacquireWakeLock();
        }
      });
    }
  }
  return engine;
}

export type { PadEngine };
