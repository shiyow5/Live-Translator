import { QuotaError, type TranslatorEngine } from './types';

const ENDPOINT = 'https://api.mymemory.translated.net/get';
const MAX_CHARS = 450; // MyMemory の q は 500 バイトまで

export function chunkText(text: string, max = MAX_CHARS): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= max) {
      cur = next;
    } else {
      if (cur) out.push(cur);
      cur = w.slice(0, max);
    }
  }
  if (cur) out.push(cur);
  return out;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decodeEntities = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m]);

export function createMyMemoryEngine(email: string, fetchFn: typeof fetch = (...a) => fetch(...a)): TranslatorEngine {
  async function one(q: string): Promise<string> {
    const url = new URL(ENDPOINT);
    url.searchParams.set('q', q);
    url.searchParams.set('langpair', 'en|ja');
    if (email) url.searchParams.set('de', email);
    const res = await fetchFn(url.toString(), { referrerPolicy: 'no-referrer' });
    if (res.status === 429) throw new QuotaError('MyMemoryの1日の上限に達しました', false);
    if (!res.ok) throw new Error(`MyMemory: HTTP ${res.status}`);
    const d = await res.json();
    if (d?.quotaFinished || Number(d?.responseStatus) === 429) throw new QuotaError('MyMemoryの1日の上限に達しました', false);
    const t = d?.responseData?.translatedText;
    if (Number(d?.responseStatus) !== 200 || typeof t !== 'string') throw new Error('MyMemory: 翻訳に失敗しました');
    return decodeEntities(t);
  }
  return {
    name: email ? 'MyMemory(無料・1日約5万字まで)' : 'MyMemory(無料・1日約5千字まで)',
    kind: 'mymemory',
    async translate(text) {
      const parts: string[] = [];
      for (const c of chunkText(text)) parts.push(await one(c));
      return { ja: parts.join('') };
    },
  };
}
