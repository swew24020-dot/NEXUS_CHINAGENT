const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { create, restore } = require('./snapshots.cjs');

test('snapshot restores visible files and keeps excluded folders', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-snapshot-'));
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-snapshot-store-'));
  t.after(async () => { await fs.rm(root, { recursive: true, force: true }); await fs.rm(storage, { recursive: true, force: true }); });
  await fs.mkdir(path.join(root, '.git')); await fs.writeFile(path.join(root, '.git', 'keep'), 'git');
  await fs.mkdir(path.join(root, 'node_modules')); await fs.writeFile(path.join(root, 'node_modules', 'keep'), 'modules');
  await fs.writeFile(path.join(root, 'main.txt'), 'before');
  const manifest = await create(root, storage, 'one', 'Before', 123);
  await fs.writeFile(path.join(root, 'main.txt'), 'after');
  await fs.writeFile(path.join(root, 'extra.txt'), 'remove me');
  await restore(root, path.join(storage, 'one'));
  assert.equal(await fs.readFile(path.join(root, 'main.txt'), 'utf8'), 'before');
  await assert.rejects(fs.stat(path.join(root, 'extra.txt')), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(root, '.git', 'keep'), 'utf8'), 'git');
  assert.equal(await fs.readFile(path.join(root, 'node_modules', 'keep'), 'utf8'), 'modules');
  assert.equal(manifest.files.length, 1);
});

test('snapshot rejects a different workspace and unsafe labels', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-snapshot-'));
  const other = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-snapshot-other-'));
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-snapshot-store-'));
  t.after(async () => { await fs.rm(root, { recursive: true, force: true }); await fs.rm(other, { recursive: true, force: true }); await fs.rm(storage, { recursive: true, force: true }); });
  await fs.writeFile(path.join(root, 'main.txt'), 'data');
  await assert.rejects(create(root, storage, 'bad', '   '));
  await create(root, storage, 'good', 'Good');
  await assert.rejects(restore(other, path.join(storage, 'good')), /does not belong/);
});
