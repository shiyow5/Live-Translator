import { test, expect, type Page } from '@playwright/test';

// 音声認識と Chrome 内蔵翻訳を差し替え、テストから文を流し込めるようにする
async function stubBrowserApis(page: Page, { chrome = true } = {}) {
  await page.addInitScript((chromeOk) => {
    class FakeRec {
      lang = ''; continuous = false; interimResults = false;
      onresult: any = null; onerror: any = null; onend: any = null;
      constructor() { (window as any).__rec = this; }
      start() {}
      stop() {}
      emit(text: string, isFinal: boolean) {
        const r = Object.assign([{ transcript: text }], { isFinal });
        this.onresult?.({ resultIndex: 0, results: [r] });
      }
    }
    (window as any).SpeechRecognition = FakeRec;
    if (!chromeOk) {
      // テスト用 Chromium にある本物の Translator を隠す
      Object.defineProperty(window, 'Translator', { value: undefined, configurable: true });
    } else {
      (window as any).Translator = {
        availability: async () => 'available',
        create: async () => ({ translate: async (t: string) => '訳:' + t }),
      };
    }
  }, chrome);
}
const say = (page: Page, text: string, final = true) =>
  page.evaluate(([t, f]) => (window as any).__rec.emit(t, f), [text, final] as const);

test('Chrome 内蔵翻訳で文字起こし・翻訳・強調・使用中の翻訳の表示ができる', async ({ page }) => {
  const csp: string[] = [];
  page.on('console', (m) => m.text().includes('Content Security Policy') && csp.push(m.text()));
  await stubBrowserApis(page);
  await page.goto('/');
  await page.getByRole('button', { name: '● 開始' }).click();
  await expect(page.locator('#engine-badge')).toHaveText('翻訳: Chrome内蔵翻訳(端末内・無料)');
  await expect(page.locator('#kw-badge')).toContainText('規則');

  await say(page, 'the lecture is about', false);
  await expect(page.locator('#en .interim')).toHaveText('the lecture is about');
  await say(page, 'today we study thermodynamics and the CPU');
  await expect(page.locator('#ja p').first()).toHaveText('訳:today we study thermodynamics and the CPU');
  await expect(page.locator('#en mark')).toHaveText(['thermodynamics', 'CPU']);
  await expect(page.locator('#en .interim')).toHaveText('');
  expect(csp).toEqual([]);
});

test('Chrome 内蔵翻訳が無ければ MyMemory を使い、その名前を表示する', async ({ page }) => {
  await stubBrowserApis(page, { chrome: false });
  await page.route('https://api.mymemory.translated.net/**', (r) =>
    r.fulfill({ json: { responseStatus: 200, responseData: { translatedText: 'こんにちは' } } }));
  await page.goto('/');
  await page.getByRole('button', { name: '● 開始' }).click();
  await expect(page.locator('#engine-badge')).toContainText('MyMemory');
  await say(page, 'hello everyone');
  await expect(page.locator('#ja p').first()).toHaveText('こんにちは');
});

test('Gemini モードではキーをヘッダで送り、訳と両側のキーワードを強調する', async ({ page }) => {
  await stubBrowserApis(page);
  let headerKey = '';
  let url = '';
  await page.route('https://generativelanguage.googleapis.com/**', (r) => {
    headerKey = r.request().headers()['x-goog-api-key'];
    url = r.request().url();
    const chunks = ['エントロピーは', '常に増える\n===KEYWORDS===\nentropy | エントロピー\n'];
    const body = chunks.map((text) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] })}\n\n`).join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /設定/ }).click();
  await page.getByRole('radio', { name: /Gemini/ }).check();
  await page.getByLabel('Gemini APIキー').fill('TEST-KEY');
  await page.getByRole('button', { name: '保存' }).click();
  await page.getByRole('button', { name: '● 開始' }).click();
  await expect(page.locator('#engine-badge')).toContainText('Gemini');
  await say(page, 'entropy always increases');
  await expect(page.locator('#ja mark')).toHaveText('エントロピー');
  await expect(page.locator('#en mark')).toHaveText('entropy');
  await expect(page.locator('#ja p').first()).toHaveText('エントロピーは常に増える');
  // 一度選ばれた重要語は、次の文でも用語集から自動で強調される
  await say(page, 'we can measure entropy');
  await expect(page.locator('#en p').nth(1).locator('mark')).toHaveText('entropy');
  expect(headerKey).toBe('TEST-KEY');
  expect(url).not.toContain('TEST-KEY');
  // 既定ではキーを端末に残さない
  expect(await page.evaluate(() => localStorage.getItem('rt.apiKey'))).toBeNull();
});

test('自動スクロールは末尾で追従し、上に戻すと止まって「最新へ」が出る', async ({ page }) => {
  await stubBrowserApis(page);
  await page.goto('/');
  await page.getByRole('button', { name: '● 開始' }).click();
  for (let i = 0; i < 40; i++) await say(page, `sentence number ${i} about something`);
  const atBottom = () => page.locator('#en').evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 40);
  await expect.poll(atBottom).toBe(true);
  await page.locator('#en').evaluate((el) => el.scrollTo(0, 0));
  await expect(page.locator('.jump[data-for="en"]')).toBeVisible();
  await say(page, 'one more sentence');
  expect(await page.locator('#en').evaluate((el) => el.scrollTop)).toBe(0);
  await page.locator('.jump[data-for="en"]').click();
  await expect.poll(atBottom).toBe(true);
});

test('新規で画面が空になり、履歴から開く・名前変更・保存・削除ができる', async ({ page }) => {
  await stubBrowserApis(page);
  await page.goto('/');
  await page.getByRole('button', { name: '● 開始' }).click();
  await say(page, 'first lecture sentence');
  await expect(page.locator('#ja p')).toHaveCount(1);

  await page.getByRole('button', { name: /新規/ }).click();
  await expect(page.locator('#en p:not(.interim)')).toHaveCount(0);
  await expect(page.locator('#ja p')).toHaveCount(0);
  // 録音は続いていて、新しい文は新しいセッションに入る
  await say(page, 'second lecture sentence');
  await expect(page.locator('#ja p')).toHaveText(['訳:second lecture sentence']);

  // 再読み込みしても履歴は残る
  await page.reload();
  await page.getByRole('button', { name: '履歴' }).click();
  const items = page.locator('#history-list li');
  await expect(items).toHaveCount(2);

  page.once('dialog', (d) => d.accept('熱力学 第1回'));
  await items.nth(1).getByRole('button', { name: '名前を変更' }).click();
  await expect(page.locator('#history-list .history-title')).toContainText(['熱力学 第1回']);

  const download = page.waitForEvent('download');
  await page.locator('#history-list li', { hasText: '熱力学 第1回' }).getByRole('button', { name: 'テキストで保存' }).click();
  expect((await download).suggestedFilename()).toBe('熱力学 第1回.txt');

  await page.locator('#history-list li', { hasText: '熱力学 第1回' }).getByRole('button', { name: '開く' }).click();
  await expect(page.locator('#en p:not(.interim)')).toHaveText(['first lecture sentence']);
  await expect(page.locator('#ja p')).toHaveText(['訳:first lecture sentence']);

  await page.getByRole('button', { name: '履歴' }).click();
  page.once('dialog', (d) => d.accept());
  await page.locator('#history-list li', { hasText: '熱力学 第1回' }).getByRole('button', { name: '削除' }).click();
  await expect(page.locator('#history-list li')).toHaveCount(1);
  await expect(page.locator('#en p:not(.interim)')).toHaveCount(0);
});

test('スマホは上下、PC は左右に並ぶ', async ({ page, isMobile }) => {
  await stubBrowserApis(page);
  await page.goto('/');
  const en = (await page.locator('#en').boundingBox())!;
  const ja = (await page.locator('#ja').boundingBox())!;
  if (isMobile) expect(ja.y).toBeGreaterThan(en.y + en.height - 1);
  else expect(ja.x).toBeGreaterThan(en.x + en.width - 1);
});
