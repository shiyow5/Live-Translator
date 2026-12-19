import { startCapture } from './audio';
import { QuotaError } from './translate/types';

export const LIVE_MODEL = 'gemini-3.5-transcribe-live';
const TOKEN_URL = 'https://generativelanguage.googleapis.com/v1beta/auth_tokens';
// 一時トークン用の窓口。キー本体は URL に載せない
const WS_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const MAX_FAILURES = 3;

// 一時トークンに固定する設定と、接続後に送る設定は同じものにする
const SETUP = {
  model: `models/${LIVE_MODEL}`,
  generationConfig: { responseModalities: ['TEXT'] },
  // 空にすると言語(講師の英語の種類を含む)を自動で判別する
  inputAudioTranscription: { languageCodes: [] },
};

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
export async function createEphemeralToken(apiKey: string, fetchFn: typeof fetch = (...a) => fetch(...a), now = Date.now()): Promise<string> {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + 30 * 60_000).toISOString(),
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      // REST の項目名。SDK の liveConnectConstraints は REST では通じない
      bidiGenerateContentSetup: SETUP,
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

export function parseServerMessage(raw: string): { ready?: true; interim?: string; final?: string } {
  let d: any;
  try {
    d = JSON.parse(raw);
  } catch {
    return {};
  }
  if (d?.setupComplete) return { ready: true };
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
};
const defaultDeps = (): Deps => ({ fetch: (...a) => fetch(...a), WebSocket, startCapture, reconnectDelayMs: 500 });

/** Gemini Live API で文字起こしする。ブラウザの音声認識と同じ形(start/stop/setPhrases)で使える */
export function createLiveTranscriber(h: Handlers, apiKey: string, deps: Deps = defaultDeps()) {
  let running = false;
  let ready = false;
  let ws: WebSocket | null = null;
  let capture: Capture | null = null;
  let failures = 0;

  function fail(message: string) {
    running = false;
    ready = false;
    capture?.stop();
    capture = null;
    ws?.close();
    ws = null;
    h.onError(message);
  }

  function handle(raw: string) {
    const m = parseServerMessage(raw);
    if (m.ready) ready = true;
    if (m.interim !== undefined) h.onInterim(m.interim);
    if (m.final) {
      h.onFinal(m.final);
      h.onInterim('');
    }
  }

  async function connect() {
    let token: string;
    try {
      token = await createEphemeralToken(apiKey, deps.fetch);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
      return;
    }
    if (!running) return;
    const sock = new deps.WebSocket(`${WS_URL}?access_token=${encodeURIComponent(token)}`);
    ws = sock;
    sock.onopen = () => sock.send(JSON.stringify({ setup: SETUP }));
    sock.onmessage = (e: MessageEvent) => {
      if (typeof e.data === 'string') handle(e.data);
      else void (e.data as Blob).text().then(handle);
    };
    sock.onclose = (e: CloseEvent) => {
      if (ws !== sock) return;
      const wasReady = ready;
      ready = false;
      ws = null;
      if (!running) return;
      // 準備完了の前に切れるのが続くときは、キーや上限の問題なのでやめる
      failures = wasReady ? 0 : failures + 1;
      if (failures >= MAX_FAILURES) {
        fail(`Gemini Live APIに接続できません${e.reason ? `(${e.reason})` : ''}`);
        return;
      }
      setTimeout(() => running && void connect(), deps.reconnectDelayMs ?? 500);
    };
  }

  return {
    async start() {
      if (running) return;
      running = true;
      failures = 0;
      try {
        capture = await deps.startCapture((data) => {
          if (ready && ws?.readyState === 1) {
            ws.send(JSON.stringify({ realtimeInput: { audio: { data, mimeType: 'audio/pcm;rate=16000' } } }));
          }
        });
      } catch (e) {
        running = false;
        const denied = e instanceof Error && e.name === 'NotAllowedError';
        h.onError(denied ? 'マイクの使用が許可されていません。ブラウザの設定でマイクを許可してください' : 'マイクを使えません');
        return;
      }
      await connect();
    },
    stop() {
      running = false;
      if (ws?.readyState === 1) ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      ws?.close();
      ws = null;
      ready = false;
      capture?.stop();
      capture = null;
    },
    /** Live API は用語の指定に対応しない */
    setPhrases: (_terms: string[]) => false,
  };
}
