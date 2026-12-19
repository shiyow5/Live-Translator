import { describe, it, expect } from 'vitest';
import { countWords, extractKeywords, topTerms } from '../src/keywords';

describe('countWords', () => {
  it('stop word を除いて小文字で数え、元の Map を変えない', () => {
    const before = new Map([['entropy', 1]]);
    const after = countWords('The Entropy of the system and entropy', before);
    expect(after.get('entropy')).toBe(3);
    expect(after.has('the')).toBe(false);
    expect(before.get('entropy')).toBe(1);
  });
});

describe('topTerms', () => {
  it('講義中に 3 回以上出た語と用語を多い順に n 個返す', () => {
    const c = new Map([['heat', 2], ['neural network', 3], ['entropy', 5]]);
    expect(topTerms(c, 10)).toEqual(['entropy', 'neural network']);
    expect(topTerms(c, 1)).toEqual(['entropy']);
  });
});

describe('複数語の用語', () => {
  it('隣り合う内容語の 2〜3 語のつながりも数える', () => {
    const c = countWords('we train a neural network', new Map());
    expect(c.get('neural network')).toBe(1);
    expect(c.get('train neural')).toBeUndefined();
  });
  it('stop word や句読点をまたいだつながりは数えない', () => {
    const c = countWords('neural and network. deep, learning', new Map());
    expect(c.has('neural network')).toBe(false);
    expect(c.has('deep learning')).toBe(false);
  });
  it('2 回目以降の複数語の用語を選び、それを構成する単語は別に選ばない', () => {
    let c = countWords('a neural network is a model', new Map());
    c = countWords('the neural network learns', c);
    const r = extractKeywords('the neural network learns', c);
    expect(r).toContain('neural network');
    expect(r).not.toContain('neural');
    expect(r).not.toContain('network');
  });
  it('長い用語が繰り返されていれば、含まれる短い用語より優先する', () => {
    let c = new Map<string, number>();
    for (let i = 0; i < 2; i++) c = countWords('a convolutional neural network', c);
    expect(extractKeywords('a convolutional neural network', c)).toEqual(['convolutional neural network']);
  });
  it('1 回しか出ていない用語は選ばない', () => {
    const c = countWords('the gradient descent', new Map());
    expect(extractKeywords('the gradient descent', c)).not.toContain('gradient descent');
  });
});

describe('extractKeywords', () => {
  it('講義中に何度も出た語を選ぶ', () => {
    const counts = new Map([['entropy', 3]]);
    expect(extractKeywords('so entropy always increases', counts)).toContain('entropy');
  });
  it('略語を選ぶ', () => {
    expect(extractKeywords('we use the CPU here', new Map())).toContain('CPU');
  });
  it('長い専門的な語を選ぶ', () => {
    expect(extractKeywords('this is called thermodynamics', new Map())).toContain('thermodynamics');
  });
  it('ありふれた短い語は選ばない', () => {
    expect(extractKeywords('okay so we will talk about this today', new Map())).toEqual([]);
  });
  it('最大 3 語で重複しない', () => {
    const counts = new Map([['alpha', 5], ['gamma', 5], ['delta', 5], ['omega', 5]]);
    const r = extractKeywords('alpha gamma delta omega Alpha', counts);
    expect(r.length).toBe(3);
    expect(new Set(r.map((w) => w.toLowerCase())).size).toBe(3);
  });
});
