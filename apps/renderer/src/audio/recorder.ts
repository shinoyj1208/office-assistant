// Microphone capture at 16 kHz mono. Audio stays in memory and is handed to the main process for
// local transcription, then dropped.
//
// Three things keep words from being cut off:
//  - Pre-roll: while the microphone is "ready" (open for a short while after each use), the last
//    0.6 s is kept in a ring buffer and put in front of the recording, so a word spoken at the
//    same moment as the key press is kept.
//  - Tail: recording continues for a moment after the key is released, because people let go
//    while finishing the last word, and the audio pipeline still holds a few milliseconds.
//  - A quick press-and-release while the microphone is still opening waits for it instead of
//    returning nothing.

export interface RecorderOptions {
  deviceId?: string;
  noiseFilter?: boolean;
  onLevel?: (level: number) => void;
}

const RATE = 16000;
const PREROLL_S = 0.6;
const BLOCK = 1024; // 64 ms at 16 kHz

export class Recorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private opening: Promise<void> | null = null;
  private openKey = '';
  private chunks: Float32Array[] = [];
  private ring: Float32Array[] = [];
  private ringLen = 0;
  private capturing = false;
  private raf = 0;
  private onLevel: ((level: number) => void) | undefined;
  private closeTimer = 0;
  /** How long to keep the microphone open after a recording; 0 closes it right away. */
  keepReadyMs = 0;
  active = false;

  /** True while the microphone stream is open (recording or ready). */
  get isOpen() {
    return !!this.stream;
  }

  private key(o: RecorderOptions) {
    return `${o.deviceId ?? 'default'}|${o.noiseFilter ? 1 : 0}`;
  }

  /** Open the microphone without recording (used to get ready ahead of time). */
  async open(o: RecorderOptions = {}) {
    window.clearTimeout(this.closeTimer);
    const k = this.key(o);
    if (this.stream && this.openKey === k) return;
    if (this.opening && this.openKey === k) return this.opening;
    this.release();
    this.openKey = k;
    this.opening = (async () => {
      const constraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: true, // so Parley's own voice isn't transcribed when you talk over it
        noiseSuppression: !!o.noiseFilter,
        autoGainControl: true,
      };
      if (o.deviceId && o.deviceId !== 'default') constraints.deviceId = { exact: o.deviceId };
      const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      if (this.openKey !== k) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.stream = stream;
      const ctx = new AudioContext({ sampleRate: RATE });
      this.ctx = ctx;
      const src = ctx.createMediaStreamSource(stream);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.node = ctx.createScriptProcessor(BLOCK, 1, 1);
      this.node.onaudioprocess = (e) => this.onBlock(new Float32Array(e.inputBuffer.getChannelData(0)));
      const mute = ctx.createGain();
      mute.gain.value = 0;
      src.connect(this.analyser);
      src.connect(this.node);
      this.node.connect(mute).connect(ctx.destination);
      this.tickLevel();
    })();
    try {
      await this.opening;
    } catch (e) {
      this.release();
      throw e;
    } finally {
      this.opening = null;
    }
  }

  private onBlock(block: Float32Array) {
    if (this.capturing) {
      this.chunks.push(block);
      return;
    }
    this.ring.push(block);
    this.ringLen += block.length;
    while (this.ringLen - this.ring[0].length >= PREROLL_S * RATE) this.ringLen -= this.ring.shift()!.length;
  }

  private tickLevel() {
    const buf = new Float32Array(512);
    const tick = () => {
      if (!this.analyser) return;
      if (this.capturing && this.onLevel) {
        this.analyser.getFloatTimeDomainData(buf);
        let s = 0;
        for (const v of buf) s += v * v;
        this.onLevel(Math.min(1, Math.sqrt(s / buf.length) * 6));
      }
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }

  async start(opts: RecorderOptions = {}) {
    if (this.active) return;
    this.active = true;
    window.clearTimeout(this.closeTimer);
    this.onLevel = opts.onLevel;
    // If the microphone is already open, begin with the pre-roll so the first word is kept.
    const warm = !!this.stream && this.openKey === this.key(opts);
    this.chunks = warm ? [...this.ring] : [];
    this.ring = [];
    this.ringLen = 0;
    this.capturing = true;
    try {
      await this.open(opts);
      if (!this.active) this.idle();
    } catch (e) {
      this.active = false;
      this.capturing = false;
      throw e;
    }
  }

  /** Stop and return all audio captured since start, plus a short tail. */
  async stop(tailMs = 300): Promise<Float32Array> {
    if (this.opening) await this.opening.catch(() => {});
    if (this.stream && tailMs > 0) await new Promise((r) => setTimeout(r, tailMs));
    this.active = false;
    this.capturing = false;
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Float32Array(total);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    this.chunks = [];
    this.idle();
    return out;
  }

  cancel() {
    this.active = false;
    this.capturing = false;
    this.chunks = [];
    this.idle();
  }

  /** After a recording: keep the microphone ready for a while, or close it. */
  private idle() {
    this.onLevel = undefined;
    window.clearTimeout(this.closeTimer);
    if (this.keepReadyMs > 0 && this.stream) {
      this.closeTimer = window.setTimeout(() => this.release(), this.keepReadyMs);
    } else {
      this.release();
    }
  }

  /** Close the microphone now. */
  release() {
    window.clearTimeout(this.closeTimer);
    cancelAnimationFrame(this.raf);
    this.node?.disconnect();
    this.node = null;
    this.analyser = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.ring = [];
    this.ringLen = 0;
    this.openKey = '';
  }
}
