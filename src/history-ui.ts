import type { Session } from './history';

type Handlers = {
  open(s: Session): void;
  rename(s: Session): void;
  download(s: Session): void;
  remove(s: Session): void;
};

const fmt = (t: number) =>
  new Date(t).toLocaleString('ja-JP', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

function el(tag: string, className: string, text = ''): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

/** 履歴の一覧を描く。題名は利用者が付けたものなので文字としてだけ扱う */
export function renderHistoryList(list: HTMLElement, sessions: Session[], currentId: string, h: Handlers): void {
  list.replaceChildren(
    ...sessions.map((s) => {
      const li = document.createElement('li');
      if (s.id === currentId) li.dataset.current = 'true';
      const actions = el('div', 'history-actions');
      actions.append(
        button('開く', () => h.open(s)),
        button('名前を変更', () => h.rename(s)),
        button('テキストで保存', () => h.download(s)),
        button('削除', () => h.remove(s)),
      );
      li.append(
        el('div', 'history-title', s.title),
        el('div', 'history-meta', `${s.en.length}文 ・ 最終更新 ${fmt(s.updatedAt)}`),
        actions,
      );
      return li;
    }),
  );
}

export const safeFilename = (title: string) => `${title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 80)}.txt`;

export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
