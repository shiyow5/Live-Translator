import { describe, it, expect, vi } from 'vitest';
import { createRecognizer } from '../src/speech';

class FakeRec {
  static last: FakeRec;
  lang = ''; continuous = false; interimResults = false;
  onresult: any; onend: any; onerror: any;
  start = vi.fn(); stop = vi.fn();
  constructor() { FakeRec.last = this; }
}
const result = (text: string, isFinal: boolean) => Object.assign([{ transcript: text }], { isFinal });

describe('createRecognizer', () => {
  it('英語・連続・途中結果ありで開始し、確定と途中を振り分ける', () => {
    const onFinal = vi.fn(), onInterim = vi.fn();
    const r = createRecognizer({ onFinal, onInterim, onError: vi.fn() }, FakeRec as any);
    r.start();
    const f = FakeRec.last;
    expect(f).toMatchObject({ lang: 'en-US', continuous: true, interimResults: true });
    f.onresult({ resultIndex: 0, results: [result(' hello world ', true), result('next', false)] });
    expect(onFinal).toHaveBeenCalledWith('hello world');
    expect(onInterim).toHaveBeenLastCalledWith('next');
  });
  it('動作中に止まったら自動で再開し、stop 後は再開しない', () => {
    const r = createRecognizer({ onFinal: vi.fn(), onInterim: vi.fn(), onError: vi.fn() }, FakeRec as any);
    r.start();
    const f = FakeRec.last;
    f.onend();
    expect(f.start).toHaveBeenCalledTimes(2);
    r.stop();
    f.onend();
    expect(f.start).toHaveBeenCalledTimes(2);
  });
  it('マイク拒否はエラーにして止める。無音などは無視する', () => {
    const onError = vi.fn();
    const r = createRecognizer({ onFinal: vi.fn(), onInterim: vi.fn(), onError }, FakeRec as any);
    r.start();
    const f = FakeRec.last;
    f.onerror({ error: 'no-speech' });
    expect(onError).not.toHaveBeenCalled();
    f.onerror({ error: 'not-allowed' });
    expect(onError).toHaveBeenCalledWith(expect.stringMatching(/マイク/));
    f.onend();
    expect(f.start).toHaveBeenCalledTimes(1);
  });
  it('音声認識が無いブラウザでは例外', () => {
    expect(() => createRecognizer({ onFinal: vi.fn(), onInterim: vi.fn(), onError: vi.fn() }, undefined)).toThrow(/対応していません/);
  });
});
