import { CarState } from '../types';

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private turboGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private initialized = false;
  private enabled = true;
  private volume = 0.65;
  private lastGear = 1;
  private shiftCutTimer = 0;

  public init(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? this.volume : 0;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine V6 Hybrid synth (sawtooth + triangle through resonant filter)
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 600;
      engineFilter.Q.value = 2.4;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0.001;
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 110;
      osc1.connect(engineFilter);
      osc1.start();

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 220;
      osc2.connect(engineFilter);
      osc2.start();

      // Turbo whine
      const turboGain = ctx.createGain();
      turboGain.gain.value = 0.001;
      turboGain.connect(master);
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 900;
      turboOsc.connect(turboGain);
      turboOsc.start();

      // White noise buffer for tire screech & aerodynamic wind
      const noiseLen = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      // Tire screech bandpass
      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1450;
      screechFilter.Q.value = 5.5;
      const screechGain = ctx.createGain();
      screechGain.gain.value = 0.0001;
      screechSrc.connect(screechFilter);
      screechFilter.connect(screechGain);
      screechGain.connect(master);
      screechSrc.start();

      // Wind rush lowpass
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 420;
      const windGain = ctx.createGain();
      windGain.gain.value = 0.0001;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(master);
      windSrc.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.turboOsc = turboOsc;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;
      this.turboGain = turboGain;
      this.screechGain = screechGain;
      this.windGain = windGain;
      this.initialized = true;
    } catch {
      // Audio unavailable
    }
  }

  public setConfig(enabled: boolean, volume: number): void {
    this.enabled = enabled;
    this.volume = volume;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(enabled ? volume : 0, this.ctx.currentTime, 0.05);
    }
  }

  public muteEngine(): void {
    if (!this.initialized || !this.ctx) return;
    const t = this.ctx.currentTime;
    this.engineGain?.gain.setTargetAtTime(0.0001, t, 0.08);
    this.turboGain?.gain.setTargetAtTime(0.0001, t, 0.08);
    this.screechGain?.gain.setTargetAtTime(0.0001, t, 0.08);
    this.windGain?.gain.setTargetAtTime(0.0001, t, 0.08);
  }

  public update(car: CarState, dt: number): void {
    if (!this.initialized || !this.ctx || !this.enabled) return;
    if (this.ctx.state === 'suspended') return;

    const t = this.ctx.currentTime;

    // Detect gear shift for brief ignition-cut sound
    if (car.gear !== this.lastGear) {
      this.lastGear = car.gear;
      this.shiftCutTimer = 0.065;
    }
    if (this.shiftCutTimer > 0) this.shiftCutTimer -= dt;

    const rpmNorm = Math.max(0, Math.min(1, (car.rpm - 4000) / 9500));
    const baseFreq = 82 + rpmNorm * 235;

    this.engineOsc1?.frequency.setTargetAtTime(baseFreq, t, 0.025);
    this.engineOsc2?.frequency.setTargetAtTime(baseFreq * 1.98, t, 0.025);
    this.engineFilter?.frequency.setTargetAtTime(420 + rpmNorm * 2100 + (car.ersActive ? 450 : 0), t, 0.03);

    const engVol = this.shiftCutTimer > 0 ? 0.05 : 0.14 + rpmNorm * 0.14;
    this.engineGain?.gain.setTargetAtTime(engVol, t, 0.02);

    // Turbo whine
    this.turboOsc?.frequency.setTargetAtTime(950 + rpmNorm * 1950 + (car.ersActive ? 350 : 0), t, 0.04);
    this.turboGain?.gain.setTargetAtTime(0.01 + rpmNorm * 0.028 + (car.ersActive ? 0.018 : 0), t, 0.04);

    // Tire screech
    const screech = car.speed > 10 ? Math.max(0, (car.slipRatio - 0.18) * 0.22) : 0;
    this.screechGain?.gain.setTargetAtTime(Math.min(0.16, screech), t, 0.03);

    // Aero wind
    const wind = Math.min(0.14, (car.speed / 95) * 0.11);
    this.windGain?.gain.setTargetAtTime(wind, t, 0.06);
  }

  public playStartLightBeep(isGo: boolean): void {
    if (!this.initialized || !this.ctx || !this.enabled || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = isGo ? 980 : 520;
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (isGo ? 0.45 : 0.18));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + (isGo ? 0.46 : 0.2));
  }

  public playCollision(intensity: number): void {
    if (!this.initialized || !this.ctx || !this.enabled || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.16);
    g.gain.setValueAtTime(Math.min(0.35, 0.12 + intensity * 0.25), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 0.2);
  }
}
