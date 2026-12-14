'use strict';

const { execFile, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const policy = require('./policy');

const PARENT_PID_ENV = 'MAGI_PARENT_PID';
const BACKEND_EXE_STEM = 'magi-backend';
const PREFERRED_PORT = 8000;
const START_TIMEOUT_MS = 20000;
const STOP_TIMEOUT_MS = 4000;
const OUTPUT_TAIL_BYTES = 64 * 1024;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function executableName(platform = process.platform) {
  return platform === 'win32' ? `${BACKEND_EXE_STEM}.exe` : BACKEND_EXE_STEM;
}

function backendExecutablePath({
  env = process.env,
  isPackaged = false,
  resourcesPath = process.resourcesPath,
  desktopDir = __dirname,
  platform = process.platform,
} = {}) {
  if (env.MAGI_BACKEND_BIN) return path.resolve(env.MAGI_BACKEND_BIN);
  const name = executableName(platform);
  if (isPackaged) return path.join(resourcesPath, 'backend', name);
  return path.join(desktopDir, 'resources', 'backend', name);
}

function backendEnv(baseEnv = process.env, parentPid = process.pid) {
  return { ...baseEnv, [PARENT_PID_ENV]: String(parentPid) };
}

function assertExecutable(executable, platform = process.platform) {
  const mode = platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK;
  fs.accessSync(executable, mode);
}

function listenOnce(port, netModule = net) {
  return new Promise((resolve, reject) => {
    const server = netModule.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address && typeof address === 'object' ? address.port : null));
    });
  });
}

async function canBind(port, netModule = net) {
  try {
    return (await listenOnce(port, netModule)) === port;
  } catch {
    return false;
  }
}

async function allocatePort(netModule = net) {
  const port = await listenOnce(0, netModule);
  if (!port) throw new Error('空きポートを確保できませんでした。');
  return port;
}

// 8000 は従来の localhost 配布と同じで、共有URLと履歴のオリジンを再起動後も
// 安定させやすい。占有済みの場合だけ OS の空きポートへ退避する。
async function choosePort({ preferredPort = PREFERRED_PORT, netModule = net } = {}) {
  if (await canBind(preferredPort, netModule)) return preferredPort;
  return allocatePort(netModule);
}

function collectOutput(child) {
  let output = '';
  const append = (chunk) => {
    output = `${output}${chunk.toString()}`.slice(-OUTPUT_TAIL_BYTES);
  };
  if (child.stdout) child.stdout.on('data', append);
  if (child.stderr) child.stderr.on('data', append);
  return () => output.trim();
}

function childExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child, timeoutMs) {
  if (childExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    child.once('exit', () => finish(true));
  });
}

function signalProcessTree(child, signal, killImpl = process.kill) {
  if (!child || typeof child.pid !== 'number') return;
  try {
    // detached:true で作ったプロセスグループ全体を止める。PyInstaller onefile は
    // 起動用プロセスの内側に Python 本体の子プロセスを持つため、先頭だけでは足りない。
    killImpl(-child.pid, signal);
  } catch {
    try {
      killImpl(child.pid, signal);
    } catch {
      // すでに終了している場合は何もしない
    }
  }
}

function runTaskkill(execFileImpl, pid, extraArgs = []) {
  return new Promise((resolve) => {
    execFileImpl('taskkill', ['/pid', String(pid), '/T', '/F', ...extraArgs], () => resolve());
  });
}

async function terminateProcessTree(child, {
  platform = process.platform,
  timeoutMs = STOP_TIMEOUT_MS,
  killImpl = process.kill,
  execFileImpl = execFile,
} = {}) {
  if (!child || childExited(child) || typeof child.pid !== 'number') return true;
  if (platform === 'win32') {
    await runTaskkill(execFileImpl, child.pid);
    return waitForExit(child, Math.min(timeoutMs, 1000));
  }

  signalProcessTree(child, 'SIGTERM', killImpl);
  if (await waitForExit(child, timeoutMs)) return true;
  signalProcessTree(child, 'SIGKILL', killImpl);
  return waitForExit(child, Math.min(timeoutMs, 1000));
}

function terminateProcessTreeSync(child, {
  platform = process.platform,
  killImpl = process.kill,
  spawnSyncImpl = spawnSync,
} = {}) {
  if (!child || childExited(child) || typeof child.pid !== 'number') return;
  if (platform === 'win32') {
    spawnSyncImpl('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  signalProcessTree(child, 'SIGTERM', killImpl);
}

async function waitForBackend(origin, child, getOutput, {
  timeoutMs = START_TIMEOUT_MS,
  fetchImpl = fetch,
  checkHealthImpl = policy.checkHealth,
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastReason = '応答がありませんでした。';
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });

  while (Date.now() < deadline) {
    if (spawnError) {
      throw new Error(`内蔵バックエンドを起動できませんでした（${spawnError.message}）。`);
    }
    if (childExited(child)) {
      const detail = getOutput();
      const status = child.signalCode || `exit ${child.exitCode}`;
      throw new Error(`内蔵バックエンドが起動直後に終了しました（${status}）。${detail ? `\n${detail}` : ''}`);
    }
    const health = await checkHealthImpl(origin, fetchImpl);
    if (health.ok) return;
    lastReason = health.reason;
    await delay(100);
  }
  const detail = getOutput();
  throw new Error(`内蔵バックエンドの /health 確認がタイムアウトしました。${lastReason}${detail ? `\n${detail}` : ''}`);
}

function createBackendHandle(child, port, origin, terminateOptions) {
  let stopped = false;
  let stopPromise = null;
  const handle = {
    child,
    port,
    origin,
    isStopped: () => stopped || childExited(child),
    stop: () => {
      if (!stopPromise) {
        stopPromise = terminateProcessTree(child, terminateOptions).then(() => {
          stopped = true;
        });
      }
      return stopPromise;
    },
    terminateSync: () => {
      if (!handle.isStopped()) terminateProcessTreeSync(child, terminateOptions);
    },
  };
  return handle;
}

async function startBackend({
  executable = backendExecutablePath(),
  env = process.env,
  parentPid = process.pid,
  platform = process.platform,
  spawnImpl = spawn,
  fetchImpl = fetch,
  netModule = net,
  preferredPort = PREFERRED_PORT,
  startTimeoutMs = START_TIMEOUT_MS,
  terminateOptions = {},
} = {}) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const port = await choosePort({ preferredPort, netModule });
    let child = null;
    try {
      assertExecutable(executable, platform);
      child = spawnImpl(executable, ['--port', String(port)], {
        cwd: path.dirname(executable),
        env: backendEnv(env, parentPid),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: platform !== 'win32',
      });
      const getOutput = collectOutput(child);
      const origin = `http://127.0.0.1:${port}`;
      await waitForBackend(origin, child, getOutput, { timeoutMs: startTimeoutMs, fetchImpl });
      return createBackendHandle(child, port, origin, { platform, ...terminateOptions });
    } catch (error) {
      if (child) await terminateProcessTree(child, { platform, ...terminateOptions });
      lastError = error;
      const text = error && error.message ? error.message : String(error);
      if (!/address already in use|EADDRINUSE|ポート.*使用/i.test(text)) break;
    }
  }
  throw lastError || new Error('内蔵バックエンドを起動できませんでした。');
}

module.exports = {
  PARENT_PID_ENV,
  PREFERRED_PORT,
  START_TIMEOUT_MS,
  STOP_TIMEOUT_MS,
  executableName,
  backendExecutablePath,
  backendEnv,
  allocatePort,
  canBind,
  choosePort,
  waitForExit,
  terminateProcessTree,
  terminateProcessTreeSync,
  startBackend,
};
