import type { Session } from './history';

type Handlers = {
  open(s: Session): void;
  rename(s: Session): void;
  download(s: Session): void;
  remove(s: Session): void;
};

const fmt = (t: number) => new Date(t).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function el(tag: string, className: string, text = ''): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

function button(text: string, onClick: () => void, className = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = className;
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
      const current = s.id === currentId;
      if (current) li.dataset.current = 'true';
      const actions = el('div', 'history-actions');
      // 表示中の講義は開き直す意味がないので「開く」を出さない
      if (!current) actions.append(button('開く', () => h.open(s)));
      actions.append(
        button('名前を変更', () => h.rename(s)),
        button('テキストで保存', () => h.download(s)),
        button('削除', () => h.remove(s), 'danger'),
      );
      li.append(
        el('div', 'history-title', s.title),
        el('div', 'history-meta', `${s.en.length}文 ・ ${fmt(s.updatedAt)} 更新`),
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
