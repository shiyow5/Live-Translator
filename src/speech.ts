// Web Speech API の最小限の型(lib.dom に無いブラウザ差分を吸収する)
type RecResult = ArrayLike<{ transcript: string }> & { isFinal: boolean };
type RecEvent = { resultIndex: number; results: ArrayLike<RecResult> };
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  phrases?: unknown[];
  start(): void;
  stop(): void;
}
export type RecognitionCtor = new () => RecognitionLike;
/** Chrome 142+ の文脈バイアス用。boost は 0〜10 */
export type PhraseCtor = new (phrase: string, boost?: number) => unknown;
const PHRASE_BOOST = 3;

const getPhraseCtor = () => (globalThis as { SpeechRecognitionPhrase?: PhraseCtor }).SpeechRecognitionPhrase;

type Handlers = { onFinal(text: string): void; onInterim(text: string): void; onError(message: string): void };

export function getRecognitionCtor(): RecognitionCtor | undefined {
  const w = globalThis as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const FATAL: Record<string, string> = {
  'not-allowed': 'マイクの使用が許可されていません。ブラウザの設定でマイクを許可してください',
  'service-not-allowed': 'このブラウザでは音声認識が許可されていません',
  'audio-capture': 'マイクが見つかりません',
};

export function createRecognizer(
  h: Handlers,
  Ctor: RecognitionCtor | undefined = getRecognitionCtor(),
  Phrase: PhraseCtor | undefined = getPhraseCtor(),
) {
  if (!Ctor) throw new Error('このブラウザは音声認識に対応していません。Chrome、Edge、Safari を使ってください');
  const rec = new Ctor();
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = true;
  let running = false;
  /** 確定されていない途中経過。認識が止まったら確定文として救い出す */
  let lastInterim = '';
  let phrasesOk = !!Phrase && 'phrases' in rec;

  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const t = r[0].transcript;
      if (r.isFinal) {
        if (t.trim()) h.onFinal(t.trim());
      } else {
        interim += t;
      }
    }
    lastInterim = interim.trim();
    h.onInterim(lastInterim);
  };
  rec.onerror = (e) => {
    // サーバー側の認識が用語の指定に対応していないときは、指定だけやめて認識は続ける(onend で再開する)
    if (e.error === 'phrases-not-supported') {
      phrasesOk = false;
      rec.phrases = [];
      return;
    }
    // no-speech や network などは onend の自動再開に任せる
    if (FATAL[e.error]) {
      running = false;
      h.onError(FATAL[e.error]);
    }
  };
  // ブラウザは無音が続くと認識を止めるので、講義の間は再開し続ける
  rec.onend = () => {
    // 長い発話は確定されないまま打ち切られることがあるので、残っていた途中経過を確定文として渡す
    if (lastInterim) {
      const t = lastInterim;
      lastInterim = '';
      h.onFinal(t);
    }
    if (!running) return;
    try {
      rec.start();
    } catch {
      running = false;
      h.onError('音声認識を再開できませんでした。もう一度「開始」を押してください');
    }
  };

  return {
    start() {
      running = true;
      rec.start();
    },
    stop() {
      running = false;
      rec.stop();
    },
    /** 聞き取りやすくする語を渡す。対応していなければ false */
    setPhrases(terms: string[]): boolean {
      if (!phrasesOk || !Phrase) return false;
      try {
        rec.phrases = terms.map((t) => new Phrase(t, PHRASE_BOOST));
        return true;
      } catch {
        phrasesOk = false;
        return false;
      }
    },
  };
}
