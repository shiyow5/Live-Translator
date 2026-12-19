import type { Keyword } from './translate/types';

// shortcut: localStorage(約5MB)に保存する。90分の講義で約15万字なので数十コマで満杯になる。足りなくなったら IndexedDB に移す
const PREFIX = 'rt.session.';

export type EnEntry = { id: number; text: string; terms: string[] };
export type JaEntry = { ids: number[]; text: string; terms: string[] };
export type Session = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  en: EnEntry[];
  ja: JaEntry[];
  glossary: Keyword[];
};

const pad = (n: number) => String(n).padStart(2, '0');
export function defaultTitle(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} の講義`;
}

export function newSession(now = Date.now()): Session {
  const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return { id, title: defaultTitle(now), createdAt: now, updatedAt: now, en: [], ja: [], glossary: [] };
}

export const upsertEn = (s: Session, e: EnEntry, now = Date.now()): Session => ({
  ...s,
  updatedAt: now,
  en: s.en.some((x) => x.id === e.id) ? s.en.map((x) => (x.id === e.id ? e : x)) : [...s.en, e],
});

export const upsertJa = (s: Session, e: JaEntry, now = Date.now()): Session => ({
  ...s,
  updatedAt: now,
  ja: s.ja.some((x) => x.ids[0] === e.ids[0]) ? s.ja.map((x) => (x.ids[0] === e.ids[0] ? e : x)) : [...s.ja, e],
});

export const renameSession = (s: Session, title: string): Session => ({ ...s, title: title.trim().slice(0, 100) || s.title });

export const nextIdOf = (s: Session) => Math.max(0, ...s.en.map((e) => e.id)) + 1;

const rangeLabel = (ids: number[]) => (ids.length > 1 ? `${ids[0]}–${ids[ids.length - 1]}` : String(ids[0]));

/** 英文と訳を番号順に対にしたテキスト(保存用) */
export function sessionToText(s: Session): string {
  const lines = [s.title, ''];
  for (const e of s.en) {
    lines.push(`EN ${e.id}: ${e.text}`);
    const ja = s.ja.find((j) => j.ids.includes(e.id));
    if (!ja) lines.push(`JA ${e.id}: (未翻訳)`, '');
    else if (ja.ids[ja.ids.length - 1] === e.id) lines.push(`JA ${rangeLabel(ja.ids)}: ${ja.text}`, '');
  }
  if (s.glossary.length > 0) lines.push('重要語:', ...s.glossary.map((k) => `- ${k.en} = ${k.ja}`));
  return lines.join('\n') + '\n';
}

// 同じオリジンの他のページも書き込めるので、読み込むときに形を確かめる
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
const isEn = (e: any): e is EnEntry => !!e && isNum(e.id) && isStr(e.text) && isStrArr(e.terms);
const isJa = (e: any): e is JaEntry => !!e && Array.isArray(e.ids) && e.ids.length > 0 && e.ids.every(isNum) && isStr(e.text) && isStrArr(e.terms);
const isKw = (k: any): k is Keyword => !!k && isStr(k.en) && isStr(k.ja);

function parseSession(raw: any): Session | null {
  if (!raw || !isStr(raw.id) || !/^[a-z0-9-]{1,40}$/.test(raw.id) || !isStr(raw.title)) return null;
  if (!isNum(raw.createdAt) || !isNum(raw.updatedAt)) return null;
  if (![raw.en, raw.ja, raw.glossary].every(Array.isArray)) return null;
  if (!raw.en.every(isEn) || !raw.ja.every(isJa) || !raw.glossary.every(isKw)) return null;
  return {
    id: raw.id,
    title: raw.title.slice(0, 100),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    en: raw.en.map((e: EnEntry) => ({ id: e.id, text: e.text, terms: e.terms })),
    ja: raw.ja.map((e: JaEntry) => ({ ids: e.ids, text: e.text, terms: e.terms })),
    glossary: raw.glossary.map((k: Keyword) => ({ en: k.en, ja: k.ja })),
  };
}

export function loadSessions(storage: Storage = localStorage): Session[] {
  const out: Session[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    try {
      const s = parseSession(JSON.parse(storage.getItem(key) ?? 'null'));
      if (s) out.push(s);
    } catch {
      // 壊れた記録は一覧に出さない(消さずに残す)
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 文が 1 つもないセッションは保存しない。容量超過のときは例外をそのまま投げる */
export function saveSession(s: Session, storage: Storage = localStorage): void {
  if (s.en.length === 0) return;
  storage.setItem(PREFIX + s.id, JSON.stringify(s));
}

export function deleteSession(id: string, storage: Storage = localStorage): void {
  storage.removeItem(PREFIX + id);
}
