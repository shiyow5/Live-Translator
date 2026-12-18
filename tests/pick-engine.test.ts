import { describe, it, expect, vi } from 'vitest';
import { pickEngine } from '../src/translate/pick';
import { DEFAULT_SETTINGS } from '../src/settings';

const deps = (chrome: boolean) => ({
  chromeAvailable: vi.fn().mockResolvedValue(chrome),
  createChrome: vi.fn().mockResolvedValue({ name: 'Chrome内蔵翻訳', kind: 'chrome', translate: vi.fn() }),
});

describe('pickEngine', () => {
  it('Gemini モードでキーがあれば Gemini', async () => {
    const e = await pickEngine({ ...DEFAULT_SETTINGS, mode: 'gemini', apiKey: 'k' }, deps(true));
    expect(e.kind).toBe('gemini');
  });
  it('Gemini モードでもキーが無ければ無料の方へ', async () => {
    const e = await pickEngine({ ...DEFAULT_SETTINGS, mode: 'gemini', apiKey: '' }, deps(true));
    expect(e.kind).toBe('chrome');
  });
  it('無料モードで Chrome 内蔵が使えなければ MyMemory', async () => {
    const e = await pickEngine(DEFAULT_SETTINGS, deps(false));
    expect(e.kind).toBe('mymemory');
  });
  it('Chrome 内蔵の準備が時間内に終わらなければ MyMemory', async () => {
    const d = deps(true);
    d.createChrome.mockReturnValue(new Promise(() => {}));
    expect((await pickEngine(DEFAULT_SETTINGS, { ...d, timeoutMs: 10 })).kind).toBe('mymemory');
  });
  it('Chrome 内蔵の作成に失敗したら MyMemory', async () => {
    const d = deps(true);
    d.createChrome.mockRejectedValue(new Error('no gesture'));
    expect((await pickEngine(DEFAULT_SETTINGS, d)).kind).toBe('mymemory');
  });
});
