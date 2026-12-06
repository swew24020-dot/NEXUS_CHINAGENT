const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_FILES = 5000;
const MAX_BYTES = 512 * 1024 * 1024;
const EXCLUDED = new Set(['.git', 'node_modules']);

function safePart(part) {
  return part && part !== '.' && part !== '..' && !part.startsWith('.') && !part.includes(':') &&
    !/[<>"/\\|?*\x00-\x1f]/.test(part) && !/[. ]$/.test(part);
}

function safeRelative(relative) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes(':')) throw new Error('Invalid snapshot path');
  const parts = relative.split(/[\\/]/).filter(Boolean);
  if (parts.some(part => !safePart(part))) throw new Error('Invalid snapshot path');
  return parts.join('/');
}

async function realDirectory(root) {
  const resolved = await fs.realpath(root);
  if (!(await fs.stat(resolved)).isDirectory()) throw new Error('Project folder is unavailable');
  return resolved;
}

async function collect(root) {
  const files = [];
  const directories = [];
  let bytes = 0;
  async function visit(relative) {
    const absolute = path.join(root, relative);
    for (const entry of await fs.readdir(absolute, { withFileTypes: true })) {
      if (EXCLUDED.has(entry.name) || entry.name.startsWith('.') || !safePart(entry.name)) continue;
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const target = path.join(root, child);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        directories.push(child);
        if (directories.length + files.length < MAX_FILES) await visit(child);
        continue;
      }
      if (!entry.isFile()) continue;
      const stat = await fs.stat(target);
      bytes += stat.size;
      if (bytes > MAX_BYTES || files.length >= MAX_FILES) throw new Error('Snapshot size limit exceeded');
      files.push({ path: child, size: stat.size });
    }
  }
  await visit('');
  return { files, directories, bytes };
}

async function copyFileChecked(source, destination) {
  try {
    if ((await fs.lstat(destination)).isSymbolicLink()) throw new Error('Symbolic links are not restored');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(source, destination);
}

async function create(root, storage, id, label, now = Date.now()) {
  const project = await realDirectory(root);
  if (typeof label !== 'string' || !label.trim() || label.length > 160) throw new Error('Invalid snapshot label');
  const snapshot = path.join(storage, id);
  await fs.mkdir(snapshot, { recursive: false });
  try {
    const inventory = await collect(project);
    await fs.mkdir(path.join(snapshot, 'files'));
    for (const file of inventory.files) {
      await copyFileChecked(path.join(project, file.path), path.join(snapshot, 'files', file.path));
    }
    const manifest = { version: 1, workspace: project, label: label.trim(), created: now, ...inventory };
    await fs.writeFile(path.join(snapshot, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx' });
    return manifest;
  } catch (error) {
    await fs.rm(snapshot, { recursive: true, force: true });
    throw error;
  }
}

async function readManifest(snapshot, expectedWorkspace) {
  const manifest = JSON.parse(await fs.readFile(path.join(snapshot, 'manifest.json'), 'utf8'));
  const project = await realDirectory(expectedWorkspace);
  if (manifest.version !== 1 || manifest.workspace !== project || !Array.isArray(manifest.files)) throw new Error('Snapshot does not belong to this project');
  for (const file of manifest.files) safeRelative(file.path);
  return manifest;
}

async function restore(root, snapshot) {
  const project = await realDirectory(root);
  const manifest = await readManifest(snapshot, project);
  const expected = new Set(manifest.files.map(file => file.path));
  const expectedDirectories = new Set(manifest.directories || []);
  const current = await collect(project);
  for (const file of current.files) {
    if (!expected.has(file.path) || expectedDirectories.has(file.path)) await fs.unlink(path.join(project, file.path));
  }
  for (const directory of [...current.directories].sort((a, b) => b.length - a.length)) {
    if (!expectedDirectories.has(directory) && !expected.has(directory)) {
      await fs.rmdir(path.join(project, directory)).catch(error => {
        if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error;
      });
    }
  }
  for (const file of manifest.files) {
    await copyFileChecked(path.join(snapshot, 'files', file.path), path.join(project, file.path));
  }
  return manifest;
}

module.exports = { MAX_FILES, MAX_BYTES, safeRelative, collect, create, readManifest, restore };
