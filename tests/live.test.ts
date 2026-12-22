import { describe, it, expect, vi } from 'vitest';
import { createEphemeralToken, parseServerMessage, createLiveTranscriber, LIVE_MODEL } from '../src/live';
import { QuotaError } from '../src/translate/types';

const tokenRes = () => new Response(JSON.stringify({ name: 'auth_tokens/tok1' }), { status: 200 });

describe('createEphemeralToken', () => {
  it('キーはヘッダで送り、1 回限りでモデルを固定したトークンを作る', async () => {
    const f = vi.fn().mockResolvedValue(tokenRes());
    expect(await createEphemeralToken('SECRET', f, Date.UTC(2026, 11, 19, 1, 0, 0))).toBe('auth_tokens/tok1');
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe('https://generativelanguage.googleapis.com/v1beta/auth_tokens');
    expect(init.headers['x-goog-api-key']).toBe('SECRET');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ uses: 1, newSessionExpireTime: '2026-12-19T01:01:00.000Z', expireTime: '2026-12-19T01:30:00.000Z' });
    // REST では SDK の liveConnectConstraints ではなく bidiGenerateContentSetup に、接続時と同じ設定を入れる
    expect(body.liveConnectConstraints).toBeUndefined();
    expect(body.bidiGenerateContentSetup).toEqual({
      model: `models/${LIVE_MODEL}`,
      generationConfig: { responseModalities: ['TEXT'] },
      inputAudioTranscription: { languageCodes: [], mode: 'SMART' },
    });
  });
  it('エラーのときは Google が返した理由を出し、キーの文字列は伏せる', async () => {
    const res = new Response(JSON.stringify({ error: { code: 400, message: 'Bad thing near SECRET happened' } }), { status: 400 });
    const err = await createEphemeralToken('SECRET', vi.fn().mockResolvedValue(res)).catch((e) => e);
    expect(err.message).toContain('Bad thing near *** happened');
    expect(err.message).toContain('HTTP 400');
    expect(err.message).not.toContain('SECRET');
  });
  it('429 は QuotaError、403 はキーの誤り、形の違う応答は例外', async () => {
    await expect(createEphemeralToken('k', vi.fn().mockResolvedValue(new Response('', { status: 429 })))).rejects.toBeInstanceOf(QuotaError);
    await expect(createEphemeralToken('k', vi.fn().mockResolvedValue(new Response('', { status: 403 })))).rejects.toThrow(/APIキー/);
    await expect(createEphemeralToken('k', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })))).rejects.toThrow();
  });
});

describe('parseServerMessage', () => {
  it('途中経過・確定文・準備完了を読み分ける', () => {
    expect(parseServerMessage('{"setupComplete":{}}')).toEqual({ ready: true });
    expect(parseServerMessage('{"serverContent":{"interimInputTranscription":{"text":"entro"}}}')).toEqual({ interim: 'entro' });
    expect(parseServerMessage('{"serverContent":{"inputTranscription":{"text":" entropy increases "}}}')).toEqual({ final: 'entropy increases' });
    expect(parseServerMessage('{"goAway":{"timeLeft":"10s"}}')).toEqual({ goAway: true });
    expect(parseServerMessage('{"other":1}')).toEqual({});
    expect(parseServerMessage('oops')).toEqual({});
  });
});

class FakeWS {
  static all: FakeWS[] = [];
  sent: any[] = [];
  readyState = 0;
  onopen: any; onmessage: any; onclose: any; onerror: any;
  constructor(public url: string) { FakeWS.all.push(this); }
  send(d: string) { this.sent.push(JSON.parse(d)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  msg(o: unknown, blob = false) { const s = JSON.stringify(o); this.onmessage?.({ data: blob ? new Blob([s]) : s }); }
  drop(reason = '') { this.readyState = 3; this.onclose?.({ code: 1011, reason }); }
}

function setup() {
  FakeWS.all = [];
  let push: (b64: string) => void = () => {};
  const capture = { stop: vi.fn() };
  const deps = {
    fetch: vi.fn().mockImplementation(async () => tokenRes()),
    WebSocket: FakeWS as any,
    startCapture: vi.fn(async (onChunk: (b64: string) => void) => { push = onChunk; return capture; }),
    reconnectDelayMs: 1,
    drainMs: 5,
    rotateMs: 60_000,
  };
  const h = { onFinal: vi.fn(), onInterim: vi.fn(), onError: vi.fn() };
  const t = createLiveTranscriber(h, 'SECRET', deps);
  return { t, h, deps, capture, push: (b: string) => push(b) };
}

describe('createLiveTranscriber', () => {
  it('トークンで接続し、設定を送り、準備完了後だけ音声を送る', async () => {
    const { t, push } = setup();
    await t.start();
    const ws = FakeWS.all[0];
    expect(ws.url).toContain('BidiGenerateContentConstrained?access_token=auth_tokens%2Ftok1');
    expect(ws.url).not.toContain('SECRET');
    ws.open();
    expect(ws.sent[0].setup).toMatchObject({ model: `models/${LIVE_MODEL}`, inputAudioTranscription: { languageCodes: [] } });
    push('AAAA');
    expect(ws.sent.length).toBe(1);
    ws.msg({ setupComplete: {} });
    push('BBBB');
    expect(ws.sent[1]).toEqual({ realtimeInput: { audio: { data: 'BBBB', mimeType: 'audio/pcm;rate=16000' } } });
  });
  it('途中経過と確定文を渡す。バイナリで届いても読む', async () => {
    const { t, h } = setup();
    await t.start();
    const ws = FakeWS.all[0];
    ws.open();
    ws.msg({ serverContent: { interimInputTranscription: { text: 'entro' } } });
    ws.msg({ serverContent: { inputTranscription: { text: 'entropy increases' } } }, true);
    await vi.waitFor(() => expect(h.onFinal).toHaveBeenCalledWith('entropy increases'));
    expect(h.onInterim).toHaveBeenCalledWith('entro');
    expect(h.onInterim).toHaveBeenLastCalledWith('');
  });
  it('SMART モードで確定文が会話の頭からの累積で届いても、新しく増えた部分だけを渡す', async () => {
    const { t, h } = setup();
    await t.start();
    const ws = FakeWS.all[0];
    ws.open();
    ws.msg({ serverContent: { inputTranscription: { text: 'Today we talk about entropy.' } } });
    ws.msg({ serverContent: { inputTranscription: { text: 'Today we talk about entropy. It always increases.' } } });
    // 整形で前の部分が少し書き換わっても、重ねない
    ws.msg({ serverContent: { inputTranscription: { text: 'Today, we talk about entropy. It always increases. Heat flows from hot to cold.' } } });
    await vi.waitFor(() => expect(h.onFinal).toHaveBeenCalledTimes(3));
    expect(h.onFinal.mock.calls.map((c: string[]) => c[0])).toEqual(['Today we talk about entropy.', 'It always increases.', 'Heat flows from hot to cold.']);
  });
  it('累積の確定文で前の部分が大きく書き換わっても、頭が同じなら前の部分を繰り返さない', async () => {
    const { t, h } = setup();
    await t.start();
    const ws = FakeWS.all[0];
    ws.open();
    ws.msg({ serverContent: { inputTranscription: { text: 'Today we talk about the entropy of an isolated system' } } });
    ws.msg({ serverContent: { inputTranscription: { text: 'Today we talk about heat engines and why nothing works. Heat flows.' } } });
    await vi.waitFor(() => expect(h.onFinal).toHaveBeenCalledTimes(2));
    expect(h.onFinal).toHaveBeenLastCalledWith('Heat flows.');
  });
  it('累積でない確定文は、そのまま渡す', async () => {
    const { t, h } = setup();
    await t.start();
    const ws = FakeWS.all[0];
    ws.open();
    ws.msg({ serverContent: { inputTranscription: { text: 'entropy increases over time.' } } });
    ws.msg({ serverContent: { inputTranscription: { text: 'heat flows from hot to cold.' } } });
    await vi.waitFor(() => expect(h.onFinal).toHaveBeenCalledTimes(2));
    expect(h.onFinal).toHaveBeenLastCalledWith('heat flows from hot to cold.');
  });
  it('途中経過が確定済みの部分から始まっていたら、その続きだけを渡す', async () => {
    const { t, h } = setup();
    await t.start();
    const ws = FakeWS.all[0];
    ws.open();
    ws.msg({ serverContent: { inputTranscription: { text: 'Today we talk about entropy.' } } });
    ws.msg({ serverContent: { interimInputTranscription: { text: 'Today we talk about entropy. It always' } } });
    await vi.waitFor(() => expect(h.onInterim).toHaveBeenLastCalledWith('It always'));
  });
  it('切れたら新しいトークンでつなぎ直し、3 回続けて準備前に切れたら止めて理由を出す', async () => {
    const { t, h, deps, capture } = setup();
    await t.start();
    FakeWS.all[0].open();
    FakeWS.all[0].msg({ setupComplete: {} });
    FakeWS.all[0].drop();
    await vi.waitFor(() => expect(FakeWS.all.length).toBe(2));
    expect(deps.fetch).toHaveBeenCalledTimes(2);
    FakeWS.all[1].drop('quota');
    await vi.waitFor(() => expect(FakeWS.all.length).toBe(3));
    FakeWS.all[2].drop('quota');
    await vi.waitFor(() => expect(FakeWS.all.length).toBe(4));
    FakeWS.all[3].drop('quota exceeded');
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalledWith(expect.stringContaining('quota exceeded')));
    expect(capture.stop).toHaveBeenCalled();
    expect(FakeWS.all.length).toBe(4);
  });
  it('stop で終わりを伝えて閉じ、つなぎ直さない', async () => {
    const { t, capture } = setup();
    await t.start();
    const ws = FakeWS.all[0];
    ws.open();
    ws.msg({ setupComplete: {} });
    t.stop();
    expect(ws.sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });
    expect(ws.readyState).toBe(3);
    expect(capture.stop).toHaveBeenCalled();
    ws.onclose?.({ code: 1000, reason: '' });
    await new Promise((r) => setTimeout(r, 10));
    expect(FakeWS.all.length).toBe(1);
  });
  it('マイクが使えなければエラーを伝える', async () => {
    const { t, h, deps } = setup();
    deps.startCapture.mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    await t.start();
    expect(h.onError).toHaveBeenCalledWith(expect.stringMatching(/マイク/));
  });
  it('句読点を付ける SMART モードで、渡された用語を次の接続から使う', async () => {
    const { t, deps } = setup();
    expect(t.setPhrases(['entropy', 'Carnot cycle'])).toBe(true);
    await t.start();
    const ws = FakeWS.all[0];
    ws.open();
    expect(ws.sent[0].setup.inputAudioTranscription).toEqual({ languageCodes: [], mode: 'SMART', customVocabulary: ['entropy', 'Carnot cycle'] });
    // 一時トークンに固定する設定も同じにする
    expect(JSON.parse(deps.fetch.mock.calls[0][1].body).bidiGenerateContentSetup).toEqual(ws.sent[0].setup);
  });
  it('goAway を受けたら次の接続を先に用意し、準備ができてから音声の送り先を移す', async () => {
    const { t, h, push } = setup();
    await t.start();
    const old = FakeWS.all[0];
    old.open();
    old.msg({ setupComplete: {} });
    old.msg({ goAway: { timeLeft: '10s' } });
    await vi.waitFor(() => expect(FakeWS.all.length).toBe(2));
    const next = FakeWS.all[1];
    next.open();
    push('A1');
    // 新しい接続の準備ができるまでは古い接続に送る
    expect(old.sent.at(-1).realtimeInput.audio.data).toBe('A1');
    next.msg({ setupComplete: {} });
    expect(old.sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } });
    push('A2');
    expect(next.sent.at(-1).realtimeInput.audio.data).toBe('A2');
    // 古い接続に残っていた確定文も受け取る
    old.msg({ serverContent: { inputTranscription: { text: 'tail of old' } } });
    expect(h.onFinal).toHaveBeenCalledWith('tail of old');
    await vi.waitFor(() => expect(old.readyState).toBe(3));
    old.onclose?.({ code: 1000, reason: '' });
    await new Promise((r) => setTimeout(r, 10));
    expect(FakeWS.all.length).toBe(2);
  });
  it('一定時間たったら goAway が無くても接続を交代する', async () => {
    const { t, deps } = setup();
    deps.rotateMs = 20;
    await t.start();
    FakeWS.all[0].open();
    FakeWS.all[0].msg({ setupComplete: {} });
    await vi.waitFor(() => expect(FakeWS.all.length).toBe(2));
    t.stop();
  });
});
