// 聞き取り側は話の間が来るまで文を確定しない。講義のように話し続けると途中経過だけが伸び、
// 確定されないまま打ち切られると丸ごと失われる。そこで途中経過の安定した部分をこちらで確定させる
type Options = {
  onCommit(text: string): void;
  /** まだ確定していない部分(画面に薄く出す) */
  onInterim(text: string): void;
  /** 確定していない語がこれを超えたら確定する */
  minWords?: number;
  /** 末尾のこの語数は書き換わりやすいので確定しない */
  keepWords?: number;
};

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');
const isSentenceEnd = (w: string) => /[.?!]["')\]]?$/.test(w);
const ALIGN_WORDS = 4;

export function createStabilizer(o: Options) {
  const min = o.minWords ?? 20;
  const keep = o.keepWords ?? 6;
  /** 今の発話のうち確定済みの語(途中経過の先頭から) */
  let committed: string[] = [];
  let lastInterim: string[] = [];
  /** 確定が来ないまま打ち切られた発話を救い出した直後か */
  let salvaged = false;

  /** 確定済みの末尾の数語を探し、その直後の位置を返す。見つからなければ -1 */
  function align(all: string[]): number {
    if (committed.length === 0) return 0;
    const k = Math.min(ALIGN_WORDS, committed.length);
    const tail = committed.slice(-k).map(norm);
    for (let i = Math.min(all.length - k, committed.length + 5); i >= Math.max(0, committed.length - 10); i--) {
      if (tail.every((w, j) => norm(all[i + j]) === w)) return i + k;
    }
    return -1;
  }

  function startOf(all: string[]): number {
    const i = align(all);
    if (i >= 0) return i;
    if (salvaged) {
      // 救い出した発話とつながらないので、新しい発話として扱う
      committed = [];
      salvaged = false;
      return 0;
    }
    // shortcut: 突き合わせに失敗したら語数で近似する。言い直しが大きいと境目の語が重なるか欠ける
    return Math.min(committed.length, all.length);
  }

  const commit = (ws: string[]) => ws.length > 0 && o.onCommit(ws.join(' '));

  /** 頭の 2 語がどちらも違い、長さも半分未満なら、前の発話が確定されずに打ち切られたとみなす */
  const isNewUtterance = (all: string[]) =>
    lastInterim.length >= 4 &&
    all.length < lastInterim.length / 2 &&
    norm(all[0] ?? '') !== norm(lastInterim[0]) &&
    norm(all[1] ?? '') !== norm(lastInterim[1]);

  function salvage() {
    if (lastInterim.length === 0) return;
    commit(lastInterim.slice(startOf(lastInterim)));
    committed = lastInterim;
    lastInterim = [];
    salvaged = true;
  }

  return {
    interim(text: string) {
      const all = words(text);
      if (isNewUtterance(all)) salvage();
      lastInterim = all;
      const start = startOf(all);
      let pos = start;
      for (let stableEnd = all.length - pos - keep; stableEnd >= min; stableEnd = all.length - pos - keep) {
        const rest = all.slice(pos);
        let cut = 0;
        for (let i = stableEnd; i > 0; i--) {
          if (isSentenceEnd(rest[i - 1])) {
            cut = i;
            break;
          }
        }
        // 文の終わりが前のほうにしか無いときは、細切れを避けて書き換わりにくい所まで確定する
        if (cut < min / 2) cut = stableEnd;
        commit(rest.slice(0, cut));
        pos += cut;
      }
      if (pos > start) committed = all.slice(0, pos);
      o.onInterim(all.slice(pos).join(' '));
    },
    final(text: string) {
      const all = words(text);
      commit(all.slice(startOf(all)));
      committed = [];
      lastInterim = [];
      salvaged = false;
      o.onInterim('');
    },
    /** 停止などで聞き取りが終わるとき、確定していない残りを確定する */
    salvage,
  };
}
