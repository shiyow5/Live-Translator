import { defineConfig, type Plugin } from 'vitest/config';

// GitHub Pages ではヘッダを設定できないので、本番ビルドの HTML にだけ CSP を meta で入れる(開発時は HMR が inline script と ws を使うため外す)
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com https://api.mymemory.translated.net",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const csp: Plugin = {
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
};

export default defineConfig({
  base: './',
  plugins: [csp],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    coverage: { include: ['src/**/*.ts'], exclude: ['src/main.ts'], thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 } },
  },
});
