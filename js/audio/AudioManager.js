/* ============================================================
   AudioManager.js  (Version 2)
   ------------------------------------------------------------
   All audio is still SYNTHESIZED with the Web Audio API (no files,
   works offline). V2 adds a lot of immersion:

     • Surface-aware footsteps (carpet / concrete / tile / water)
     • A HEARTBEAT + tense drone that rise as a monster closes in
     • Ambient DRIPPING, air VENTS, and distant noises
     • Door creaks + flashlight clicks
     • Directional (stereo-panned) monster drone

   To use real recordings later, load AudioBuffers and play them in
   these same methods — nothing else in the game needs to change.
   ============================================================ */

BR.AudioManager = class {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.ambientOn = false;
    this._heartTimer = 0;
    this._chaseLevel = 0;
  }

  resume() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      this._buildGraph();
      this.ready = true;
    } catch (e) {
      console.warn("Web Audio unavailable — running without sound.", e);
    }
  }

  _buildGraph() {
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = BR.Config.audio.masterVolume;
    this.master.connect(ctx.destination);

    // Echo bus for footsteps / drips (that lonely cavernous tail).
    this.echo = ctx.createGain();
    this.echo.gain.value = 0.35;
    const delay = ctx.createDelay(); delay.delayTime.value = 0.23;
    const fb = ctx.createGain(); fb.gain.value = 0.35;
    this.echo.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(this.master);

    // Ambient hum.
    this.humGain = ctx.createGain(); this.humGain.gain.value = 0; this.humGain.connect(this.master);
    this._osc(55, "sine").connect(this.humGain);
    this._osc(110, "sine").connect(this.humGain);

    // Fluorescent buzz.
    this.buzzGain = ctx.createGain(); this.buzzGain.gain.value = 0; this.buzzGain.connect(this.master);
    const bf = ctx.createBiquadFilter(); bf.type = "bandpass"; bf.frequency.value = 1100; bf.Q.value = 6;
    bf.connect(this.buzzGain); this._osc(120, "sawtooth").connect(bf);

    // Air VENTS — a steady, breathy noise layer.
    this.ventGain = ctx.createGain(); this.ventGain.gain.value = 0; this.ventGain.connect(this.master);
    const vf = ctx.createBiquadFilter(); vf.type = "bandpass"; vf.frequency.value = 340; vf.Q.value = 0.7;
    vf.connect(this.ventGain);
    const vn = this._noiseSource(); vn.connect(vf); vn.start();

    // Sprint breathing.
    this.breathEnable = ctx.createGain(); this.breathEnable.gain.value = 0; this.breathEnable.connect(this.master);
    const bAmp = ctx.createGain(); bAmp.gain.value = 0.5; bAmp.connect(this.breathEnable);
    const brf = ctx.createBiquadFilter(); brf.type = "bandpass"; brf.frequency.value = 500; brf.connect(bAmp);
    const bn = this._noiseSource(); bn.connect(brf); bn.start();
    const bLFO = this._osc(0.6, "sine"); const bDepth = ctx.createGain(); bDepth.gain.value = 0.5;
    bLFO.connect(bDepth); bDepth.connect(bAmp.gain);

    // MONSTER drone (stereo-panned).
    this.monsterGain = ctx.createGain(); this.monsterGain.gain.value = 0;
    this.monsterPan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (this.monsterPan) { this.monsterGain.connect(this.monsterPan); this.monsterPan.connect(this.master); }
    else this.monsterGain.connect(this.master);
    const mf = ctx.createBiquadFilter(); mf.type = "lowpass"; mf.frequency.value = 320; mf.connect(this.monsterGain);
    this._osc(64, "sawtooth").connect(mf);
    const vib = this._osc(5, "sine"); const vibD = ctx.createGain(); vibD.gain.value = 8;
    vib.connect(vibD); vibD.connect(mf.frequency);

    // CHASE music — two detuned, dissonant drones that swell during a chase.
    this.chaseGain = ctx.createGain(); this.chaseGain.gain.value = 0; this.chaseGain.connect(this.master);
    const cf = ctx.createBiquadFilter(); cf.type = "lowpass"; cf.frequency.value = 600; cf.connect(this.chaseGain);
    this._osc(98, "sawtooth").connect(cf);
    this._osc(103, "sawtooth").connect(cf);    // ~5 Hz beating = unease
  }

  /* ---------- builders ---------- */
  _osc(freq, type) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.start(); return o; }
  _noiseSource() {
    if (!this._noiseBuf) {
      const ctx = this.ctx, len = ctx.sampleRate;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this._noiseBuf = buf;
    }
    const s = this.ctx.createBufferSource(); s.buffer = this._noiseBuf; s.loop = true; return s;
  }

  /* ---------- ambient control ---------- */
  startAmbient() {
    if (!this.ready) return;
    this.ambientOn = true;
    this._ramp(this.humGain.gain, 0.06, 1.5);
    this._ramp(this.buzzGain.gain, 0.02, 1.5);
    this._ramp(this.ventGain.gain, 0.03, 2.0);
    this._scheduleAmbientEvent();      // start random drips / distant noises
  }
  stopAmbient() {
    if (!this.ready) return;
    this.ambientOn = false;
    this._ramp(this.humGain.gain, 0, 0.4);
    this._ramp(this.buzzGain.gain, 0, 0.4);
    this._ramp(this.ventGain.gain, 0, 0.4);
    this._ramp(this.monsterGain.gain, 0, 0.4);
    this._ramp(this.chaseGain.gain, 0, 0.4);
    this.setBreathing(false);
  }

  /** Occasional water drips + distant metallic noises while ambient is on. */
  _scheduleAmbientEvent() {
    if (!this.ambientOn) return;
    const delay = 2500 + Math.random() * 6000;
    setTimeout(() => {
      if (!this.ambientOn) return;
      if (Math.random() < 0.6) this._drip(); else this._distantNoise();
      this._scheduleAmbientEvent();
    }, delay);
  }

  _drip() {
    const ctx = this.ctx, now = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(900 + Math.random() * 500, now);
    o.frequency.exponentialRampToValueAtTime(300, now + 0.12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    o.connect(g); g.connect(this.echo); o.start(now); o.stop(now + 0.16);
  }

  _distantNoise() {
    const ctx = this.ctx, now = ctx.currentTime;
    const n = this._noiseSource(); n.loop = false;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 200 + Math.random() * 200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0, now); g.gain.linearRampToValueAtTime(0.1, now + 0.2);
    g.gain.linearRampToValueAtTime(0.0, now + 0.8);
    n.connect(f); f.connect(g); g.connect(this.echo); n.start(now); n.stop(now + 0.85);
  }

  /* ---------- footsteps (surface-aware) ---------- */
  footstep(sprint, surface) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;

    if (surface === "tile-water") { this._splash(sprint); return; }

    const src = this._noiseSource(); src.loop = false;
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    let vol = sprint ? 0.5 : 0.32;
    let echoAmt = 0.6;
    // Different surfaces = different timbre.
    if (surface === "carpet") { filter.type = "lowpass"; filter.frequency.value = sprint ? 380 : 260; vol *= 0.8; echoAmt = 0.25; }
    else if (surface === "tile") { filter.type = "highpass"; filter.frequency.value = 900; echoAmt = 0.9; }
    else { filter.type = "lowpass"; filter.frequency.value = sprint ? 700 : 520; }   // concrete
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(filter); filter.connect(g);
    g.connect(this.master);
    const eg = ctx.createGain(); eg.gain.value = echoAmt; g.connect(eg); eg.connect(this.echo);
    src.start(now); src.stop(now + 0.15);
  }

  _splash(sprint) {
    const ctx = this.ctx, now = ctx.currentTime;
    const src = this._noiseSource(); src.loop = false;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1200; f.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(sprint ? 0.45 : 0.3, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    src.connect(f); f.connect(g); g.connect(this.master); g.connect(this.echo);
    src.start(now); src.stop(now + 0.22);
  }

  setBreathing(on) { if (this.ready) this._ramp(this.breathEnable.gain, on ? 0.22 : 0, 0.25); }

  /* ---------- monster + chase ---------- */
  updateMonster(intensity, pan) {
    if (!this.ready) return;
    this._ramp(this.monsterGain.gain, Math.max(0, Math.min(1, intensity)) * 0.4, 0.2);
    if (this.monsterPan) this.monsterPan.pan.value = Math.max(-1, Math.min(1, pan));
  }

  /**
   * Drive the chase drone + heartbeat from the current threat level.
   * @param {number} intensity 0..1 (1 = a monster is chasing you up close)
   * @param {number} dt
   */
  updateChase(intensity, dt) {
    if (!this.ready) return;
    this._chaseLevel = intensity;
    this._ramp(this.chaseGain.gain, intensity > 0.15 ? intensity * 0.14 : 0, 0.4);

    // Heartbeat: only when threat is real; faster + louder as it rises.
    if (intensity > 0.3) {
      this._heartTimer -= dt;
      if (this._heartTimer <= 0) {
        this._heartbeat(intensity);
        this._heartTimer = 1.1 - intensity * 0.6;   // 0.5s .. 1.1s between beats
      }
    } else {
      this._heartTimer = 0;
    }
  }

  _heartbeat(intensity) {
    const vol = 0.15 + intensity * 0.25;
    this._thump(60, vol, 0);
    this._thump(52, vol * 0.8, 0.16);   // the "dub"
  }

  _thump(freq, vol, delay) {
    const ctx = this.ctx, now = ctx.currentTime + delay;
    const o = ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(freq, now); o.frequency.exponentialRampToValueAtTime(30, now + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    o.connect(g); g.connect(this.master); o.start(now); o.stop(now + 0.22);
  }

  /* ---------- one-shots ---------- */
  lightBuzz() {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "square";
    o.frequency.setValueAtTime(90 + Math.random() * 60, now);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.06, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    o.connect(g); g.connect(this.master); o.start(now); o.stop(now + 0.07);
  }
  powerSwitch() { this._beep(300, 620, 0.18, "square", 0.16); }
  pickup() { this._beep(680, 1040, 0.14, "sine", 0.16); }
  uiClick() { this._beep(420, 300, 0.07, "triangle", 0.12); }
  flashlightClick(on) { this._beep(on ? 900 : 500, on ? 1200 : 300, 0.05, "square", 0.12); }

  doorOpen() {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const n = this._noiseSource(); n.loop = false;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.setValueAtTime(300, now);
    f.frequency.exponentialRampToValueAtTime(120, now + 0.6); f.Q.value = 4;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.18, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    n.connect(f); f.connect(g); g.connect(this.master); g.connect(this.echo); n.start(now); n.stop(now + 0.72);
  }

  /* ---------- V3 horror / director sounds ---------- */

  /** A gain node routed through an optional stereo panner (+ echo bus). */
  _spatial(pan, echoAmt) {
    const g = this.ctx.createGain();
    let node = this.master;
    if (this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan || 0));
      p.connect(this.master);
      node = p;
    }
    g.connect(node);
    if (echoAmt) { const e = this.ctx.createGain(); e.gain.value = echoAmt; g.connect(e); e.connect(this.echo); }
    return g;
  }

  /** Breathy, unintelligible whisper from a direction. */
  whisper(pan) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const n = this._noiseSource(); n.loop = false;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 1500; f.Q.value = 3;
    const g = this._spatial(pan, 0.4);
    g.gain.setValueAtTime(0, now);
    // Several amplitude bumps = syllables.
    for (let t = 0; t < 1.6; t += 0.18) {
      g.gain.linearRampToValueAtTime(0.05 + Math.random() * 0.05, now + t + 0.05);
      g.gain.linearRampToValueAtTime(0.005, now + t + 0.16);
    }
    n.connect(f); f.connect(g); n.start(now); n.stop(now + 1.7);
  }

  /** A distant wail. */
  distantScream(pan) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sawtooth";
    o.frequency.setValueAtTime(300, now);
    o.frequency.linearRampToValueAtTime(680, now + 0.5);
    o.frequency.linearRampToValueAtTime(180, now + 1.6);
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 1200;
    const g = this._spatial(pan, 0.8);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.12, now + 0.4);
    g.gain.linearRampToValueAtTime(0.001, now + 1.7);
    o.connect(f); f.connect(g); o.start(now); o.stop(now + 1.8);
  }

  /** An old phone ringing in an empty office (a couple of rings). */
  phoneRing(pan) {
    if (!this.ready) return;
    const ctx = this.ctx;
    for (let r = 0; r < 2; r++) {
      const t0 = ctx.currentTime + r * 1.1;
      for (const f0 of [1400, 1100]) {
        const o = ctx.createOscillator(); o.type = "square"; o.frequency.value = f0;
        const g = this._spatial(pan, 0.5);
        g.gain.setValueAtTime(0.0, t0); g.gain.linearRampToValueAtTime(0.06, t0 + 0.02);
        g.gain.setValueAtTime(0.06, t0 + 0.4); g.gain.linearRampToValueAtTime(0.0, t0 + 0.42);
        o.connect(g); o.start(t0); o.stop(t0 + 0.45);
      }
    }
  }

  /** Heavy banging behind a wall. */
  banging(pan) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const hits = 2 + (Math.random() * 2 | 0);
    for (let i = 0; i < hits; i++) {
      const t0 = ctx.currentTime + i * 0.42;
      const o = ctx.createOscillator(); o.type = "sine";
      o.frequency.setValueAtTime(90, t0); o.frequency.exponentialRampToValueAtTime(40, t0 + 0.2);
      const n = this._noiseSource(); n.loop = false;
      const nf = ctx.createBiquadFilter(); nf.type = "lowpass"; nf.frequency.value = 400;
      const g = this._spatial(pan, 0.7);
      g.gain.setValueAtTime(0.35, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.25);
      o.connect(g); n.connect(nf); nf.connect(g);
      o.start(t0); o.stop(t0 + 0.26); n.start(t0); n.stop(t0 + 0.12);
    }
  }

  /** Glass/bulb shattering (light explosion). */
  glassBreak(pan) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const n = this._noiseSource(); n.loop = false;
    const f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 3000;
    const g = this._spatial(pan, 0.5);
    g.gain.setValueAtTime(0.4, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    n.connect(f); f.connect(g); n.start(now); n.stop(now + 0.32);
  }

  /** The monster's own heavy footstep (you HEAR it before you see it). */
  monsterFootstep(pan, vol) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const n = this._noiseSource(); n.loop = false;
    const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 220;
    const o = ctx.createOscillator(); o.type = "sine"; o.frequency.value = 55;
    const g = this._spatial(pan, 0.6);
    const v = vol == null ? 0.3 : vol;
    g.gain.setValueAtTime(v, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    n.connect(f); f.connect(g); o.connect(g);
    n.start(now); n.stop(now + 0.18); o.start(now); o.stop(now + 0.2);
  }

  /** The monster's raspy breathing when it's close. */
  monsterBreath(pan, vol) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const n = this._noiseSource(); n.loop = false;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = 380; f.Q.value = 1.2;
    const g = this._spatial(pan, 0.2);
    const v = vol == null ? 0.18 : vol;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(v, now + 0.25);
    g.gain.linearRampToValueAtTime(0.001, now + 0.9);
    n.connect(f); f.connect(g); n.start(now); n.stop(now + 0.95);
  }

  /** Sudden silence: cut ambient layers for a beat, then bring them back. */
  duckAmbient(seconds) {
    if (!this.ready || !this.ambientOn) return;
    const s = seconds || 2.5;
    for (const gn of [this.humGain, this.buzzGain, this.ventGain]) {
      this._ramp(gn.gain, 0, 0.15);
    }
    setTimeout(() => {
      if (!this.ambientOn) return;
      this._ramp(this.humGain.gain, 0.06, 1.2);
      this._ramp(this.buzzGain.gain, 0.02, 1.2);
      this._ramp(this.ventGain.gain, 0.03, 1.2);
    }, s * 1000);
  }

  gameOver() {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = "sawtooth";
    o.frequency.setValueAtTime(220, now); o.frequency.exponentialRampToValueAtTime(45, now + 0.9);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.5, now); g.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
    o.connect(g); g.connect(this.master); o.start(now); o.stop(now + 1.15);
    const n = this._noiseSource(); n.loop = false;
    const ng = ctx.createGain(); ng.gain.setValueAtTime(0.5, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    n.connect(ng); ng.connect(this.master); n.start(now); n.stop(now + 0.42);
  }

  _beep(f0, f1, dur, type, vol) {
    if (!this.ready) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, now); o.frequency.exponentialRampToValueAtTime(f1, now + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, now); g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    o.connect(g); g.connect(this.master); o.start(now); o.stop(now + dur + 0.02);
  }

  _ramp(param, value, time) {
    const now = this.ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + time);
  }
};
