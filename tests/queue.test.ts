import { describe, it, expect, vi } from 'vitest';
import { createTranslateQueue } from '../src/queue';
import { QuotaError } from '../src/translate/types';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('createTranslateQueue', () => {
  it('送信中に来た文はまとめて次の 1 回で送る', async () => {
    let release!: () => void;
    const calls: string[] = [];
    const engine = {
      name: 't', kind: 'chrome' as const,
      translate: vi.fn(async (text: string) => {
        calls.push(text);
        if (calls.length === 1) await new Promise<void>((r) => (release = r));
        return { ja: 'J:' + text };
      }),
    };
    const results: any[] = [];
    const q = createTranslateQueue({ getEngine: () => engine, onResult: (r) => results.push(r), onError: vi.fn(), minIntervalMs: 0 });
    q.push({ id: 1, text: 'a' });
    await tick();
    q.push({ id: 2, text: 'b' });
    q.push({ id: 3, text: 'c' });
    release();
    await vi.waitFor(() => expect(results.length).toBe(2));
    expect(calls).toEqual(['a', 'b c']);
    expect(results[1].ids).toEqual([2, 3]);
  });
  it('上限エラーは onError に渡し、その文は捨てずに再送する', async () => {
    let n = 0;
    const engine = { name: 't', kind: 'gemini' as const, translate: vi.fn(async (t: string) => { if (n++ === 0) throw new QuotaError('limit'); return { ja: t }; }) };
    const onError = vi.fn();
    const results: any[] = [];
    const q = createTranslateQueue({ getEngine: () => engine, onResult: (r) => results.push(r), onError, minIntervalMs: 0, retryDelayMs: 1 });
    q.push({ id: 1, text: 'x' });
    await vi.waitFor(() => expect(results.length).toBe(1));
    expect(onError.mock.calls[0][0]).toBeInstanceOf(QuotaError);
    expect(results[0].ids).toEqual([1]);
  });
  it('その他のエラーは onError に渡して次へ進む', async () => {
    const engine = { name: 't', kind: 'chrome' as const, translate: vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ ja: 'ok' }) };
    const onError = vi.fn();
    const results: any[] = [];
    const q = createTranslateQueue({ getEngine: () => engine, onResult: (r) => results.push(r), onError, minIntervalMs: 0 });
    q.push({ id: 1, text: 'x' });
    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
    q.push({ id: 2, text: 'y' });
    await vi.waitFor(() => expect(results.length).toBe(1));
    expect(results[0].ids).toEqual([2]);
  });
  it('途中の訳を ids 付きで onPartial に渡し、用語集を getTerms から渡す', async () => {
    const terms = [{ en: 'entropy', ja: 'エントロピー' }];
    const engine = { name: 't', kind: 'gemini' as const, translate: vi.fn(async (t: string, _c: unknown, onPartial?: (ja: string) => void) => { onPartial?.('途中'); return { ja: t }; }) };
    const partials: any[] = [];
    const results: any[] = [];
    const q = createTranslateQueue({ getEngine: () => engine, onResult: (r) => results.push(r), onPartial: (p) => partials.push(p), getTerms: () => terms, onError: vi.fn(), minIntervalMs: 0 });
    q.push({ id: 7, text: 'x' });
    await vi.waitFor(() => expect(results.length).toBe(1));
    expect(partials).toEqual([{ ids: [7], ja: '途中' }]);
    expect(engine.translate.mock.calls[0][1]).toEqual({ history: [], terms });
  });
  it('直近の文を文脈として渡す', async () => {
    const engine = { name: 't', kind: 'gemini' as const, translate: vi.fn(async (t: string, _ctx: unknown) => ({ ja: t })) };
    const results: any[] = [];
    const q = createTranslateQueue({ getEngine: () => engine, onResult: (r) => results.push(r), onError: vi.fn(), minIntervalMs: 0 });
    q.push({ id: 1, text: 'first' });
    await vi.waitFor(() => expect(results.length).toBe(1));
    q.push({ id: 2, text: 'second' });
    await vi.waitFor(() => expect(results.length).toBe(2));
    expect(engine.translate.mock.calls[1][1]).toEqual({ history: ['first'], terms: [] });
  });
});
