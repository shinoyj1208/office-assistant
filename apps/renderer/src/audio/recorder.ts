// Microphone capture at 16 kHz mono while a key is held. Audio stays in memory and is handed
// to the main process for local transcription, then dropped.

export interface RecorderOptions {
  deviceId?: string;
  onLevel?: (level: number) => void;
}

export class Recorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private raf = 0;
  private analyser: AnalyserNode | null = null;
  active = false;

  async start(opts: RecorderOptions = {}) {
    if (this.active) return;
    this.active = true;
    this.chunks = [];
    try {
      const constraints: MediaTrackConstraints = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      if (opts.deviceId && opts.deviceId !== 'default') constraints.deviceId = { exact: opts.deviceId };
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      if (!this.active) {
        this.release();
        return;
      }
      this.ctx = new AudioContext({ sampleRate: 16000 });
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.node = this.ctx.createScriptProcessor(2048, 1, 1);
      this.node.onaudioprocess = (e) => {
        if (this.active) this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      src.connect(this.analyser);
      src.connect(this.node);
      this.node.connect(mute).connect(this.ctx.destination);
      const buf = new Float32Array(this.analyser.fftSize);
      const tick = () => {
        if (!this.analyser) return;
        this.analyser.getFloatTimeDomainData(buf);
        let s = 0;
        for (const v of buf) s += v * v;
        opts.onLevel?.(Math.min(1, Math.sqrt(s / buf.length) * 6));
        this.raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      this.active = false;
      this.release();
      throw e;
    }
  }

  /** Stop and return all audio captured since start. */
  stop(): Float32Array {
    this.active = false;
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Float32Array(total);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    this.chunks = [];
    this.release();
    return out;
  }

  cancel() {
    this.active = false;
    this.chunks = [];
    this.release();
  }

  private release() {
    cancelAnimationFrame(this.raf);
    this.node?.disconnect();
    this.node = null;
    this.analyser = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
