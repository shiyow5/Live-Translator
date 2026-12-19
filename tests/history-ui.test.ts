import { describe, it, expect, vi } from 'vitest';
import { renderHistoryList, safeFilename } from '../src/history-ui';
import { newSession, upsertEn } from '../src/history';

describe('renderHistoryList', () => {
  it('題名を文字として出し、表示中の印を付け、各ボタンで処理を呼ぶ', () => {
    const a = upsertEn({ ...newSession(1), title: '<img src=x onerror=alert(1)>' }, { id: 1, text: 'a', terms: [] });
    const b = upsertEn(newSession(2), { id: 1, text: 'b', terms: [] });
    const h = { open: vi.fn(), rename: vi.fn(), download: vi.fn(), remove: vi.fn() };
    const list = document.createElement('ul');
    renderHistoryList(list, [a, b], b.id, h);
    const items = list.querySelectorAll('li');
    expect(items.length).toBe(2);
    expect(list.querySelector('img')).toBeNull();
    expect(items[0].querySelector('.history-title')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(items[1].dataset.current).toBe('true');
    expect([...items[1].querySelectorAll('button')].map((x) => x.textContent)).not.toContain('開く');
    expect(items[0].querySelector('.danger')!.textContent).toBe('削除');
    expect(items[0].querySelector('.history-meta')!.textContent).toContain('1文');
    const buttons = [...items[0].querySelectorAll('button')];
    expect(buttons.map((x) => x.textContent)).toEqual(['開く', '名前を変更', 'テキストで保存', '削除']);
    buttons.forEach((x) => x.click());
    for (const fn of Object.values(h)) expect(fn).toHaveBeenCalledWith(a);
  });
});

describe('safeFilename', () => {
  it('ファイル名に使えない文字を _ にし、.txt を付ける', () => {
    expect(safeFilename('2026/12/19 10:05 の講義')).toBe('2026_12_19 10_05 の講義.txt');
    expect(safeFilename('a<b>c?d*e|f"g\\h')).toBe('a_b_c_d_e_f_g_h.txt');
  });
});
