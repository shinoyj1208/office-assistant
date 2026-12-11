// Audio helpers. Audio is held in memory only and discarded after transcription (Section 10).

export const SAMPLE_RATE = 16000;

export function rms(samples: Float32Array, start = 0, end = samples.length): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

/**
 * Trim leading/trailing silence using short-window energy. The threshold adapts to the room:
 * it sits a little above the quietest part of the recording, so quiet speakers aren't trimmed
 * in a silent room and background hum isn't kept in a noisy one.
 */
export function trimSilence(samples: Float32Array, threshold?: number, windowMs = 30, padMs = 300): Float32Array {
  const win = Math.round((SAMPLE_RATE * windowMs) / 1000);
  const pad = Math.round((SAMPLE_RATE * padMs) / 1000);
  const energies: number[] = [];
  for (let i = 0; i + win <= samples.length; i += win) energies.push(rms(samples, i, i + win));
  if (!energies.length) return new Float32Array(0);
  let th = threshold;
  if (th === undefined) {
    const sorted = [...energies].sort((x, y) => x - y);
    const floor = sorted[Math.floor(sorted.length * 0.1)];
    th = Math.min(0.02, Math.max(0.004, floor * 2.5));
  }
  let first = -1;
  let last = -1;
  energies.forEach((e, k) => {
    if (e > th!) {
      if (first < 0) first = k * win;
      last = (k + 1) * win;
    }
  });
  if (first < 0) return new Float32Array(0);
  return samples.slice(Math.max(0, first - pad), Math.min(samples.length, last + pad));
}

export function durationSeconds(samples: Float32Array) {
  return samples.length / SAMPLE_RATE;
}
