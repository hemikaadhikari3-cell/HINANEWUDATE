export interface AudioAnalysis {
  name: string;
  buffer: AudioBuffer;
  peaks: Float32Array;
  onsets: number[];
}

/** Peak envelope for drawing plus energy-flux transient detection (≈23ms windows, adaptive threshold). */
export async function analyzeAudio(file: File, ctx: AudioContext): Promise<AudioAnalysis> {
  const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  const data = buffer.getChannelData(0);
  const buckets = 1200;
  const per = Math.max(1, Math.floor(data.length / buckets));
  const peaks = new Float32Array(buckets);
  for (let b = 0; b < buckets; b++) {
    let m = 0;
    for (let i = b * per, end = Math.min(data.length, i + per); i < end; i++) m = Math.max(m, Math.abs(data[i]));
    peaks[b] = m;
  }

  const win = 1024;
  const energies: number[] = [];
  for (let i = 0; i + win <= data.length; i += win) {
    let e = 0;
    for (let j = i; j < i + win; j++) e += data[j] * data[j];
    energies.push(Math.sqrt(e / win));
  }
  const flux = energies.map((e, i) => Math.max(0, e - (energies[i - 1] ?? e)));
  const span = Math.round((0.5 * buffer.sampleRate) / win);
  const onsets: number[] = [];
  let lastT = -1;
  for (let i = 1; i < flux.length - 1; i++) {
    let sum = 0, n = 0;
    for (let k = Math.max(0, i - span); k < Math.min(flux.length, i + span); k++) {
      sum += flux[k];
      n++;
    }
    const thresh = (sum / n) * 1.8 + 0.01;
    const t = (i * win) / buffer.sampleRate;
    if (flux[i] > thresh && flux[i] >= flux[i - 1] && flux[i] >= flux[i + 1] && t - lastT > 0.12) {
      onsets.push(t);
      lastT = t;
    }
  }
  return { name: file.name, buffer, peaks, onsets };
}

/** Tempo from onset-interval voting (70-180 BPM), then a beat grid phase-locked to the onsets. */
export function beatGrid(a: AudioAnalysis): { bpm: number; beats: number[]; energy: number[]; duration: number } {
  const duration = a.buffer.duration;
  const votes = new Map<number, number>();
  for (let i = 0; i < a.onsets.length; i++) {
    for (let j = i + 1; j < Math.min(a.onsets.length, i + 8); j++) {
      let bpm = 60 / (a.onsets[j] - a.onsets[i]);
      while (bpm < 70) bpm *= 2;
      while (bpm > 180) bpm /= 2;
      const key = Math.round(bpm);
      for (const k of [key - 1, key, key + 1]) votes.set(k, (votes.get(k) ?? 0) + (k === key ? 1 : 0.5));
    }
  }
  const bpm = [...votes.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 120;
  const period = 60 / bpm;
  let bestPhase = 0;
  let bestScore = -1;
  for (let p = 0; p < period; p += period / 32) {
    let score = 0;
    for (const o of a.onsets) {
      const d = Math.abs(((o - p + period / 2) % period) - period / 2);
      score += Math.max(0, 1 - d / (period * 0.12));
    }
    if (score > bestScore) {
      bestScore = score;
      bestPhase = p;
    }
  }
  const beats: number[] = [];
  for (let t = bestPhase; t <= duration; t += period) beats.push(Math.round(t * 1000) / 1000);
  const n = 400;
  const per = a.peaks.length / n;
  const raw = Array.from({ length: n }, (_, i) => {
    let m = 0;
    for (let k = Math.floor(i * per); k < Math.floor((i + 1) * per); k++) m = Math.max(m, a.peaks[k]);
    return m;
  });
  const max = Math.max(1e-6, ...raw);
  return { bpm, beats, energy: raw.map((v) => Math.round((v / max) * 1000) / 1000), duration };
}
