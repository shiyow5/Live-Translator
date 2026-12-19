// Live API は話の間ごとに確定文を返すので、翻訳しやすいまとまりにしてから段落にする
const SENTENCE_END = /[.?!]["')\]]?(?=\s|$)/g;

type Options = {
  onSegment(text: string): void;
  /** まだ区切っていない文(画面に薄く出す) */
  onPending(text: string): void;
  /** この長さ未満では、文の終わりが来ても区切らない */
  minChars?: number;
  /** 句読点が来なくても、この長さを超えたら区切る */
  maxChars?: number;
  /** この時間新しい断片が来なければ、たまった分を区切る */
  idleMs?: number;
  /** たまった分がこれより短いときは、1 語だけの段落を作らないよう longIdleMs まで待つ */
  minIdleChars?: number;
  longIdleMs?: number;
};

function join(a: string, b: string): string {
  const t = b.trim();
  if (!t) return a;
  if (!a) return t;
  return /^[,.;:!?)]/.test(t) ? a + t : `${a} ${t}`;
}

/** ここまでを段落にする位置。区切らないなら -1 */
function cutPoint(buf: string, min: number, max: number): number {
  let lastEnd = -1;
  for (const m of buf.matchAll(SENTENCE_END)) {
    const end = m.index + m[0].length;
    if (end > max) break;
    if (end >= min) lastEnd = end;
  }
  if (lastEnd > 0) return lastEnd;
  if (buf.length <= max) return -1;
  const space = buf.lastIndexOf(' ', max);
  return space > 0 ? space : max;
}

export function createSegmenter(o: Options) {
  const min = o.minChars ?? 60;
  const max = o.maxChars ?? 300;
  const idle = o.idleMs ?? 2500;
  const minIdle = o.minIdleChars ?? 20;
  const longIdle = o.longIdleMs ?? 8000;
  let buf = '';
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!buf) return;
    const seg = buf;
    buf = '';
    o.onSegment(seg);
    o.onPending('');
  }

  function onIdle() {
    if (buf.length >= minIdle) flush();
    else timer = setTimeout(flush, longIdle - idle);
  }

  return {
    push(fragment: string) {
      buf = join(buf, fragment);
      for (let cut = cutPoint(buf, min, max); cut >= 0; cut = cutPoint(buf, min, max)) {
        const seg = buf.slice(0, cut).trim();
        buf = buf.slice(cut).trim();
        if (seg) o.onSegment(seg);
      }
      o.onPending(buf);
      clearTimeout(timer);
      timer = buf ? setTimeout(onIdle, idle) : undefined;
    },
    flush,
  };
}
