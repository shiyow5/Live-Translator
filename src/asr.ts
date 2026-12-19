import type { Settings } from './settings';

export type AsrKind = 'browser' | 'live';

/** 文字起こしの方式を決める。Live API は Gemini モードでキーがあるときだけ使える */
export function pickAsr(s: Settings, hasWebSpeech: boolean): AsrKind | null {
  const canLive = s.mode === 'gemini' && s.apiKey !== '';
  if (canLive && (s.asr === 'live' || !hasWebSpeech)) return 'live';
  return hasWebSpeech ? 'browser' : null;
}
