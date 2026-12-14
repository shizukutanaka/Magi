'use strict';

// Node wrapper so npm scripts can invoke the Python backend builder portably.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const script = path.join(__dirname, 'build_backend.py');
const candidates = process.platform === 'win32'
  ? [
    { command: 'py', prefix: ['-3'] },
    { command: 'python', prefix: [] },
  ]
  : [
    { command: 'python3', prefix: [] },
    { command: 'python', prefix: [] },
  ];

for (const candidate of candidates) {
  const result = spawnSync(candidate.command, [...candidate.prefix, script, ...process.argv.slice(2)], {
    stdio: 'inherit',
  });
  if (!result.error) {
    process.exit(result.status === null ? 1 : result.status);
  }
  if (result.error.code !== 'ENOENT') {
    console.error(result.error.message);
    process.exit(1);
  }
}

console.error('Python 3 is required to build the bundled backend executable.');
process.exit(1);
