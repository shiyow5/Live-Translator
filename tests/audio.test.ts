import { describe, it, expect } from 'vitest';
import { downsample, toBase64Pcm } from '../src/audio';

describe('downsample', () => {
  it('48kHz を 16kHz にするときは 3 個ずつ平均する', () => {
    const out = downsample(new Float32Array([0, 0.3, 0.6, 1, 1, 1]), 48000, 16000);
    expect(Array.from(out).map((v) => Number(v.toFixed(2)))).toEqual([0.3, 1]);
  });
  it('同じ周波数ならそのまま返す', () => {
    const input = new Float32Array([0.1, 0.2]);
    expect(downsample(input, 16000, 16000)).toBe(input);
  });
});

describe('toBase64Pcm', () => {
  it('16bit のリトルエンディアンにし、範囲外は丸める', () => {
    const b64 = toBase64Pcm(new Float32Array([0, 1, -1, 2]));
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const view = new DataView(bytes.buffer);
    expect([0, 2, 4, 6].map((i) => view.getInt16(i, true))).toEqual([0, 32767, -32768, 32767]);
  });
});
