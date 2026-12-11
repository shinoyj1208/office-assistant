// Audio helpers. Audio is held in memory only and discarded after transcription (Section 10).

export const SAMPLE_RATE = 16000;

export function rms(samples: Float32Array, start = 0, end = samples.length): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

/** Trim leading/trailing silence using short-window energy. */
export function trimSilence(samples: Float32Array, threshold = 0.008, windowMs = 30, padMs = 200): Float32Array {
  const win = Math.round((SAMPLE_RATE * windowMs) / 1000);
  const pad = Math.round((SAMPLE_RATE * padMs) / 1000);
  let first = -1;
  let last = -1;
  for (let i = 0; i + win <= samples.length; i += win) {
    if (rms(samples, i, i + win) > threshold) {
      if (first < 0) first = i;
      last = i + win;
    }
  }
  if (first < 0) return new Float32Array(0);
  return samples.slice(Math.max(0, first - pad), Math.min(samples.length, last + pad));
}

export function durationSeconds(samples: Float32Array) {
  return samples.length / SAMPLE_RATE;
}
