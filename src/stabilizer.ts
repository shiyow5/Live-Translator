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

export const words = (t: string) => t.trim().split(/\s+/).filter(Boolean);
const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9']/g, '');
const isSentenceEnd = (w: string) => /[.?!]["')\]]?$/.test(w);
/** 突き合わせに使う確定済みの末尾の語数 */
const ALIGN_WORDS = 10;

/**
 * prev の末尾の語が all のどこまでに当たるかを、語の挿入・削除・置き換えを許して探し、その直後の位置を返す。
 * 聞き取り側が前の部分を言い直しても、境目の語を重ねたり欠かしたりしないため。見つからなければ -1
 */
export function alignEnd(prev: string[], all: string[]): number {
  if (prev.length === 0) return 0;
  const tail = prev.slice(-ALIGN_WORDS).map(norm);
  const a = all.map(norm);
  const m = tail.length;
  // 末尾の語を all の任意の位置から当てはめる編集距離(先頭のずれは無料)
  let dist = Array.from({ length: a.length + 1 }, () => 0);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= a.length; j++) {
      cur[j] = Math.min(dist[j - 1] + (tail[i - 1] === a[j - 1] ? 0 : 1), dist[j] + 1, cur[j - 1] + 1);
    }
    dist = cur;
  }
  let best = -1;
  for (let j = 1; j <= a.length; j++) {
    const better = best < 0 || dist[j] < dist[best] ||
      (dist[j] === dist[best] && Math.abs(j - prev.length) < Math.abs(best - prev.length));
    if (better) best = j;
  }
  return best >= 0 && dist[best] <= Math.floor(m / 3) ? best : -1;
}

export function createStabilizer(o: Options) {
  const min = o.minWords ?? 20;
  const keep = o.keepWords ?? 6;
  /** 今の発話のうち確定済みの語(途中経過の先頭から) */
  let committed: string[] = [];
  let lastInterim: string[] = [];
  /** 確定が来ないまま打ち切られた発話を救い出した直後か */
  let salvaged = false;

  const align = (all: string[]) => alignEnd(committed, all);

  function startOf(all: string[]): number {
    const i = align(all);
    if (i >= 0) return i;
    if (salvaged) {
      // 救い出した発話とつながらないので、新しい発話として扱う
      committed = [];
      salvaged = false;
      return 0;
    }
    // shortcut: 末尾の語の3分の1を超えて書き換わったら語数で近似する。境目の語が重なるか欠けることがある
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
