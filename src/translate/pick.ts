import type { Settings } from '../settings';
import { chromeTranslatorAvailable, createChromeEngine } from './chrome';
import { createGeminiEngine } from './gemini';
import { createMyMemoryEngine } from './mymemory';
import type { TranslatorEngine } from './types';

type Deps = { chromeAvailable: () => Promise<boolean>; createChrome: () => Promise<TranslatorEngine>; timeoutMs?: number };
const defaultDeps: Deps = { chromeAvailable: chromeTranslatorAvailable, createChrome: createChromeEngine };

// 初回は翻訳モデルのダウンロードがあり、終わらないと開始できないので上限を設ける(ダウンロード自体は裏で続き、次回の開始で使える)
const CHROME_TIMEOUT_MS = 60_000;
const timeout = (ms: number) => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));

/** Gemini(キーあり)→ Chrome内蔵 → MyMemory の順に選ぶ。どれを選んだかは name で画面に出す */
export async function pickEngine(s: Settings, deps: Deps = defaultDeps): Promise<TranslatorEngine> {
  if (s.mode === 'gemini' && s.apiKey) return createGeminiEngine(s.apiKey, s.model);
  if (await deps.chromeAvailable()) {
    try {
      return await Promise.race([deps.createChrome(), timeout(deps.timeoutMs ?? CHROME_TIMEOUT_MS)]);
    } catch {
      // モデルの取得に失敗したときは MyMemory に切り替える(バッジ表示で利用者に分かる)
    }
  }
  return createMyMemoryEngine(s.email);
}
