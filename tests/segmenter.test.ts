import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSegmenter } from '../src/segmenter';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(opts = {}) {
  const segments: string[] = [];
  const pending: string[] = [];
  const s = createSegmenter({ onSegment: (t) => segments.push(t), onPending: (t) => pending.push(t), minChars: 30, maxChars: 80, idleMs: 1000, longIdleMs: 4000, minIdleChars: 15, ...opts });
  return { s, segments, pending };
}

describe('createSegmenter', () => {
  it('断片をつないでためておき、ためている文を onPending で知らせる', () => {
    const { s, segments, pending } = setup();
    s.push('the entropy of');
    s.push('an isolated system');
    expect(segments).toEqual([]);
    expect(pending.at(-1)).toBe('the entropy of an isolated system');
  });
  it('文の終わりが来て十分な長さになったら、その文の終わりで区切る', () => {
    const { s, segments, pending } = setup();
    s.push('the entropy of an isolated system');
    s.push('always increases. And then');
    expect(segments).toEqual(['the entropy of an isolated system always increases.']);
    expect(pending.at(-1)).toBe('And then');
  });
  it('文の終わりでも短すぎるうちは区切らない', () => {
    const { s, segments } = setup();
    s.push('Okay. So');
    expect(segments).toEqual([]);
  });
  it('句読点が無いまま長くなったら、最後の空白で区切る', () => {
    const { s, segments, pending } = setup();
    s.push('a b c d e f g h i j k l m n o p q r s t u v w x y z aa bb cc dd ee ff gg hh ii jj kk ll');
    expect(segments.length).toBe(1);
    expect(segments[0].length).toBeLessThanOrEqual(80);
    expect(segments[0].endsWith(' ')).toBe(false);
    expect((segments[0] + ' ' + pending.at(-1)).replace(/\s+/g, ' ')).toContain('ll');
  });
  it('長くなったときは、文の終わりがあればそこで区切る', () => {
    const { s, segments } = setup();
    s.push('this is the first sentence about entropy. and this part keeps going on and on without any stop at all');
    expect(segments[0]).toBe('this is the first sentence about entropy.');
  });
  it('しばらく新しい断片が来なければ、たまった分を区切る', () => {
    const { s, segments, pending } = setup();
    s.push('some longer words here');
    vi.advanceTimersByTime(999);
    expect(segments).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(segments).toEqual(['some longer words here']);
    expect(pending.at(-1)).toBe('');
  });
  it('短すぎる断片は、長めに待ってから区切る(1 語だけの段落を作らない)', () => {
    const { s, segments } = setup();
    s.push('entropy');
    vi.advanceTimersByTime(1000);
    expect(segments).toEqual([]);
    s.push('is a measure of disorder');
    vi.advanceTimersByTime(1000);
    expect(segments).toEqual(['entropy is a measure of disorder']);
    s.push('so');
    vi.advanceTimersByTime(3999);
    expect(segments.length).toBe(1);
    vi.advanceTimersByTime(1);
    expect(segments.at(-1)).toBe('so');
  });
  it('flush でたまった分をすぐに区切り、空なら何もしない', () => {
    const { s, segments } = setup();
    s.flush();
    expect(segments).toEqual([]);
    s.push('left over');
    s.flush();
    expect(segments).toEqual(['left over']);
    vi.advanceTimersByTime(5000);
    expect(segments).toEqual(['left over']);
  });
  it('断片の前後の空白をそろえ、句読点の前に空白を入れない', () => {
    const { s, pending } = setup();
    s.push('  hello ');
    s.push(', world');
    s.push(' again');
    expect(pending.at(-1)).toBe('hello, world again');
  });
});
