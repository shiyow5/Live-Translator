import { describe, it, expect } from 'vitest';
import { createStabilizer } from '../src/stabilizer';

function setup() {
  const commits: string[] = [];
  const interims: string[] = [];
  const s = createStabilizer({ onCommit: (t) => commits.push(t), onInterim: (t) => interims.push(t), minWords: 8, keepWords: 3 });
  return { s, commits, interims };
}
const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => 'w' + (i + from)).join(' ');

describe('createStabilizer', () => {
  it('短い途中経過はそのまま表示し、確定しない', () => {
    const { s, commits, interims } = setup();
    s.interim('the entropy of');
    expect(commits).toEqual([]);
    expect(interims.at(-1)).toBe('the entropy of');
  });
  it('途中経過が長くなったら、末尾の語を残して最後の文の終わりまでを確定する', () => {
    const { s, commits, interims } = setup();
    s.interim('one two three four five six. seven eight nine ten eleven');
    expect(commits).toEqual(['one two three four five six.']);
    expect(interims.at(-1)).toBe('seven eight nine ten eleven');
  });
  it('句読点が無ければ、末尾の語の手前までを確定する', () => {
    const { s, commits, interims } = setup();
    s.interim(words(12));
    expect(commits).toEqual([words(9)]);
    expect(interims.at(-1)).toBe('w9 w10 w11');
  });
  it('確定した部分は二度出さず、途中経過が伸びたら続きだけを扱う', () => {
    const { s, commits } = setup();
    s.interim(words(12));
    s.interim(words(14));
    expect(commits).toEqual([words(9)]);
    s.interim(words(21));
    expect(commits).toEqual([words(9), words(9, 9)]);
  });
  it('確定文が届いたら、すでに確定した部分を除いた残りだけを確定する', () => {
    const { s, commits, interims } = setup();
    s.interim(words(12));
    s.final(words(13));
    expect(commits).toEqual([words(9), 'w9 w10 w11 w12']);
    expect(interims.at(-1)).toBe('');
  });
  it('言い直しで語数が変わっても、確定済みの末尾の語で突き合わせる', () => {
    const { s, commits } = setup();
    s.interim('um so w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10');
    // 確定文では um so が消えている
    s.final('So w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11.');
    expect(commits.join(' ')).toBe('um so w0 w1 w2 w3 w4 w5 w6 w7 w8 w9 w10 w11.');
  });
  it('確定が来ないまま別の発話が始まったら、前の途中経過の残りを救い出す', () => {
    const { s, commits, interims } = setup();
    s.interim('alpha beta gamma delta epsilon');
    s.interim('next talk');
    expect(commits).toEqual(['alpha beta gamma delta epsilon']);
    expect(interims.at(-1)).toBe('next talk');
  });
  it('途中経過の頭が少し書き換わっただけなら、別の発話とみなさない', () => {
    const { s, commits } = setup();
    s.interim('a lecture about heat');
    s.interim('the lecture about heat and');
    expect(commits).toEqual([]);
  });
  it('頭の言い直しで確定済みの末尾の語まで変わっても、境目の語を重ねない', () => {
    const { s, commits } = setup();
    s.interim('today we talk about the entropy of a closed system and');
    expect(commits).toEqual(['today we talk about the entropy of a']);
    // 確定文では頭に語が増え、確定済みの末尾にあった the が消えている
    s.final('OK so today we talk about entropy of a closed system and more.');
    expect(commits).toEqual(['today we talk about the entropy of a', 'closed system and more.']);
  });
  it('頭の言い直しで語が減っても、境目の語を欠かさない', () => {
    const { s, commits } = setup();
    s.interim('we we talk about the entropy of a closed system and');
    s.final('We talk about entropy of a closed system and its heat.');
    expect(commits).toEqual(['we we talk about the entropy of a', 'closed system and its heat.']);
  });
  it('途中経過で確定済みの語が別の語に聞き直されても、続きから扱う', () => {
    const { s, commits } = setup();
    s.interim('the heat engine takes energy from a hot source and then');
    s.interim('heat engine takes energy from the hot source and then turns some of it into useful work and rejects heat');
    expect(commits.join(' ')).toBe('the heat engine takes energy from a hot source and then turns some of it into useful work');
  });
  it('salvage で残りを確定し、何も無ければ何もしない', () => {
    const { s, commits } = setup();
    s.salvage();
    expect(commits).toEqual([]);
    s.interim('left behind words');
    s.salvage();
    expect(commits).toEqual(['left behind words']);
    s.final('left behind words');
    expect(commits).toEqual(['left behind words']);
  });
});
