import { describe, it, expect, beforeEach } from 'vitest';
import {
  newSession, upsertEn, upsertJa, renameSession, nextIdOf, sessionToText,
  saveSession, loadSessions, deleteSession, defaultTitle,
} from '../src/history';

beforeEach(() => localStorage.clear());
const T = new Date(2026, 11, 19, 10, 5).getTime();

describe('セッションの作成と更新', () => {
  it('日時入りの題名と空の中身で作る', () => {
    const s = newSession(T);
    expect(s.title).toBe('2026/12/19 10:05 の講義');
    expect(defaultTitle(T)).toBe(s.title);
    expect(s).toMatchObject({ createdAt: T, updatedAt: T, en: [], ja: [], glossary: [] });
    expect(s.id).toMatch(/^[a-z0-9-]+$/);
    expect(newSession(T).id).not.toBe(s.id);
  });
  it('英文は id で、訳は先頭の id で追加・置換し、元のセッションは変えない', () => {
    const s0 = newSession(T);
    const s1 = upsertEn(s0, { id: 1, text: 'a', terms: [] }, T + 1);
    const s2 = upsertEn(s1, { id: 1, text: 'a2', terms: ['x'] }, T + 2);
    expect(s0.en).toEqual([]);
    expect(s2.en).toEqual([{ id: 1, text: 'a2', terms: ['x'] }]);
    expect(s2.updatedAt).toBe(T + 2);
    const s3 = upsertJa(upsertJa(s2, { ids: [1], text: 'あ', terms: [] }), { ids: [1, 2], text: 'あい', terms: [] });
    expect(s3.ja).toEqual([{ ids: [1, 2], text: 'あい', terms: [] }]);
  });
  it('次の文番号は最大の id + 1', () => {
    expect(nextIdOf(newSession(T))).toBe(1);
    expect(nextIdOf(upsertEn(newSession(T), { id: 4, text: 'a', terms: [] }))).toBe(5);
  });
  it('名前の変更は前後の空白を除き、空なら元の題名のまま', () => {
    const s = newSession(T);
    expect(renameSession(s, '  熱力学 第3回 ').title).toBe('熱力学 第3回');
    expect(renameSession(s, '   ').title).toBe(s.title);
    expect(renameSession(s, 'x'.repeat(300)).title.length).toBe(100);
  });
});

describe('テキストへの書き出し', () => {
  it('英文と訳を番号順に対にし、未翻訳と重要語も書く', () => {
    let s = newSession(T);
    s = upsertEn(s, { id: 1, text: 'entropy increases', terms: [] });
    s = upsertEn(s, { id: 2, text: 'it is a law', terms: [] });
    s = upsertEn(s, { id: 3, text: 'not yet', terms: [] });
    s = upsertJa(s, { ids: [1, 2], text: 'エントロピーは増える。それは法則だ。', terms: [] });
    s = { ...s, glossary: [{ en: 'entropy', ja: 'エントロピー' }] };
    const t = sessionToText(s);
    expect(t).toContain('2026/12/19 10:05 の講義');
    expect(t.indexOf('EN 1: entropy increases')).toBeLessThan(t.indexOf('JA 1–2: エントロピーは増える'));
    expect(t.indexOf('EN 2: it is a law')).toBeLessThan(t.indexOf('JA 1–2'));
    expect(t).toContain('EN 3: not yet');
    expect(t).toContain('JA 3: (未翻訳)');
    expect(t).toContain('entropy = エントロピー');
  });
});

describe('保存と読み込み', () => {
  it('中身のあるセッションだけ保存し、新しい順に読む', () => {
    saveSession(newSession(T));
    expect(loadSessions()).toEqual([]);
    const a = upsertEn(newSession(T), { id: 1, text: 'a', terms: [] }, T + 10);
    const b = upsertEn(newSession(T), { id: 1, text: 'b', terms: [] }, T + 20);
    saveSession(a);
    saveSession(b);
    expect(loadSessions().map((s) => s.id)).toEqual([b.id, a.id]);
  });
  it('削除できる', () => {
    const a = upsertEn(newSession(T), { id: 1, text: 'a', terms: [] });
    saveSession(a);
    deleteSession(a.id);
    expect(loadSessions()).toEqual([]);
  });
  it('壊れた記録や形の違う記録は読み飛ばし、他の設定キーには触れない', () => {
    localStorage.setItem('rt.session.bad1', '{oops');
    localStorage.setItem('rt.session.bad2', JSON.stringify({ id: 'bad2', title: 1 }));
    localStorage.setItem('rt.session.bad3', JSON.stringify({ ...newSession(T), id: '../x', en: [{ id: 1, text: 'a', terms: [] }] }));
    localStorage.setItem('rt.session.bad4', JSON.stringify({ ...newSession(T), en: [{ id: 'x', text: 1 }] }));
    localStorage.setItem('rt.settings', '{}');
    expect(loadSessions()).toEqual([]);
  });
});
