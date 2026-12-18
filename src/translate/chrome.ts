import type { TranslatorEngine } from './types';

// Chrome 138+ デスクトップの Translator API(端末内で翻訳)。型定義が lib.dom に無いので最小限を書く
type TranslatorApi = {
  availability(o: typeof OPTS): Promise<string>;
  create(o: typeof OPTS): Promise<{ translate(text: string): Promise<string> }>;
};
const OPTS = { sourceLanguage: 'en', targetLanguage: 'ja' } as const;
const api = () => (globalThis as { Translator?: TranslatorApi }).Translator;

export async function chromeTranslatorAvailable(): Promise<boolean> {
  const t = api();
  if (!t) return false;
  try {
    return (await t.availability(OPTS)) !== 'unavailable';
  } catch {
    return false;
  }
}

/** 翻訳モデルのダウンロードが要る場合があるので、ボタン押下などの操作の中で呼ぶ */
export async function createChromeEngine(): Promise<TranslatorEngine> {
  const t = api();
  if (!t) throw new Error('Chrome内蔵翻訳はこのブラウザでは使えません');
  const translator = await t.create(OPTS);
  return {
    name: 'Chrome内蔵翻訳(端末内・無料)',
    kind: 'chrome',
    translate: async (text) => ({ ja: await translator.translate(text) }),
  };
}
