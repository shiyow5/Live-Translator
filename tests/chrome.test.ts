import { describe, it, expect, afterEach } from 'vitest';
import { chromeTranslatorAvailable, createChromeEngine } from '../src/translate/chrome';

afterEach(() => { delete (globalThis as any).Translator; });

describe('chrome translator', () => {
  it('Translator が無ければ使えない', async () => {
    expect(await chromeTranslatorAvailable()).toBe(false);
  });
  it('unavailable なら使えない、それ以外は使える', async () => {
    (globalThis as any).Translator = { availability: async () => 'unavailable' };
    expect(await chromeTranslatorAvailable()).toBe(false);
    (globalThis as any).Translator = { availability: async () => 'downloadable' };
    expect(await chromeTranslatorAvailable()).toBe(true);
  });
  it('en→ja で作って訳す', async () => {
    let opts: any;
    (globalThis as any).Translator = { create: async (o: any) => { opts = o; return { translate: async (t: string) => '訳:' + t }; } };
    const e = await createChromeEngine();
    expect(opts).toMatchObject({ sourceLanguage: 'en', targetLanguage: 'ja' });
    expect((await e.translate('hi', { history: [], terms: [] })).ja).toBe('訳:hi');
    expect(e.name).toContain('Chrome');
  });
});
