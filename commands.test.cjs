const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { runCommand } = require('./commands.cjs');

test('safe project command returns output and exit code without inherited secrets', async () => {
  const original = process.env.NEXUS_TEST_SECRET;
  process.env.NEXUS_TEST_SECRET = 'must-not-leak';
  try {
    let output = '';
    const result = await runCommand(process.cwd(), 'Write-Output $env:NEXUS_TEST_SECRET; exit 7', new AbortController().signal, chunk => { output += chunk; }, { safe: false });
    assert.equal(result.code, 7);
    assert.doesNotMatch(output, /must-not-leak/);
    const safe = await runCommand(process.cwd(), 'Write-Output safe-command', new AbortController().signal, () => {}, { safe: true });
    assert.equal(safe.code, 0);
  } finally {
    if (original === undefined) delete process.env.NEXUS_TEST_SECRET;
    else process.env.NEXUS_TEST_SECRET = original;
  }
});

test('agent command policy blocks shell operators and parent paths', async () => {
  const signal = new AbortController().signal;
  await assert.rejects(runCommand(path.resolve('.'), 'npm test; Write-Output bad', signal, () => {}, { safe: true }), /blocked shell operator/);
  await assert.rejects(runCommand(path.resolve('.'), 'npm test ..\\other', signal, () => {}, { safe: true }), /blocked shell operator/);
});
