import { describe, it, expect, vi } from 'vitest';
import { createMyMemoryEngine, chunkText } from '../src/translate/mymemory';
import { QuotaError } from '../src/translate/types';

const ctx = { history: [], terms: [] };
const ok = (t: string) => new Response(JSON.stringify({ responseStatus: 200, responseData: { translatedText: t } }), { status: 200 });

describe('chunkText', () => {
  it('上限を超えないよう空白で区切る', () => {
    const parts = chunkText('aaa bbb ccc ddd', 8);
    expect(parts).toEqual(['aaa bbb', 'ccc ddd']);
    expect(chunkText('short', 8)).toEqual(['short']);
  });
});

describe('createMyMemoryEngine', () => {
  it('en|ja で呼び、メールがあれば de に付ける', async () => {
    const f = vi.fn().mockResolvedValue(ok('こんにちは'));
    const r = await createMyMemoryEngine('me@example.com', f).translate('hello', ctx);
    expect(r.ja).toBe('こんにちは');
    const url = new URL(String(f.mock.calls[0][0]));
    expect(url.searchParams.get('langpair')).toBe('en|ja');
    expect(url.searchParams.get('de')).toBe('me@example.com');
    expect(f.mock.calls[0][1]).toMatchObject({ referrerPolicy: 'no-referrer' });
  });
  it('長文は分割して順に訳し、つなぐ', async () => {
    const f = vi.fn().mockResolvedValueOnce(ok('前半')).mockResolvedValueOnce(ok('後半'));
    const r = await createMyMemoryEngine('', f).translate(('word '.repeat(120)).trim(), ctx);
    expect(f).toHaveBeenCalledTimes(2);
    expect(r.ja).toBe('前半後半');
  });
  it('上限到達は QuotaError', async () => {
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ responseStatus: 429, quotaFinished: true, responseData: { translatedText: 'MYMEMORY WARNING' } }), { status: 200 }));
    await expect(createMyMemoryEngine('', f).translate('x', ctx)).rejects.toBeInstanceOf(QuotaError);
  });
  it('HTTP エラーは例外', async () => {
    const f = vi.fn().mockResolvedValue(new Response('', { status: 500 }));
    await expect(createMyMemoryEngine('', f).translate('x', ctx)).rejects.toThrow(/500/);
  });
});
