'use strict';

// Magi デスクトップ版: 同梱したバックエンドを loopback で起動し、専用ウィンドウで開く。
const { app, BrowserWindow, Menu, protocol, session, shell } = require('electron');
const backend = require('./backend-process');
const policy = require('./policy');
const pages = require('./launcher-page');

let mainWindow = null;
let serverOrigin = null;
let backendHandle = null;
let backendStopPromise = null;
let readyToQuit = false;
let shutdownRequested = false;
let lastReason = '';

protocol.registerSchemesAsPrivileged([
  { scheme: policy.LAUNCHER_SCHEME, privileges: { standard: true, secure: true } },
]);
app.enableSandbox();

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': pages.PAGE_CSP,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}

function showLauncherPage(pathname) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(`${policy.LAUNCHER_ORIGIN}${pathname}`);
  }
}

async function handleLauncherRequest(request) {
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/starting':
      return htmlResponse(pages.renderStartingPage());
    case '/offline':
      return htmlResponse(pages.renderOfflinePage({ reason: lastReason || '理由は不明です。' }));
    default:
      return htmlResponse(pages.renderOfflinePage({ reason: '指定された起動画面はありません。' }), 404);
  }
}

function originOf(value) {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function isServerClipboardWrite(permission, requestingUrl) {
  return permission === 'clipboard-sanitized-write' && serverOrigin !== null && originOf(requestingUrl) === serverOrigin;
}

function hardenSession(ses) {
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(isServerClipboardWrite(permission, details.requestingUrl));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
    isServerClipboardWrite(permission, requestingOrigin));
}

function hardenWebContents(contents) {
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (policy.classifyNewWindow(url) === 'external') shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event) => {
    const decision = policy.classifyNavigation(event.url, serverOrigin);
    if (decision === 'allow') return;
    event.preventDefault();
    if (decision === 'external') shell.openExternal(event.url);
  });
  contents.on('will-frame-navigate', (event) => {
    if (event.isMainFrame) return;
    if (policy.classifyNavigation(event.url, serverOrigin) !== 'allow') event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    if (policy.classifyNavigation(event.url, serverOrigin) === 'allow') return;
    event.preventDefault();
    if (event.isMainFrame) {
      lastReason = `アプリ内サーバー以外（${event.url}）へのリダイレクトを遮断しました。`;
      showLauncherPage('/offline');
    }
  });
  contents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    // -3 (ERR_ABORTED) は遷移の取り消しで、失敗ではない
    if (!isMainFrame || errorCode === -3 || originOf(validatedURL) !== serverOrigin) return;
    lastReason = `ページを読み込めませんでした（${errorDescription}）。内蔵バックエンドが停止した可能性があります。`;
    showLauncherPage('/offline');
  });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'アプリ',
      submenu: [
        { role: 'reload', label: '再読み込み' },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit', label: '終了' }]),
      ],
    },
    { role: 'editMenu' },
    {
      label: '表示',
      submenu: [
        { type: 'separator' },
        { role: 'resetZoom', label: '実際のサイズ' },
        { role: 'zoomIn', label: '拡大' },
        { role: 'zoomOut', label: '縮小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'フルスクリーン' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 820,
    title: 'Magi',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadURL(`${policy.LAUNCHER_ORIGIN}/starting`);
}

function watchBackendExit(handle) {
  handle.child.once('exit', (code, signal) => {
    if (shutdownRequested) return;
    lastReason = `内蔵バックエンドが予告なく終了しました（${signal || `exit ${code}`}）。Magi を再起動してください。`;
    serverOrigin = null;
    showLauncherPage('/offline');
  });
}

function stopBackend() {
  if (!backendHandle) return Promise.resolve();
  shutdownRequested = true;
  if (!backendStopPromise) {
    backendStopPromise = backendHandle.stop().catch((error) => {
      console.error(`failed to stop bundled backend: ${error && error.message ? error.message : error}`);
    });
  }
  return backendStopPromise;
}

async function startBundledBackend() {
  backendHandle = await backend.startBackend({
    executable: backend.backendExecutablePath({ isPackaged: app.isPackaged }),
  });
  serverOrigin = backendHandle.origin;
  watchBackendExit(backendHandle);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.loadURL(`${serverOrigin}/`);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));
  app.whenReady().then(async () => {
    hardenSession(session.defaultSession);
    protocol.handle(policy.LAUNCHER_SCHEME, handleLauncherRequest);
    buildMenu();
    createWindow();
    try {
      await startBundledBackend();
    } catch (error) {
      lastReason = error && error.message ? error.message : String(error);
      showLauncherPage('/offline');
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      if (backendHandle && !backendHandle.isStopped() && mainWindow) mainWindow.loadURL(`${serverOrigin}/`);
    });
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', (event) => {
    if (!backendHandle || backendHandle.isStopped() || readyToQuit) return;
    event.preventDefault();
    void stopBackend().finally(() => {
      readyToQuit = true;
      app.quit();
    });
  });
}

// 終了イベントを取りこぼしてもバックエンドを残さない。SIGKILL などでこのプロセスが
// 即死した場合は、バックエンド側の親プロセス watchdog が最後の砦になる。
process.on('exit', () => {
  if (backendHandle) backendHandle.terminateSync();
});
for (const [signal, exitCode] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.once(signal, () => {
    if (backendHandle) backendHandle.terminateSync();
    process.exit(exitCode);
  });
}
