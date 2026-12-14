'use strict';

const LAUNCHER_SCHEME = 'magi-launcher';
const LAUNCHER_ORIGIN = `${LAUNCHER_SCHEME}://launcher`;
const HEALTH_TIMEOUT_MS = 3000;

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

// allow: そのまま遷移 / external: 既定ブラウザで開く / block: 何もしない
function classifyNavigation(target, serverOrigin) {
  const url = parseUrl(target);
  if (!url) return 'block';
  if (url.protocol === `${LAUNCHER_SCHEME}:` && url.host === 'launcher') return 'allow';
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    return serverOrigin && url.origin === serverOrigin ? 'allow' : 'external';
  }
  return 'block';
}

function classifyNewWindow(target) {
  const url = parseUrl(target);
  return url && (url.protocol === 'http:' || url.protocol === 'https:') ? 'external' : 'block';
}

function describeHealthError(error) {
  if (error && error.name === 'TimeoutError') {
    return `${HEALTH_TIMEOUT_MS / 1000} 秒以内に応答がありませんでした。`;
  }
  const code = error && error.cause && error.cause.code;
  switch (code) {
    case 'ECONNREFUSED':
      return '接続を拒否されました。内蔵バックエンドの起動が完了していない可能性があります。';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'ホスト名を解決できませんでした。';
    case 'ECONNRESET':
      return '接続が途中で切断されました。';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'ホストに到達できませんでした。';
    default:
      if (code && (code.startsWith('ERR_TLS') || code.includes('CERT'))) {
        return `TLS 証明書を検証できませんでした（${code}）。`;
      }
      return `接続に失敗しました（${code || (error && error.message) || '不明なエラー'}）。`;
  }
}

// /health が {"status":"ok"} を返すことを確かめる。失敗時は理由を日本語で返す。
async function checkHealth(origin, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(`${origin}/health`, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, reason: describeHealthError(error) };
  }
  if (!response.ok) {
    return { ok: false, reason: `/health が HTTP ${response.status} を返しました。` };
  }
  let body;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!body || body.status !== 'ok') {
    return { ok: false, reason: '/health の応答が Magi のものではありません。' };
  }
  return { ok: true };
}

module.exports = {
  LAUNCHER_SCHEME,
  LAUNCHER_ORIGIN,
  HEALTH_TIMEOUT_MS,
  classifyNavigation,
  classifyNewWindow,
  describeHealthError,
  checkHealth,
};
