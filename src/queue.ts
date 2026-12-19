import { QuotaError, type Keyword, type TranslateResult, type TranslatorEngine } from './translate/types';

export type Item = { id: number; text: string };
export type QueueResult = { ids: number[]; source: string; result: TranslateResult; engine: string };

type Options = {
  getEngine: () => TranslatorEngine | null;
  onResult: (r: QueueResult) => void;
  onPartial?: (p: { ids: number[]; ja: string }) => void;
  /** これまでに選んだ重要語(訳語をそろえるためにエンジンへ渡す) */
  getTerms?: () => Keyword[];
  onError: (e: unknown) => void;
  /** API の回数制限に収めるための送信間隔 */
  minIntervalMs?: number;
  retryDelayMs?: number;
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 1 件ずつ順に訳す。送信中に届いた文は次の 1 回にまとめる(回数を減らし、訳の順序を保つ) */
export function createTranslateQueue(o: Options) {
  let pending: Item[] = [];
  let history: string[] = [];
  let busy = false;
  let lastAt = 0;

  async function run() {
    if (busy) return;
    busy = true;
    try {
      while (pending.length > 0) {
        const gap = (o.minIntervalMs ?? 0) - (Date.now() - lastAt);
        if (gap > 0) await wait(gap);
        const engine = o.getEngine();
        if (!engine) return;
        const batch = pending;
        pending = [];
        const source = batch.map((i) => i.text).join(' ');
        const ids = batch.map((i) => i.id);
        lastAt = Date.now();
        try {
          const result = await engine.translate(
            source,
            { history: history.slice(-3), terms: o.getTerms?.() ?? [] },
            (ja) => o.onPartial?.({ ids, ja }),
          );
          history = [...history, source].slice(-10);
          o.onResult({ ids, source, result, engine: engine.name });
        } catch (e) {
          o.onError(e);
          if (e instanceof QuotaError && e.retryable) {
            pending = [...batch, ...pending];
            await wait(o.retryDelayMs ?? 15000);
          }
        }
      }
    } finally {
      busy = false;
    }
  }

  return {
    push(item: Item) {
      pending = [...pending, item];
      void run();
    },
  };
}
