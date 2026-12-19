// 無料モード用の規則によるキーワード抽出。単語と、隣り合う内容語 2〜3 語の用語(neural network 等)を扱う
const STOP = new Set(`
a about above actually after again against all almost also although always am among an and another any anyone anything are
around as ask asked at away back be because become been before being below between both but by call called came can cannot
case change come could course day did different do does doing done down during each early either else end enough even ever
every example fact far few find first for found from front get gets getting give given go goes going gone good got great had
half happen happens has have having he her here hers herself high him himself his how however i idea if important in inside
instead into is it its itself just keep kind know known large last later least less let lets like likely little long look
looking lot lots made make makes making many may maybe me mean means might mind more most much must my myself need never new
next no not nothing now number of off often oh ok okay old on once one only or other others our out over own part people
perhaps place point possible pretty probably problem put question quite rather really right said same saw say saying says
second see seem seems seen several she should show side since small so some something sometimes sort start still such sure
take taken talk talking tell than thank thanks that the their them themselves then there therefore these they thing things
think thinking this those though thought three through time times to today together too took toward try trying turn two
under understand until up upon us use used using usually very want wanted was way ways we well went were what whatever when
where whether which while who whole whom whose why will with within without word words work works world would yeah year
years yes yet you your yours yourself everybody everyone everything somebody someone basically literally another anybody
alright gonna wanna kinda really little simply already better best bring called certain clearly come comes coming couple
different doing easy either especially exactly following full general given getting gotta hear hello hmm important
interesting looks matter mean means minute minutes moment needs okay particular remember second seeing slide slides sounds
stuff talked tells today tomorrow understand week weeks whatever yesterday
`.split(/\s+/).filter(Boolean));

const WORD = /[A-Za-z][A-Za-z'-]*[A-Za-z]|[A-Za-z]/g;
const isCandidate = (k: string) => k.length >= 4 && !STOP.has(k) && !k.includes("'");
const isPhraseWord = (k: string) => k.length >= 3 && !STOP.has(k) && !k.includes("'");

/** 句読点と stop word で区切った、内容語だけが続く区間 */
function contentRuns(text: string): string[][] {
  const runs: string[][] = [];
  for (const clause of text.split(/[.,;:!?()"]+/)) {
    let run: string[] = [];
    for (const w of clause.match(WORD) ?? []) {
      if (isPhraseWord(w.toLowerCase())) {
        run = [...run, w];
      } else {
        if (run.length > 1) runs.push(run);
        run = [];
      }
    }
    if (run.length > 1) runs.push(run);
  }
  return runs;
}

/** 2〜3 語の用語の候補(元の表記) */
function phrases(text: string): string[] {
  const out: string[] = [];
  for (const run of contentRuns(text)) {
    for (let n = 2; n <= 3; n++) {
      for (let i = 0; i + n <= run.length; i++) out.push(run.slice(i, i + n).join(' '));
    }
  }
  return out;
}

/** 講義全体の単語と用語の出現回数を足した新しい Map を返す(元の Map は変えない) */
export function countWords(text: string, counts: ReadonlyMap<string, number>): Map<string, number> {
  const next = new Map(counts);
  const keys = [
    ...(text.match(WORD) ?? []).map((w) => w.toLowerCase()).filter(isCandidate),
    ...phrases(text).map((p) => p.toLowerCase()),
  ];
  for (const k of keys) next.set(k, (next.get(k) ?? 0) + 1);
  return next;
}

/** 講義中に 3 回以上出た語と用語を、多い順に n 個 */
export const topTerms = (counts: ReadonlyMap<string, number>, n: number): string[] =>
  [...counts].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);

type Pick = { word: string; key: string; score: number };

const overlaps = (a: string, b: string) => ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);

/** 略語・繰り返し出る語や用語・長い語を点数化し、重ならない上位 3 件を返す */
export function extractKeywords(text: string, counts: ReadonlyMap<string, number>): string[] {
  const best = new Map<string, Pick>();
  const consider = (p: Pick) => {
    if (p.score >= 3 && (best.get(p.key)?.score ?? 0) < p.score) best.set(p.key, p);
  };
  for (const w of text.match(WORD) ?? []) {
    const k = w.toLowerCase();
    if (STOP.has(k)) continue;
    const score = /^[A-Z]{2,6}s?$/.test(w)
      ? 3
      : isCandidate(k) ? Math.min(counts.get(k) ?? 0, 5) + (k.length >= 10 ? 3 : 0) : 0;
    consider({ word: w, key: k, score });
  }
  // 用語は 2 回目から選ぶ。語数が多いほど専門用語らしいので少し加点する
  for (const p of phrases(text)) {
    const k = p.toLowerCase();
    const n = counts.get(k) ?? 0;
    consider({ word: p, key: k, score: n >= 2 ? Math.min(n, 5) + 1 + k.split(' ').length : 0 });
  }
  const sorted = [...best.values()].sort((a, b) => b.score - a.score || b.key.length - a.key.length);
  const picked: Pick[] = [];
  for (const p of sorted) {
    if (picked.length === 3) break;
    if (!picked.some((q) => overlaps(q.key, p.key))) picked.push(p);
  }
  return picked.map((p) => p.word);
}
