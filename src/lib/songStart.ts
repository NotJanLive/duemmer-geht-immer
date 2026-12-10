'use client';

// Finds a good start for a song snippet in its preview: loud from the first
// moment (0.2 s must already sound like something) and moving (several note
// or beat onsets in the first 1 s and 3 s, so it is not one held tone).
// Loudness is measured against the song's own typical level.

import { loadSong } from './songAudio';
import { SONG_PREVIEW_SECONDS } from '@/types/pool';

const HOP = 0.01; // 10 ms frames
const N = 1024;
const LAST_START = SONG_PREVIEW_SECONDS - 5;

type Analysis = { rms: Float32Array; onsets: number[]; loud: number };
const cache = new Map<string, Promise<Analysis>>();

export type StartCheck = { quiet: boolean; held: boolean };

function analyse(buffer: AudioBuffer): Analysis {
  const sr = buffer.sampleRate;
  const a = buffer.getChannelData(0);
  const b = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : a;
  const hop = Math.round(sr * HOP);
  const frames = Math.max(0, Math.floor((a.length - N) / hop));
  const rms = new Float32Array(frames);
  const flux = new Float32Array(frames);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  let prev = new Float32Array(N / 2);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < N; i++) {
      const v = (a[f * hop + i] + b[f * hop + i]) / 2;
      e += v * v;
      re[i] = v * win[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(e / N);
    fft(re, im);
    const mag = new Float32Array(N / 2);
    let fl = 0;
    for (let k = 1; k < N / 2; k++) {
      mag[k] = Math.log1p(100 * Math.hypot(re[k], im[k]));
      const d = mag[k] - prev[k];
      if (d > 0) fl += d;
    }
    flux[f] = fl;
    prev = mag;
  }
  const sorted = (x: Float32Array) => Float32Array.from(x).sort();
  const loud = sorted(rms)[Math.floor(frames * 0.75)] || 1e-9;
  const fluxMed = sorted(flux)[Math.floor(frames * 0.5)] || 1e-9;
  // Onset = local spectral-flux peak well above the median, 80 ms apart.
  const onsets: number[] = [];
  for (let f = 2; f < frames - 2; f++) {
    const v = flux[f];
    if (v > 2.2 * fluxMed && v >= flux[f - 1] && v >= flux[f + 1] && v >= flux[f - 2] && v >= flux[f + 2] && (!onsets.length || f - onsets[onsets.length - 1] >= 8)) onsets.push(f);
  }
  return { rms, onsets, loud };
}

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(ang * k);
        const s = Math.sin(ang * k);
        const p = i + k + len / 2;
        const xr = re[p] * c - im[p] * s;
        const xi = re[p] * s + im[p] * c;
        re[p] = re[i + k] - xr;
        im[p] = im[i + k] - xi;
        re[i + k] += xr;
        im[i + k] += xi;
      }
    }
  }
}

function measure(an: Analysis, o: number) {
  const at = (t: number) => Math.floor(t / HOP);
  const level = (t0: number, t1: number) => {
    let s = 0;
    let n = 0;
    for (let f = at(t0); f < at(t1) && f < an.rms.length; f++) {
      s += an.rms[f];
      n++;
    }
    return n ? s / n / an.loud : 0;
  };
  const count = (t0: number, t1: number) => an.onsets.filter((f) => f >= at(t0) && f < at(t1)).length;
  return { l02: level(o, o + 0.2), l1: level(o, o + 1), on1: count(o, o + 1), on3: count(o, o + 3) };
}

const good = (m: ReturnType<typeof measure>) => m.l02 >= 0.7 && m.l1 >= 0.7 && m.on1 >= 3 && m.on3 >= 7;

function analysis(url: string): Promise<Analysis> {
  if (!cache.has(url)) {
    cache.set(
      url,
      loadSong(url).then(analyse, (err) => {
        cache.delete(url);
        throw err;
      }),
    );
  }
  return cache.get(url)!;
}

// Problems of a start: quiet first 0.2 s (under half the song's usual level),
// or at most 2 onsets in the first second (a held tone or a slow fade-in).
export async function checkStart(url: string, offset: number): Promise<StartCheck> {
  const m = measure(await analysis(url), offset);
  return { quiet: m.l02 < 0.5, held: m.on1 <= 2 };
}

// First good start after `after` (exclusive), wrapping round to the
// beginning, so pressing again walks through the candidates. Falls back to
// the best-scoring onset when none meets the bar. Rounded to 0.1 s (the pool
// stores tenths); starts a hair before the onset so the attack is not cut.
export async function findStart(url: string, after = -1): Promise<number> {
  const an = await analysis(url);
  const starts = an.onsets.map((f) => Math.max(0, Math.floor((f * HOP - 0.02) * 10) / 10)).filter((o, i, all) => o <= LAST_START && all.indexOf(o) === i);
  const zero = good(measure(an, 0)) ? [0] : [];
  const candidates = [...zero, ...starts.filter((o) => good(measure(an, o)))];
  const next = candidates.find((o) => o > after + 0.05) ?? candidates[0];
  if (next !== undefined) return next;
  let best = 0;
  let score = -Infinity;
  for (const o of starts) {
    const m = measure(an, o);
    const s = Math.min(m.l02, 1) + Math.min(m.l1, 1) + Math.min(m.on1, 4) / 4 + Math.min(m.on3, 8) / 8;
    if (s > score) {
      score = s;
      best = o;
    }
  }
  return best;
}
