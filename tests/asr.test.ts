import { describe, it, expect } from 'vitest';
import { pickAsr } from '../src/asr';
import { DEFAULT_SETTINGS } from '../src/settings';

describe('pickAsr', () => {
  const gemini = { ...DEFAULT_SETTINGS, mode: 'gemini' as const, apiKey: 'k' };
  it('Live を選び Gemini のキーがあれば live', () => {
    expect(pickAsr({ ...gemini, asr: 'live' }, true)).toBe('live');
  });
  it('キーが無いか無料モードなら Live を選んでいてもブラウザ', () => {
    expect(pickAsr({ ...gemini, asr: 'live', apiKey: '' }, true)).toBe('browser');
    expect(pickAsr({ ...gemini, asr: 'live', mode: 'free' }, true)).toBe('browser');
  });
  it('ブラウザに音声認識が無ければ、キーがあるときは自動で live、無ければ使えない', () => {
    expect(pickAsr({ ...gemini, asr: 'browser' }, false)).toBe('live');
    expect(pickAsr(DEFAULT_SETTINGS, false)).toBeNull();
  });
});
