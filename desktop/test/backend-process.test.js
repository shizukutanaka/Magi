'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const path = require('node:path');
const backend = require('../backend-process');

function fakeChild(pid = 12345) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  return child;
}

test('backendExecutablePath は開発時・同梱時・環境変数の場所を解決する', () => {
  assert.equal(backend.executableName('linux'), 'magi-backend');
  assert.equal(backend.executableName('win32'), 'magi-backend.exe');
  assert.equal(
    backend.backendExecutablePath({ desktopDir: '/repo/desktop', platform: 'linux', env: {} }),
    '/repo/desktop/resources/backend/magi-backend',
  );
  assert.equal(
    backend.backendExecutablePath({ isPackaged: true, resourcesPath: '/opt/Magi/resources', platform: 'win32', env: {} }),
    path.join('/opt/Magi/resources', 'backend', 'magi-backend.exe'),
  );
  assert.equal(
    backend.backendExecutablePath({ env: { MAGI_BACKEND_BIN: '/tmp/custom-backend' } }),
    '/tmp/custom-backend',
  );
});

test('backendEnv は親 PID を引き継ぎ元環境を壊さない', () => {
  const base = { KEEP: 'yes', [backend.PARENT_PID_ENV]: 'old' };
  const env = backend.backendEnv(base, 4321);
  assert.equal(env.KEEP, 'yes');
  assert.equal(env[backend.PARENT_PID_ENV], '4321');
  assert.equal(base[backend.PARENT_PID_ENV], 'old');
});

test('choosePort は従来互換の優先ポートが空いていればそれを返す', async () => {
  const preferredPort = await backend.allocatePort();
  assert.equal(await backend.choosePort({ preferredPort }), preferredPort);
});

test('choosePort は優先ポートが占有されていれば OS の空きポートへ退避する', async () => {
  const blocker = net.createServer();
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(0, '127.0.0.1', resolve);
  });
  const occupied = blocker.address().port;
  try {
    assert.equal(await backend.canBind(occupied), false);
    const chosen = await backend.choosePort({ preferredPort: occupied });
    assert.notEqual(chosen, occupied);
    assert.ok(chosen > 0);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('startBackend は実行ファイルへポートと親 PID を渡し、health 成功後に handle を返す', async () => {
  const child = fakeChild(23456);
  let spawned = null;
  const handle = await backend.startBackend({
    executable: '/bin/true',
    platform: 'linux',
    env: { KEEP: 'yes' },
    parentPid: 4321,
    preferredPort: 0,
    spawnImpl: (file, args, options) => {
      spawned = { file, args, options };
      return child;
    },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ status: 'ok' }) }),
  });
  assert.equal(spawned.file, '/bin/true');
  assert.deepEqual(spawned.args, ['--port', String(handle.port)]);
  assert.equal(spawned.options.env.KEEP, 'yes');
  assert.equal(spawned.options.env[backend.PARENT_PID_ENV], '4321');
  assert.equal(spawned.options.detached, true);
  assert.equal(handle.origin, `http://127.0.0.1:${handle.port}`);
  assert.equal(handle.child, child);
});

test('startBackend は起動直後の終了をstderr付きで報告する', async () => {
  const child = fakeChild(23457);
  await assert.rejects(
    backend.startBackend({
      executable: '/bin/true',
      platform: 'linux',
      preferredPort: 0,
      spawnImpl: () => {
        queueMicrotask(() => {
          child.stderr.emit('data', 'bind failed');
          child.exitCode = 1;
        });
        return child;
      },
      fetchImpl: async () => ({ ok: false, status: 503, json: async () => null }),
    }),
    /起動直後に終了[\s\S]*bind failed/,
  );
});

test('terminateProcessTree は POSIX でプロセスグループへ SIGTERM を送る', async () => {
  const child = fakeChild(34567);
  const calls = [];
  const stopping = backend.terminateProcessTree(child, {
    platform: 'linux',
    timeoutMs: 100,
    killImpl: (pid, signal) => { calls.push([pid, signal]); },
  });
  setImmediate(() => {
    child.exitCode = 0;
    child.emit('exit');
  });
  assert.equal(await stopping, true);
  assert.deepEqual(calls, [[-34567, 'SIGTERM']]);
});

test('terminateProcessTree は終了しなければ SIGKILL へ進む', async () => {
  const child = fakeChild(34568);
  const calls = [];
  const stopped = await backend.terminateProcessTree(child, {
    platform: 'linux',
    timeoutMs: 5,
    killImpl: (pid, signal) => { calls.push([pid, signal]); },
  });
  assert.equal(stopped, false);
  assert.deepEqual(calls, [[-34568, 'SIGTERM'], [-34568, 'SIGKILL']]);
});
