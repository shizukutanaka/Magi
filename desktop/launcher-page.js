'use strict';

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

const STYLE = `
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif; }
  body { margin: 0; padding: 32px; line-height: 1.6; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 1.4rem; margin: 0 0 16px; }
  h2 { font-size: 1.05rem; margin: 24px 0 8px; }
  .reason { padding: 12px 16px; border-left: 4px solid #c0392b; background: rgba(192, 57, 43, 0.08); overflow-wrap: anywhere; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .note { font-size: 0.9rem; opacity: 0.8; }
`;

function layout(title, body) {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

function renderStartingPage() {
  return layout('Magi を起動しています', `
<h1>Magi を起動しています…</h1>
<p>内蔵バックエンドをこの端末の loopback（<code>127.0.0.1</code>）で起動し、準備完了を確認しています。</p>
<p class="note">確認が終わり次第、自動で鑑定画面を開きます。</p>`);
}

function renderOfflinePage({ reason }) {
  return layout('Magi を起動できません', `
<h1>Magi を起動できませんでした</h1>
<p class="reason">${escapeHtml(reason)}</p>
<p>同梱している内蔵バックエンドの起動、またはバックエンドとの通信に失敗しました。</p>
<h2>対処方法</h2>
<ul>
  <li>Magi を完全に終了して、もう一度起動してください。</li>
  <li>セキュリティソフトがローカルプロセス間の通信を遮断していないか確認してください。</li>
  <li>繰り返し起動できない場合は、表示された理由を添えて開発元へ報告してください。</li>
</ul>
<p class="note">Magi は外部サーバーへ接続せず、占いの処理はこの端末の中だけで行います。</p>`);
}

module.exports = { PAGE_CSP, escapeHtml, renderStartingPage, renderOfflinePage };
