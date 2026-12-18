// Minimal Web Audio API ringtone & ringback synthesizer (works offline, no external audio files)

class TonePlayer {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;

  private ensureContext(): AudioContext | null {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private playBurst(freqs: number[], durationSec: number, gainPeak: number) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    gain.connect(ctx.destination);

    freqs.forEach((f) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    });
  }

  startIncomingRing() {
    this.stop();
    const ring = () => {
      this.playBurst([523.25, 659.25], 0.35, 0.08);
      window.setTimeout(() => {
        if (this.timer !== null) {
          this.playBurst([659.25, 783.99], 0.45, 0.08);
        }
      }, 380);
    };
    ring();
    this.timer = window.setInterval(ring, 2400);
  }

  startOutgoingRingback() {
    this.stop();
    const ring = () => {
      this.playBurst([440, 480], 0.8, 0.03);
    };
    ring();
    this.timer = window.setInterval(ring, 3000);
  }

  stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const tonePlayer = new TonePlayer();
