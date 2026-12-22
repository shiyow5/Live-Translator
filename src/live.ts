import { startCapture } from './audio';
import { QuotaError } from './translate/types';
import { alignEnd, words } from './stabilizer';

export const LIVE_MODEL = 'gemini-3.5-transcribe-live';
const TOKEN_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
// 一時トークン用の窓口。キー本体は URL に載せない
const WS_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const MAX_FAILURES = 3;
// 1 回の接続で文字起こしできるのは最長 10 分なので、その前に次の接続へ交代する
const ROTATE_MS = 9 * 60_000;
// 交代した古い接続から、残りの確定文を受け取る時間
const DRAIN_MS = 3000;
const MAX_VOCABULARY = 100;

/** 一時トークンに固定する設定と、接続後に送る設定は同じものにする */
export function buildSetup(vocabulary: string[]) {
  return {
    model: `models/${LIVE_MODEL}`,
    generationConfig: { responseModalities: ['TEXT'] },
    inputAudioTranscription: {
      // 空にすると言語(講師の英語の種類を含む)を自動で判別する
      languageCodes: [],
      // 句読点と大文字を整える。文の区切りと翻訳の精度に効く
      mode: 'SMART',
      ...(vocabulary.length > 0 ? { customVocabulary: vocabulary.slice(0, MAX_VOCABULARY) } : {}),
    },
  };
}

/** Google が返したエラーの理由。念のためキーの文字列は伏せる */
async function errorReason(res: Response, apiKey: string): Promise<string> {
  try {
    const msg = (await res.json())?.error?.message;
    return typeof msg === 'string' ? msg.split(apiKey).join('***').slice(0, 200) : '';
  } catch {
    return '';
  }
}

/** キーをヘッダで送り、1 回だけ使えるモデル固定の一時トークンを作る */
export async function createEphemeralToken(
  apiKey: string,
  fetchFn: typeof fetch = (...a) => fetch(...a),
  now = Date.now(),
  setup = buildSetup([]),
): Promise<string> {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 30 * 60_000).toISOString(),
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      // REST の項目名。SDK の liveConnectConstraints は REST では通じない
      bidiGenerateContentSetup: setup,
    }),
  });
  if (res.status === 429) throw new QuotaError('Gemini Live APIの回数制限に達しました');
  if (!res.ok) {
    const reason = await errorReason(res, apiKey);
    const hint = [401, 403].includes(res.status) ? 'APIキーを確認してください' : '要求が受け付けられませんでした';
    throw new Error(`Gemini Live API: ${reason || hint}(HTTP ${res.status})`);
  }
  const d = await res.json();
  if (typeof d?.name !== 'string' || !d.name) throw new Error('Gemini Live API: トークンを取得できませんでした');
  return d.name;
}

export function parseServerMessage(raw: string): { ready?: true; goAway?: true; interim?: string; final?: string } {
  let d: any;
  try {
    d = JSON.parse(raw);
  } catch {
    return {};
  }
  if (d?.setupComplete) return { ready: true };
  if (d?.goAway) return { goAway: true };
  const sc = d?.serverContent;
  if (typeof sc?.inputTranscription?.text === 'string') return { final: sc.inputTranscription.text.trim() };
  if (typeof sc?.interimInputTranscription?.text === 'string') return { interim: sc.interimInputTranscription.text };
  return {};
}

type Handlers = { onFinal(text: string): void; onInterim(text: string): void; onError(message: string): void };
type Capture = { stop(): void };
type Deps = {
  fetch: typeof fetch;
  WebSocket: typeof WebSocket;
  startCapture: (onChunk: (base64: string) => void) => Promise<Capture>;
  reconnectDelayMs?: number;
  rotateMs?: number;
  drainMs?: number;
};
const defaultDeps = (): Deps => ({ fetch: (...a) => fetch(...a), WebSocket, startCapture, reconnectDelayMs: 500 });

/** heard: この接続でこれまでに確定した文。SMART モードの確定文は接続の頭からの累積で届く */
type Conn = { sock: WebSocket; ready: boolean; retired: boolean; heard: string[] };

/**
 * Gemini Live API で文字起こしする。ブラウザの音声認識と同じ形(start/stop/setPhrases)で使える。
 * 接続は active(音声の送り先)と next(交代用に準備中)の 2 つまで持ち、切れる前に交代して音声の空白を作らない
 */
export function createLiveTranscriber(h: Handlers, apiKey: string, deps: Deps = defaultDeps()) {
  let running = false;
  let active: Conn | null = null;
  let next: Conn | null = null;
  let opening = false;
  let capture: Capture | null = null;
  let failures = 0;
  let vocabulary: string[] = [];
  let rotateTimer: ReturnType<typeof setTimeout> | undefined;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  };

  const sendJson = (c: Conn | null, msg: unknown) => {
    if (c?.sock.readyState === 1) c.sock.send(JSON.stringify(msg));
  };

  function closeAll() {
    for (const c of [active, next]) {
      if (!c) continue;
      c.retired = true;
      sendJson(c, { realtimeInput: { audioStreamEnd: true } });
      c.sock.close();
    }
    active = null;
    next = null;
  }

  function fail(message: string) {
    running = false;
    clearTimeout(rotateTimer);
    timers.forEach(clearTimeout);
    timers.clear();
    capture?.stop();
    capture = null;
    closeAll();
    h.onError(message);
  }

  /** 古い接続を引退させ、準備のできた next を音声の送り先にする */
  function promote() {
    const old = active;
    active = next;
    next = null;
    clearTimeout(rotateTimer);
    rotateTimer = setTimeout(() => void open(), deps.rotateMs ?? ROTATE_MS);
    if (!old) return;
    old.retired = true;
    sendJson(old, { realtimeInput: { audioStreamEnd: true } });
    later(() => old.sock.close(), deps.drainMs ?? DRAIN_MS);
  }

  /** 確定済みの部分から始まる文なら、その続きだけを返す。累積でなければそのまま返す */
  function afterHeard(conn: Conn, all: string[]): string[] {
    if (conn.heard.length === 0) return all;
    const i = alignEnd(conn.heard, all);
    if (i > 0) return all.slice(i);
    // 境目が見つからなくても頭が同じなら累積とみなし、語数で切る(前の部分を丸ごと繰り返さないため)
    const head = (ws: string[]) => ws.slice(0, 3).join(' ').toLowerCase();
    return head(all) === head(conn.heard) ? all.slice(conn.heard.length) : all;
  }

  function handle(conn: Conn, raw: string) {
    const m = parseServerMessage(raw);
    if (m.ready) {
      conn.ready = true;
      failures = 0;
      if (conn === next) promote();
    }
    if (m.goAway && conn === active) void open();
    if (m.interim !== undefined && !conn.retired) h.onInterim(afterHeard(conn, words(m.interim)).join(' '));
    if (m.final) {
      const all = words(m.final);
      const added = afterHeard(conn, all);
      conn.heard = all;
      if (added.length > 0) h.onFinal(added.join(' '));
      if (!conn.retired) h.onInterim('');
    }
  }

  /** 準備のできなかった接続が続いたら止める。そうでなければ少し待ってつなぎ直す */
  function retry(wasReady: boolean, reason: string) {
    failures = wasReady ? 0 : failures + 1;
    if (failures >= MAX_FAILURES) {
      fail(`Gemini Live APIに接続できません${reason ? `(${reason})` : ''}`);
      return;
    }
    later(() => running && void open(), deps.reconnectDelayMs ?? 500);
  }

  function onClose(conn: Conn, e: CloseEvent) {
    if (conn === active) {
      active = null;
      if (running && !next && !opening) retry(conn.ready, e.reason);
    } else if (conn === next) {
      next = null;
      // 交代用の接続が失敗しても、使用中の接続があればそのまま続ける
      if (running && !active) retry(conn.ready, e.reason);
      else if (running) later(() => running && void open(), (deps.reconnectDelayMs ?? 500) * 10);
    }
  }

  /** 次の接続を開く。準備ができたら promote で音声の送り先になる */
  async function open() {
    if (!running || next || opening) return;
    opening = true;
    const setup = buildSetup(vocabulary);
    let token: string;
    try {
      token = await createEphemeralToken(apiKey, deps.fetch, Date.now(), setup);
    } catch (e) {
      opening = false;
      fail(e instanceof Error ? e.message : String(e));
      return;
    }
    opening = false;
    if (!running) return;
    const conn: Conn = { sock: new deps.WebSocket(`${WS_URL}?access_token=${encodeURIComponent(token)}`), ready: false, retired: false, heard: [] };
    next = conn;
    conn.sock.onopen = () => conn.sock.send(JSON.stringify({ setup }));
    conn.sock.onmessage = (e: MessageEvent) => {
      if (typeof e.data === 'string') handle(conn, e.data);
      else void (e.data as Blob).text().then((raw) => handle(conn, raw));
    };
    conn.sock.onclose = (e: CloseEvent) => onClose(conn, e);
  }

  return {
    async start() {
      if (running) return;
      running = true;
      failures = 0;
      try {
        capture = await deps.startCapture((data) => {
          if (active?.ready) sendJson(active, { realtimeInput: { audio: { data, mimeType: 'audio/pcm;rate=16000' } } });
        });
      } catch (e) {
        running = false;
        const denied = e instanceof Error && e.name === 'NotAllowedError';
        h.onError(denied ? 'マイクの使用が許可されていません。ブラウザの設定でマイクを許可してください' : 'マイクを使えません');
        return;
      }
      await open();
    },
    stop() {
      running = false;
      clearTimeout(rotateTimer);
      timers.forEach(clearTimeout);
      timers.clear();
      closeAll();
      capture?.stop();
      capture = null;
    },
    /** 聞き取りやすくする語。次の接続(交代時を含む)から使う */
    setPhrases(terms: string[]): boolean {
      vocabulary = terms.slice(0, MAX_VOCABULARY);
      return true;
    },
  };
}
