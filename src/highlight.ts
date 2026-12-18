export type Segment = { text: string; hit: boolean };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isAscii = (s: string) => /^[\x20-\x7E]+$/.test(s);

export function splitByKeywords(text: string, terms: string[]): Segment[] {
  const uniq = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (uniq.length === 0) return [{ text, hit: false }];
  // 英語は単語の境界で区切る。日本語には境界が無いのでそのまま探す
  const re = new RegExp(
    uniq.map((t) => (isAscii(t) ? `(?<![A-Za-z0-9])${escapeRe(t)}(?![A-Za-z0-9])` : escapeRe(t))).join('|'),
    'gi',
  );
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), hit: false });
    out.push({ text: m[0], hit: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), hit: false });
  return out;
}

/** innerHTML を使わずに描く。gloss は「小文字の語 → 対訳」 */
export function renderHighlighted(el: HTMLElement, text: string, terms: string[], gloss: ReadonlyMap<string, string>): void {
  el.replaceChildren(
    ...splitByKeywords(text, terms).map((s) => {
      if (!s.hit) return document.createTextNode(s.text);
      const mark = document.createElement('mark');
      mark.textContent = s.text;
      const g = gloss.get(s.text.toLowerCase());
      if (g) {
        mark.title = g;
        mark.dataset.gloss = g;
      }
      return mark;
    }),
  );
}
