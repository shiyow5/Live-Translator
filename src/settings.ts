export type Mode = 'free' | 'gemini';
export type Settings = {
  mode: Mode;
  model: string;
  apiKey: string;
  rememberKey: boolean;
  email: string;
  /** 文字起こしの方式。live は Gemini モードでキーがあるときだけ効く */
  asr: 'browser' | 'live';
};

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  mode: 'free',
  model: 'gemini-3.1-flash-lite',
  apiKey: '',
  rememberKey: false,
  email: '',
  asr: 'browser',
});

const SETTINGS_KEY = 'rt.settings';
const API_KEY = 'rt.apiKey';

/** URL のパスに入るので英小文字・数字・. - だけ許す */
export const isValidModel = (m: string) => /^[a-z0-9][a-z0-9.-]{0,63}$/.test(m);
export const isValidEmail = (e: string) => e === '' || (e.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));

export function loadSettings(): Settings {
  let raw: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}');
    if (parsed && typeof parsed === 'object') raw = parsed;
  } catch {
    raw = {};
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    mode: raw.mode === 'gemini' ? 'gemini' : 'free',
    model: isValidModel(str(raw.model)) ? str(raw.model) : DEFAULT_SETTINGS.model,
    apiKey: localStorage.getItem(API_KEY) ?? sessionStorage.getItem(API_KEY) ?? '',
    rememberKey: raw.rememberKey === true,
    email: isValidEmail(str(raw.email)) ? str(raw.email) : '',
    asr: raw.asr === 'live' ? 'live' : 'browser',
  };
}

/** キーは既定でタブを閉じると消える sessionStorage に置き、希望したときだけ localStorage に置く */
export function saveSettings(s: Settings): void {
  const { apiKey, ...rest } = s;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(rest));
  localStorage.removeItem(API_KEY);
  sessionStorage.removeItem(API_KEY);
  if (!apiKey) return;
  (s.rememberKey ? localStorage : sessionStorage).setItem(API_KEY, apiKey);
}
