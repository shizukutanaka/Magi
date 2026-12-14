'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../policy');
const pages = require('../launcher-page');

test('classifyNavigation は起動中の内蔵サーバーと起動画面だけを許可する', () => {
  const origin = 'http://127.0.0.1:8000';
  assert.equal(policy.classifyNavigation('http://127.0.0.1:8000/#engine=tarot', origin), 'allow');
  assert.equal(policy.classifyNavigation('magi-launcher://launcher/starting', origin), 'allow');
  assert.equal(policy.classifyNavigation('http://127.0.0.1:8001/', origin), 'external');
  assert.equal(policy.classifyNavigation('http://localhost:8000/', origin), 'external');
  assert.equal(policy.classifyNavigation('https://github.com/shizukutanaka/Magi', origin), 'external');
  assert.equal(policy.classifyNavigation('magi-launcher://other/', origin), 'block');
  assert.equal(policy.classifyNavigation('file:///etc/passwd', origin), 'block');
  assert.equal(policy.classifyNavigation('javascript:alert(1)', origin), 'block');
  assert.equal(policy.classifyNavigation('not a url', origin), 'block');
});

test('classifyNavigation はサーバー未起動の間は http(s) をアプリ内で開かない', () => {
  assert.equal(policy.classifyNavigation('http://127.0.0.1:8000/', null), 'external');
  assert.equal(policy.classifyNavigation('magi-launcher://launcher/offline', null), 'allow');
});

test('classifyNewWindow は http(s) だけを既定ブラウザへ回す', () => {
  assert.equal(policy.classifyNewWindow('https://example.com/'), 'external');
  assert.equal(policy.classifyNewWindow('http://127.0.0.1:8000/'), 'external');
  assert.equal(policy.classifyNewWindow('file:///tmp/x'), 'block');
  assert.equal(policy.classifyNewWindow('blob:http://127.0.0.1:8000/abc'), 'block');
});

const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('checkHealth は {"status":"ok"} のときだけ成功する', async () => {
  let requested;
  const ok = await policy.checkHealth('http://127.0.0.1:8000', async (url, init) => {
    requested = { url, init };
    return jsonResponse(200, { status: 'ok' });
  });
  assert.deepEqual(ok, { ok: true });
  assert.equal(requested.url, 'http://127.0.0.1:8000/health');
  assert.equal(requested.init.redirect, 'error');
  assert.ok(requested.init.signal);

  const status = await policy.checkHealth('http://x', async () => jsonResponse(503, null));
  assert.match(status.reason, /HTTP 503/);
  const other = await policy.checkHealth('http://x', async () => jsonResponse(200, { hello: 'world' }));
  assert.match(other.reason, /Magi のものではありません/);
  const notJson = await policy.checkHealth('http://x', async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } }));
  assert.equal(notJson.ok, false);
});

test('checkHealth は接続エラーの理由を説明する', async () => {
  const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  const r1 = await policy.checkHealth('http://x', async () => { throw refused; });
  assert.match(r1.reason, /内蔵バックエンド/);
  const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
  const r2 = await policy.checkHealth('http://x', async () => { throw timeout; });
  assert.match(r2.reason, /応答がありませんでした/);
  const dns = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
  assert.match((await policy.checkHealth('http://x', async () => { throw dns; })).reason, /ホスト名/);
  const tls = Object.assign(new TypeError('fetch failed'), { cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } });
  assert.match((await policy.checkHealth('http://x', async () => { throw tls; })).reason, /TLS/);
});

test('起動失敗画面は理由をエスケープし、外部サーバーではなく内蔵バックエンドの再起動を案内する', () => {
  const html = pages.renderOfflinePage({ reason: '<script>alert(1)</script>' });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('内蔵バックエンド'));
  assert.ok(html.includes('もう一度起動'));
  assert.ok(!html.includes('docker compose'));
  assert.ok(!/<script/i.test(html));
});

test('起動中画面は loopback での health 確認を説明する', () => {
  const html = pages.renderStartingPage();
  assert.ok(html.includes('127.0.0.1'));
  assert.ok(html.includes('準備完了'));
});

test('起動画面の CSP はスクリプトとフォームを許可しない', () => {
  assert.match(pages.PAGE_CSP, /default-src 'none'/);
  assert.doesNotMatch(pages.PAGE_CSP, /script-src/);
  assert.match(pages.PAGE_CSP, /form-action 'none'/);
});
