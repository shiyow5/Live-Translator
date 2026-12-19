import './style.css';
import { renderHighlighted } from './highlight';
import {
  deleteSession, loadSessions, newSession, nextIdOf, renameSession, saveSession, sessionToText, upsertEn, upsertJa,
  type Session,
} from './history';
import { downloadText, renderHistoryList, safeFilename } from './history-ui';
import { countWords, extractKeywords, topTerms } from './keywords';
import { createTranslateQueue, type QueueResult } from './queue';
import { createAutoScroller } from './scroll';
import { pickAsr, type AsrKind } from './asr';
import { createLiveTranscriber } from './live';
import { createSegmenter } from './segmenter';
import { createStabilizer } from './stabilizer';
import { isValidEmail, isValidModel, loadSettings, saveSettings, type Settings } from './settings';
import { createRecognizer, getRecognitionCtor } from './speech';
import { pickEngine } from './translate/pick';
import { QuotaError, type Keyword, type TranslatorEngine } from './translate/types';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const enPane = byId<HTMLDivElement>('en');
const jaPane = byId<HTMLDivElement>('ja');
const toggleBtn = byId<HTMLButtonElement>('toggle');
const engineBadge = byId<HTMLSpanElement>('engine-badge');
const kwBadge = byId<HTMLSpanElement>('kw-badge');
const asrBadge = byId<HTMLSpanElement>('asr-badge');
const message = byId<HTMLParagraphElement>('message');
const dialog = byId<HTMLDialogElement>('settings');
const historyDialog = byId<HTMLDialogElement>('history');
const historyList = byId<HTMLUListElement>('history-list');

let settings: Settings = loadSettings();
let engine: TranslatorEngine | null = null;
let queue: ReturnType<typeof createTranslateQueue> | null = null;
type Recognizer = { start(): void | Promise<void>; stop(): void; setPhrases(terms: string[]): boolean };
let recognizer: Recognizer | null = null;
let asrKind: AsrKind | null = null;
/** Live API の確定文をまとまりにする(ブラウザの音声認識では使わない) */
let segmenter: ReturnType<typeof createSegmenter> | null = null;
/** 聞き取りの途中経過の安定した部分を確定させる(確定が来ないまま失われるのを防ぐ) */
let stabilizer: ReturnType<typeof createStabilizer> | null = null;
let pendingText = '';
let liveInterim = '';
let running = false;
/** 画面に出している講義。文や訳が届くたびに履歴へ保存する */
let session: Session = newSession();
let counts: ReadonlyMap<string, number> = new Map();
let nextId = 1;
const enParagraphs = new Map<number, HTMLParagraphElement>();
/** 訳の途中経過を表示している段落(先頭の文の番号で引く) */
const jaParagraphs = new Map<number, HTMLParagraphElement>();
/** Gemini が選んだ重要語(英語の小文字 → 語)。新しい文にも同じ強調をかけ、訳語をそろえるためにエンジンへ渡す */
let glossary: ReadonlyMap<string, Keyword> = new Map();
const GLOSSARY_MAX = 60;

const glossaryTerms = () => [...glossary.values()];
const enGloss = () => new Map(glossaryTerms().map((k) => [k.en.toLowerCase(), k.ja]));
const jaGloss = () => new Map(glossaryTerms().map((k) => [k.ja.toLowerCase(), k.en]));

const interim = document.createElement('p');
interim.className = 'interim';
enPane.append(interim);

function scrollerFor(pane: HTMLElement) {
  const jump = document.querySelector<HTMLButtonElement>(`.jump[data-for="${pane.id}"]`)!;
  const s = createAutoScroller(pane, (following) => (jump.hidden = following));
  jump.addEventListener('click', () => s.jump());
  return s;
}
const enScroll = scrollerFor(enPane);
const jaScroll = scrollerFor(jaPane);

function showMessage(text: string, kind: 'info' | 'error' = 'info') {
  message.textContent = text;
  message.dataset.kind = kind;
  message.hidden = !text;
}

const SHORT_NAME = { gemini: 'Gemini', chrome: 'Chrome内蔵', mymemory: 'MyMemory' } as const;

/** バッジは短い表記にし、詳しい説明は title(マウスを重ねると出る)に回す */
function setBadge(el: HTMLElement, text: string, title: string) {
  el.textContent = text;
  el.title = title;
}

/** 開始前は設定から使う予定の方式を、開始後は実際に使っている翻訳エンジンを出す */
function showEngine(e: TranslatorEngine | null) {
  const geminiPlanned = settings.mode === 'gemini' && settings.apiKey !== '';
  const kind = e?.kind ?? (geminiPlanned ? 'gemini' : null);
  setBadge(engineBadge, `翻訳: ${e ? SHORT_NAME[e.kind] : geminiPlanned ? 'Gemini' : '無料'}`, e ? e.name : '開始すると使う翻訳が決まります');
  engineBadge.dataset.kind = e?.kind ?? '';
  setBadge(
    kwBadge,
    `重要語: ${kind === 'gemini' ? 'Gemini' : '簡易'}`,
    kind === 'gemini' ? 'Gemini が文脈から重要語を選びます' : '講義でくり返し出た語や専門的な語を自動で選びます',
  );
}
showEngine(null);


function showAsr(kind: AsrKind | null) {
  const text = kind === 'live' ? 'Gemini' : kind === 'browser' ? 'ブラウザ' : '使えません';
  const title = kind === 'live' ? 'Gemini Live API で英語を聞き取ります' : kind === 'browser' ? 'ブラウザの音声認識で英語を聞き取ります' : 'このブラウザでは聞き取れません';
  setBadge(asrBadge, `聞き取り: ${text}`, title);
  asrBadge.dataset.kind = kind ?? '';
}

const hasWebSpeech = () => !!getRecognitionCtor();

/** 文字起こしできるかを画面に反映する(設定を変えたときにも呼ぶ) */
function refreshAvailability() {
  const kind = pickAsr(settings, hasWebSpeech());
  if (!running) {
    showAsr(kind);
    showEngine(null);
  }
  toggleBtn.disabled = !kind;
  if (!kind) {
    showMessage('このブラウザは英語の聞き取りに対応していません。「設定」で翻訳を Gemini にして APIキーを入れると使えます', 'error');
  } else if (message.textContent?.startsWith('このブラウザは英語の聞き取り')) {
    showMessage('');
  }
}

let lastPhrases = '';
/** Gemini の重要語と講義で繰り返し出た語を、音声認識に聞き取りやすい語として渡す(対応ブラウザのみ) */
function updatePhrases() {
  const list = [...new Set([...glossaryTerms().map((k) => k.en), ...topTerms(counts, 40)])].slice(0, 100);
  const key = list.join('\n');
  if (!recognizer || key === lastPhrases) return;
  lastPhrases = key;
  recognizer.setPhrases(list);
}

function persist() {
  try {
    saveSession(session);
  } catch {
    showMessage('履歴の保存容量がいっぱいです。「履歴」から古い講義を削除してください', 'error');
  }
}

const label = (ids: number[]) => (ids.length > 1 ? `${ids[0]}–${ids[ids.length - 1]}` : String(ids[0]));

function addEnParagraph(id: number, text: string, terms: string[]) {
  const el = document.createElement('p');
  el.dataset.label = String(id);
  renderHighlighted(el, text, terms, enGloss());
  enPane.insertBefore(el, interim);
  enParagraphs.set(id, el);
}

function jaParagraph(ids: number[]): HTMLParagraphElement {
  const existing = jaParagraphs.get(ids[0]);
  if (existing) return existing;
  const el = document.createElement('p');
  el.dataset.label = label(ids);
  jaPane.append(el);
  jaParagraphs.set(ids[0], el);
  return el;
}

function onFinal(text: string) {
  const id = nextId++;
  counts = countWords(text, counts);
  const terms = engine?.kind === 'gemini' ? glossaryTerms().map((k) => k.en) : extractKeywords(text, counts);
  addEnParagraph(id, text, terms);
  interim.textContent = '';
  session = upsertEn(session, { id, text, terms });
  persist();
  queue?.push({ id, text });
  updatePhrases();
  enScroll.update();
}

function onInterim(text: string) {
  interim.textContent = text;
  enScroll.update();
}

/** Live API のとき、区切り待ちの文と認識中の文をつないで薄く出す */
function renderLiveInterim() {
  onInterim([pendingText, liveInterim].filter(Boolean).join(' '));
}

function onPartial({ ids, ja }: { ids: number[]; ja: string }) {
  jaParagraph(ids).textContent = ja;
  jaScroll.update();
}

function onResult({ ids, result }: QueueResult) {
  const kws = result.keywords ?? [];
  if (kws.length > 0) {
    const merged = [...glossary, ...kws.map((k): [string, Keyword] => [k.en.toLowerCase(), k])];
    glossary = new Map(merged.slice(-GLOSSARY_MAX));
    session = { ...session, glossary: glossaryTerms() };
  }
  const el = jaParagraph(ids);
  jaParagraphs.delete(ids[0]);
  const jaTerms = engine?.kind === 'gemini' ? glossaryTerms().map((k) => k.ja) : [];
  renderHighlighted(el, result.ja, jaTerms, jaGloss());
  session = upsertJa(session, { ids, text: result.ja, terms: jaTerms });
  if (engine?.kind === 'gemini') {
    // 英語側も、これまでの重要語すべてで強調し直して訳語を添える
    const enTerms = glossaryTerms().map((k) => k.en);
    for (const id of ids) {
      const p = enParagraphs.get(id);
      const entry = session.en.find((e) => e.id === id);
      if (!p || !entry) continue;
      renderHighlighted(p, entry.text, enTerms, enGloss());
      session = upsertEn(session, { ...entry, terms: enTerms });
    }
  }
  persist();
  updatePhrases();
  if (message.dataset.kind === 'error' || message.textContent?.startsWith('Gemini')) showMessage('');
  jaScroll.update();
}

function onError(e: unknown) {
  if (e instanceof QuotaError) {
    showMessage(e.retryable ? e.message : `${e.message}。設定で Gemini モードに切り替えるか、メールアドレスを登録してください`, 'error');
  } else {
    showMessage(`翻訳エラー: ${e instanceof Error ? e.message : String(e)}`, 'error');
  }
}

/** 訳の受け取り口をセッションごとに作る。切り替え後に届いた前のセッションの訳は捨てる */
function makeQueue() {
  const sid = session.id;
  const current = () => session.id === sid;
  return createTranslateQueue({
    getEngine: () => (current() ? engine : null),
    onResult: (r) => current() && onResult(r),
    onPartial: (p) => current() && onPartial(p),
    getTerms: () => glossaryTerms().slice(-30),
    onError: (e) => current() && onError(e),
    minIntervalMs: engine?.kind === 'gemini' ? 4000 : 0,
  });
}

/** セッションを画面に読み込む(新規なら空になる) */
function showSession(s: Session) {
  session = s;
  nextId = nextIdOf(s);
  counts = s.en.reduce((c, e) => countWords(e.text, c), new Map<string, number>() as ReadonlyMap<string, number>);
  glossary = new Map(s.glossary.map((k): [string, Keyword] => [k.en.toLowerCase(), k]));
  enParagraphs.clear();
  jaParagraphs.clear();
  interim.textContent = '';
  enPane.replaceChildren(interim);
  jaPane.replaceChildren();
  for (const e of s.en) addEnParagraph(e.id, e.text, e.terms);
  for (const j of s.ja) {
    const el = document.createElement('p');
    el.dataset.label = label(j.ids);
    renderHighlighted(el, j.text, j.terms, jaGloss());
    jaPane.append(el);
  }
  if (engine) queue = makeQueue();
  updatePhrases();
  enScroll.jump();
  jaScroll.jump();
}

async function prepareEngine() {
  showMessage('翻訳の準備中…(初回は翻訳モデルのダウンロードに時間がかかることがあります)');
  engine = await pickEngine(settings);
  queue = makeQueue();
  showEngine(engine);
  showMessage(settings.mode === 'gemini' && !settings.apiKey ? 'APIキーが未設定のため、無料の翻訳を使っています' : '');
}

function setRunning(r: boolean) {
  running = r;
  toggleBtn.textContent = r ? '■ 停止' : '● 開始';
  toggleBtn.dataset.running = String(r);
}

async function start() {
  const kind = pickAsr(settings, hasWebSpeech());
  if (!kind) return refreshAvailability();
  const handlers = {
    onFinal,
    onInterim,
    onError: (msg: string) => {
      setRunning(false);
      showMessage(msg, 'error');
    },
  };
  if (!recognizer || kind !== asrKind) {
    recognizer?.stop();
    if (kind === 'live') {
      const seg = createSegmenter({
        onSegment: onFinal,
        onPending: (t) => {
          pendingText = t;
          renderLiveInterim();
        },
      });
      segmenter = seg;
      stabilizer = createStabilizer({
        onCommit: (t) => seg.push(t),
        onInterim: (t) => {
          liveInterim = t;
          renderLiveInterim();
        },
      });
    } else {
      segmenter = null;
      stabilizer = createStabilizer({ onCommit: onFinal, onInterim });
    }
    const stab = stabilizer;
    const asrHandlers = { onFinal: (t: string) => stab.final(t), onInterim: (t: string) => stab.interim(t), onError: handlers.onError };
    recognizer = kind === 'live' ? createLiveTranscriber(asrHandlers, settings.apiKey) : createRecognizer(asrHandlers);
    asrKind = kind;
    lastPhrases = '';
  }
  showAsr(kind);
  toggleBtn.disabled = true;
  try {
    await prepareEngine();
    updatePhrases();
    // 開始に失敗したときは onError が停止状態に戻す
    setRunning(true);
    await recognizer.start();
  } catch (e) {
    setRunning(false);
    showMessage(e instanceof Error ? e.message : String(e), 'error');
  } finally {
    toggleBtn.disabled = false;
  }
}

function stop() {
  // 確定していない途中経過と区切り待ちの文も段落にして、訳と履歴に残す
  stabilizer?.salvage();
  segmenter?.flush();
  pendingText = '';
  liveInterim = '';
  recognizer?.stop();
  interim.textContent = '';
  setRunning(false);
}

toggleBtn.addEventListener('click', () => (running ? stop() : void start()));

// スマホでは title が出ないので、タップで訳語を表示する
for (const pane of [enPane, jaPane]) {
  pane.addEventListener('click', (e) => {
    const mark = (e.target as HTMLElement).closest('mark');
    if (mark?.dataset.gloss) mark.classList.toggle('open');
  });
}

// 設定画面
const field = <T extends HTMLElement>(id: string) => byId<T>(id);
const apiKeyInput = field<HTMLInputElement>('api-key');
const rememberInput = field<HTMLInputElement>('remember');
const modelInput = field<HTMLInputElement>('model');
const emailInput = field<HTMLInputElement>('email');
const settingsError = field<HTMLParagraphElement>('settings-error');
const asrInputs = () => [...document.querySelectorAll<HTMLInputElement>('input[name="asr"]')];
const modeInputs = () => [...document.querySelectorAll<HTMLInputElement>('input[name="mode"]')];
const syncGeminiFields = () => (field('gemini-fields').hidden = !modeInputs().some((i) => i.checked && i.value === 'gemini'));

byId('settings-btn').addEventListener('click', () => {
  for (const i of modeInputs()) i.checked = i.value === settings.mode;
  apiKeyInput.value = settings.apiKey;
  rememberInput.checked = settings.rememberKey;
  modelInput.value = settings.model;
  emailInput.value = settings.email;
  for (const i of asrInputs()) i.checked = i.value === settings.asr;
  settingsError.hidden = true;
  syncGeminiFields();
  dialog.showModal();
});
for (const i of modeInputs()) i.addEventListener('change', syncGeminiFields);
byId('settings-cancel').addEventListener('click', () => dialog.close());
byId('settings-save').addEventListener('click', async () => {
  const next: Settings = {
    mode: modeInputs().find((i) => i.checked)?.value === 'gemini' ? 'gemini' : 'free',
    apiKey: apiKeyInput.value.trim(),
    rememberKey: rememberInput.checked,
    model: modelInput.value.trim(),
    email: emailInput.value.trim(),
    asr: asrInputs().find((i) => i.checked)?.value === 'live' ? 'live' : 'browser',
  };
  const problem = !isValidModel(next.model)
    ? 'モデル名は英小文字・数字・「.」「-」だけで入力してください'
    : !isValidEmail(next.email) ? 'メールアドレスの形式が正しくありません' : '';
  if (problem) {
    settingsError.textContent = problem;
    settingsError.hidden = false;
    return;
  }
  settings = next;
  saveSettings(settings);
  dialog.close();
  // 文字起こしと翻訳の方式が変わりうるので、録音中なら作り直して再開する
  const wasRunning = running;
  if (wasRunning) stop();
  recognizer = null;
  asrKind = null;
  refreshAvailability();
  if (wasRunning) await start();
});

// 新規と履歴
byId('new-btn').addEventListener('click', () => {
  stabilizer?.salvage();
  segmenter?.flush();
  persist();
  const saved = session.en.length > 0;
  showSession(newSession());
  showMessage(saved ? '前の講義を履歴に保存しました' : '');
});

function refreshHistory() {
  const sessions = loadSessions();
  byId('history-empty').hidden = sessions.length > 0;
  renderHistoryList(historyList, sessions, session.id, {
    open(s) {
      if (running) stop();
      showSession(s);
      historyDialog.close();
    },
    rename(s) {
      const base = s.id === session.id ? session : s;
      const title = prompt('新しい名前', base.title);
      if (title === null) return;
      const renamed = renameSession(base, title);
      if (renamed.id === session.id) session = renamed;
      saveSession(renamed);
      refreshHistory();
    },
    download(s) {
      downloadText(safeFilename(s.title), sessionToText(s.id === session.id ? session : s));
    },
    remove(s) {
      if (!confirm(`「${s.title}」を削除しますか?元に戻せません`)) return;
      deleteSession(s.id);
      if (s.id === session.id) showSession(newSession());
      refreshHistory();
    },
  });
}

byId('history-btn').addEventListener('click', () => {
  persist();
  refreshHistory();
  historyDialog.showModal();
});
byId('history-close').addEventListener('click', () => historyDialog.close());

refreshAvailability();
