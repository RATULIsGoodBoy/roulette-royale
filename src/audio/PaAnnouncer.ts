import type { ItemId, ShellType } from '../core/Types.ts';
import type { AudioSynth } from './AudioSynth.ts';

export type PaMode = 'MAJOR' | 'ALL' | 'OFF';

const STORAGE_KEY = 'blackRoomV31_paMode';
const MAJOR_ITEMS = new Set<ItemId>(['KEVLAR', 'HANDCUFFS', 'SAW', 'REVERSE_MAGNET', 'PANIC_BUTTON']);
const VALID_PLAYER_IDS = new Set(['human', 'bot-1', 'bot-2', 'bot-3', 'bot-4', 'bot-5']);

interface QueuedAnnouncement {
  clips: string[];
  chime: boolean;
  priority: number;
}

/**
 * Airport / Train-Station Public Address (PA) Female Voice Announcer.
 * Plays pre-generated static British female voice MP3s from `/audio/pa/`
 * routed through a Web Audio ceiling-horn bandpass + saturation + concourse
 * hall reverb & slapback echo DSP chain. Zero runtime TTS generation.
 */
export class PaAnnouncer {
  private audio: AudioSynth;
  private mode: PaMode = 'MAJOR';
  private bufferCache = new Map<string, AudioBuffer>();
  private inflight = new Map<string, Promise<AudioBuffer | null>>();

  private dspInput: GainNode | null = null;
  private paOutput: GainNode | null = null;
  private concourseReverb: ConvolverNode | null = null;
  private dspBuiltForCtx: AudioContext | null = null;

  private queue: QueuedAnnouncement[] = [];
  private isPlaying = false;
  private lastNotifiedBusy = false;
  private activeSource: AudioBufferSourceNode | null = null;
  private busyListeners = new Set<(busy: boolean) => void>();
  private idleResolvers: Array<() => void> = [];
  private destroyed = false;

  constructor(audio: AudioSynth) {
    this.audio = audio;
    this.mode = this.loadMode();
  }

  private loadMode(): PaMode {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'MAJOR' || saved === 'ALL' || saved === 'OFF') {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return 'MAJOR';
  }

  private saveMode(mode: PaMode): void {
    try {
      window.localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  }

  getMode(): PaMode {
    return this.mode;
  }

  cycleMode(): PaMode {
    const next: PaMode = this.mode === 'MAJOR' ? 'ALL' : this.mode === 'ALL' ? 'OFF' : 'MAJOR';
    this.mode = next;
    this.saveMode(next);
    if (next === 'OFF') {
      this.stopAll();
    } else {
      this.warmEssentialClips();
    }
    return next;
  }

  isBusy(): boolean {
    return !this.isSilenced() && (this.isPlaying || this.queue.length > 0);
  }

  onBusyChange(listener: (busy: boolean) => void): () => void {
    this.busyListeners.add(listener);
    return () => {
      this.busyListeners.delete(listener);
    };
  }

  private notifyBusyState(): void {
    const busy = this.isBusy();
    if (busy === this.lastNotifiedBusy) return;
    this.lastNotifiedBusy = busy;
    for (const listener of Array.from(this.busyListeners)) {
      listener(busy);
    }
  }

  private resolveAllIdle(): void {
    if (this.idleResolvers.length === 0) return;
    const resolvers = this.idleResolvers.splice(0, this.idleResolvers.length);
    for (const resolve of resolvers) {
      resolve();
    }
  }

  /**
   * Resolves immediately when no PA announcement is playing/queued,
   * or waits until the active PA announcement chain completes (with a safety cap).
   */
  waitForIdle(maxWaitMs = 650): Promise<void> {
    if (!this.isBusy()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        resolve();
      };
      const safetyTimer = setTimeout(done, maxWaitMs);
      this.idleResolvers.push(done);
    });
  }

  /** Preload the most frequent clips into RAM once user interacts. */
  warmEssentialClips(): void {
    if (this.mode === 'OFF') return;
    const ctx = this.ensureDspChain();
    if (!ctx) return;
    const essentials = [
      'round_start',
      'win_human',
      'outcome_live',
      'outcome_blank',
      'outcome_shield',
      'outcome_self_blank',
      'bust_human',
    ];
    for (const id of essentials) {
      void this.loadClip(id, ctx);
    }
  }

  private ensureDspChain(): AudioContext | null {
    this.audio.init();
    const ctx = this.audio.getContext();
    if (!ctx) return null;

    if (this.dspBuiltForCtx === ctx && this.dspInput && this.paOutput) {
      return ctx;
    }

    // Input gain into PA horn channel strip
    const input = ctx.createGain();
    input.gain.value = 1.0;

    // 1. High-pass filter at 340Hz (strips studio bass like a terminal horn speaker)
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 340;
    hp.Q.value = 0.85;

    // 2. Nasal public-address microphone resonance peak at 1650Hz
    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = 1650;
    peak.gain.value = 5.5;
    peak.Q.value = 1.35;

    // 3. Low-pass roll-off at 3550Hz (analog terminal speaker bandwidth limit)
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3550;
    lp.Q.value = 0.8;

    // 4. Mild PA amplifier transformer soft-clip saturation
    const shaper = ctx.createWaveShaper();
    const samples = 512;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i += 1) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * 1.65) * 0.92;
    }
    shaper.curve = curve;
    shaper.oversample = '2x';

    // 5. Output master gain (respects AudioSynth mute state on playback)
    const paOut = ctx.createGain();
    paOut.gain.value = 0.92;
    paOut.connect(ctx.destination);

    // Dry horn path
    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.78;

    // Wet Train-Station / Airport Concourse Hall Reverb + 82ms Slapback Echo
    const slapDelay = ctx.createDelay(0.25);
    slapDelay.delayTime.value = 0.082;
    const slapFilter = ctx.createBiquadFilter();
    slapFilter.type = 'bandpass';
    slapFilter.frequency.value = 1200;
    slapFilter.Q.value = 0.7;
    const slapGain = ctx.createGain();
    slapGain.gain.value = 0.24;

    const reverb = this.createConcourseReverb(ctx, 1.15, 2.5);
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.34;

    input.connect(hp);
    hp.connect(peak);
    peak.connect(lp);
    lp.connect(shaper);

    shaper.connect(dryGain);
    dryGain.connect(paOut);

    shaper.connect(slapDelay);
    slapDelay.connect(slapFilter);
    slapFilter.connect(slapGain);
    slapGain.connect(paOut);

    shaper.connect(reverb);
    reverb.connect(reverbGain);
    reverbGain.connect(paOut);

    this.dspInput = input;
    this.paOutput = paOut;
    this.concourseReverb = reverb;
    this.dspBuiltForCtx = ctx;
    return ctx;
  }

  private createConcourseReverb(ctx: AudioContext, durationSec: number, decay: number): ConvolverNode {
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const impulse = ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        const env = Math.pow(1 - i / length, decay);
        const early = i === Math.floor(rate * 0.045) || i === Math.floor(rate * 0.095) ? 0.45 : 0;
        data[i] = (Math.random() * 2 - 1) * env * 0.65 + early;
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = impulse;
    return conv;
  }

  /** Synthesizes the classic 2-tone Airport / Train-Station "DING-DONG" bell chime. */
  private playAirportChime(ctx: AudioContext): Promise<void> {
    if (!this.paOutput || !this.concourseReverb) return Promise.resolve();
    const now = ctx.currentTime;
    const notes: Array<[number, number, number]> = [
      [783.99, 0.0, 0.28], // G5
      [659.25, 0.16, 0.42], // E5
    ];

    for (const [freq, offset, dur] of notes) {
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(freq * 2, now + offset);

      const overtoneGain = ctx.createGain();
      overtoneGain.gain.value = 0.18;

      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.linearRampToValueAtTime(0.22, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);

      osc.connect(gain);
      overtone.connect(overtoneGain);
      overtoneGain.connect(gain);

      gain.connect(this.paOutput);
      gain.connect(this.concourseReverb);

      osc.start(now + offset);
      overtone.start(now + offset);
      osc.stop(now + offset + dur + 0.03);
      overtone.stop(now + offset + dur + 0.03);
    }

    return new Promise((resolve) => {
      setTimeout(resolve, 340);
    });
  }

  private async loadClip(clipId: string, ctx: AudioContext): Promise<AudioBuffer | null> {
    const cached = this.bufferCache.get(clipId);
    if (cached) return cached;

    const pending = this.inflight.get(clipId);
    if (pending) return pending;

    const job = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(`/audio/pa/${clipId}.mp3`);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arr.slice(0));
        this.bufferCache.set(clipId, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        this.inflight.delete(clipId);
      }
    })();

    this.inflight.set(clipId, job);
    return job;
  }

  private enqueue(clips: string[], options: { chime?: boolean; priority?: number; category: 'MAJOR' | 'ALL' }): void {
    if (this.destroyed || this.mode === 'OFF' || this.audio.isMuted()) return;
    if (this.mode === 'MAJOR' && options.category !== 'MAJOR') return;
    if (clips.length === 0) return;

    const priority = options.priority ?? 1;
    if (priority >= 3) {
      this.queue = this.queue.filter((q) => q.priority >= 3);
    } else if (this.queue.length >= 2) {
      this.queue.shift();
    }

    this.queue.push({
      clips,
      chime: Boolean(options.chime),
      priority,
    });

    this.notifyBusyState();
    if (!this.isPlaying) {
      void this.drainQueue();
    }
  }

  private isSilenced(): boolean {
    return this.destroyed || this.mode === 'OFF' || this.audio.isMuted();
  }

  private async ensureAudioRunning(ctx: AudioContext): Promise<boolean> {
    if (ctx.state === 'running') return true;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => setTimeout(resolve, 350)),
      ]);
    } catch {
      return false;
    }
    return (ctx.state as AudioContextState) === 'running';
  }

  private async drainQueue(): Promise<void> {
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.notifyBusyState();

    try {
      while (this.queue.length > 0 && !this.isSilenced()) {
        const item = this.queue.shift()!;
        const ctx = this.ensureDspChain();
        if (!ctx || !this.dspInput) {
          this.queue = [];
          break;
        }

        const running = await this.ensureAudioRunning(ctx);
        if (!running) {
          // Browser blocked autoplay before user gesture — drop queue so game never stalls
          this.queue = [];
          break;
        }

        // Pre-decode all clips in this announcement chain in parallel
        const buffers = await Promise.all(item.clips.map((id) => this.loadClip(id, ctx)));
        const playable = buffers.filter((b): b is AudioBuffer => b !== null);
        if (playable.length === 0) continue;

        if (item.chime && !this.isSilenced()) {
          await this.playAirportChime(ctx);
        }

        for (let i = 0; i < playable.length; i += 1) {
          if (this.isSilenced()) break;
          await this.playBuffer(ctx, playable[i]);
          if (i < playable.length - 1 && !this.isSilenced()) {
            await new Promise((r) => setTimeout(r, 85));
          }
        }

        if (!this.isSilenced()) {
          await new Promise((r) => setTimeout(r, 140));
        }
      }
    } finally {
      this.isPlaying = false;
      this.notifyBusyState();
      if (!this.isBusy()) {
        this.resolveAllIdle();
      }
    }
  }

  private playBuffer(ctx: AudioContext, buffer: AudioBuffer): Promise<void> {
    if (!this.dspInput) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        if (this.activeSource === src) this.activeSource = null;
        resolve();
      };

      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = 1.18;
      src.connect(this.dspInput!);
      this.activeSource = src;
      src.onended = finish;

      const safetyMs = Math.max(700, Math.ceil((buffer.duration / 1.18) * 1000) + 450);
      const safetyTimer = setTimeout(finish, safetyMs);

      try {
        src.start();
      } catch {
        finish();
      }
    });
  }

  stopAll(): void {
    this.queue = [];
    if (this.activeSource) {
      try {
        this.activeSource.stop();
      } catch {
        // Ignore already stopped
      }
      this.activeSource = null;
    }
    this.isPlaying = false;
    this.notifyBusyState();
    this.resolveAllIdle();
  }

  private normalizePlayerId(playerId: string): string | null {
    return VALID_PLAYER_IDS.has(playerId) ? playerId : null;
  }

  // --- High-Level Game Event Announcements ---

  announceRoundStart(): void {
    this.enqueue(['round_start'], { chime: true, priority: 1, category: 'ALL' });
  }

  announceItemUsed(itemId: ItemId): void {
    if (itemId === 'ADRENALINE') return;
    const category = MAJOR_ITEMS.has(itemId) ? 'MAJOR' : 'ALL';
    this.enqueue([`item_${itemId}`], { chime: false, priority: 2, category });
  }

  announceBust(playerId: string): void {
    const pid = this.normalizePlayerId(playerId);
    if (!pid) return;
    this.enqueue([`bust_${pid}`], { chime: true, priority: 3, category: 'MAJOR' });
  }

  announceWinner(winnerId: string | null): void {
    if (!winnerId) {
      this.enqueue(['win_none'], { chime: true, priority: 3, category: 'MAJOR' });
      return;
    }
    const pid = this.normalizePlayerId(winnerId);
    if (!pid) return;
    this.enqueue([`win_${pid}`], { chime: true, priority: 3, category: 'MAJOR' });
  }

  announceReverseMagnet(): void {
    this.enqueue(['outcome_reflect'], { chime: false, priority: 3, category: 'MAJOR' });
  }

  announceAim(shooterId: string, targetId: string): void {
    const s = this.normalizePlayerId(shooterId);
    const t = this.normalizePlayerId(targetId);
    if (!s || !t) return;
    this.enqueue([`aim_${s}__${t}`], { chime: false, priority: 3, category: 'MAJOR' });
  }

  announceShotOutcome(
    targetId: string,
    shell: ShellType,
    armorBlocked: boolean,
    sawedBonus: boolean,
    isSelfShot: boolean,
    eliminated: boolean,
  ): void {
    const clips: string[] = [];
    if (shell === 'LIVE') {
      if (armorBlocked) {
        clips.push('outcome_shield');
      } else if (sawedBonus) {
        clips.push('outcome_live_2x');
      } else {
        clips.push('outcome_live');
      }
    } else if (isSelfShot) {
      clips.push('outcome_self_blank');
    } else {
      clips.push('outcome_blank');
    }

    if (eliminated) {
      const pid = this.normalizePlayerId(targetId);
      if (pid) clips.push(`elim_${pid}`);
    }

    this.enqueue(clips, { chime: eliminated, priority: eliminated ? 4 : 3, category: 'MAJOR' });
  }

  announceGameOver(victory: boolean): void {
    this.enqueue([victory ? 'match_victory' : 'match_defeat'], {
      chime: true,
      priority: 5,
      category: 'MAJOR',
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.busyListeners.clear();
    this.stopAll();
    this.bufferCache.clear();
  }
}
