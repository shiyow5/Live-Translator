import { describe, it, expect, beforeEach } from 'vitest';
import { loadSettings, saveSettings, DEFAULT_SETTINGS, isValidModel } from '../src/settings';

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });

describe('settings', () => {
  it('何も無ければ既定値(無料モード)', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.mode).toBe('free');
  });
  it('既定ではキーを sessionStorage にだけ置く', () => {
    saveSettings({ ...DEFAULT_SETTINGS, mode: 'gemini', apiKey: 'k1' });
    expect(localStorage.getItem('rt.apiKey')).toBeNull();
    expect(sessionStorage.getItem('rt.apiKey')).toBe('k1');
    expect(loadSettings().apiKey).toBe('k1');
  });
  it('「この端末に保存」のときだけ localStorage に置き、外すと消す', () => {
    saveSettings({ ...DEFAULT_SETTINGS, apiKey: 'k2', rememberKey: true });
    expect(localStorage.getItem('rt.apiKey')).toBe('k2');
    saveSettings({ ...DEFAULT_SETTINGS, apiKey: 'k2', rememberKey: false });
    expect(localStorage.getItem('rt.apiKey')).toBeNull();
  });
  it('壊れた保存値は既定値に戻す', () => {
    localStorage.setItem('rt.settings', '{broken');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    localStorage.setItem('rt.settings', JSON.stringify({ mode: 'evil', model: '../x' }));
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
  it('文字起こしの方式を保存して読み戻す。知らない値は browser に戻す', () => {
    expect(DEFAULT_SETTINGS.asr).toBe('browser');
    saveSettings({ ...DEFAULT_SETTINGS, asr: 'live' });
    expect(loadSettings().asr).toBe('live');
    localStorage.setItem('rt.settings', JSON.stringify({ asr: 'cloud' }));
    expect(loadSettings().asr).toBe('browser');
  });
  it('モデル名は英数字と . - だけ許す', () => {
    expect(isValidModel('gemini-3.1-flash-lite')).toBe(true);
    expect(isValidModel('../../v1/files')).toBe(false);
    expect(isValidModel('a:generateContent?x')).toBe(false);
  });
});
