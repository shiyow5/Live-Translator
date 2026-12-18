import { describe, it, expect } from 'vitest';
import { splitByKeywords, renderHighlighted } from '../src/highlight';

describe('splitByKeywords', () => {
  it('英語は単語の境界で大小文字を区別せずに分ける', () => {
    expect(splitByKeywords('Entropy and entropic entropy', ['entropy'])).toEqual([
      { text: 'Entropy', hit: true },
      { text: ' and entropic ', hit: false },
      { text: 'entropy', hit: true },
    ]);
  });
  it('日本語は語の境界なしで分ける', () => {
    expect(splitByKeywords('エントロピーは増える', ['エントロピー'])).toEqual([
      { text: 'エントロピー', hit: true },
      { text: 'は増える', hit: false },
    ]);
  });
  it('正規表現の記号を含む語でも壊れない', () => {
    expect(splitByKeywords('use C++ now', ['C++'])[1]).toEqual({ text: 'C++', hit: true });
  });
  it('語が無ければ全体を 1 つ返す', () => {
    expect(splitByKeywords('hello', [])).toEqual([{ text: 'hello', hit: false }]);
  });
  it('長い語を優先する', () => {
    expect(splitByKeywords('neural network', ['neural', 'neural network'])).toEqual([{ text: 'neural network', hit: true }]);
  });
});

describe('renderHighlighted', () => {
  it('HTML を解釈せず文字として描き、キーワードを mark にする', () => {
    const el = document.createElement('p');
    renderHighlighted(el, '<img src=x onerror=alert(1)> entropy', ['entropy'], new Map([['entropy', 'エントロピー']]));
    expect(el.querySelector('img')).toBeNull();
    const mark = el.querySelector('mark')!;
    expect(mark.textContent).toBe('entropy');
    expect(mark.title).toBe('エントロピー');
    expect(el.textContent).toBe('<img src=x onerror=alert(1)> entropy');
  });
});
