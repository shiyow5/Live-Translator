export type EngineKind = 'gemini' | 'chrome' | 'mymemory';
export type Keyword = { en: string; ja: string };
export type TranslateResult = { ja: string; keywords?: Keyword[] };

export interface TranslatorEngine {
  /** 画面の「翻訳:」バッジにそのまま出す名前 */
  name: string;
  kind: EngineKind;
  translate(text: string, context: string[]): Promise<TranslateResult>;
}

/** 回数・文字数の上限。retryable が true なら少し待てば再送できる */
export class QuotaError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message);
    this.name = 'QuotaError';
  }
}
