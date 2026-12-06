const fs = require('node:fs/promises');
const path = require('node:path');

async function resolve(root, relative, create = false) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes(':') ||
      relative.split(/[\\/]/).some(part => part === '..' || /^\.|[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new Error('Недопустимый путь');
  }
  if (!root || !path.isAbsolute(root)) throw new Error('Open a workspace first');
  let current = await fs.realpath(root);
  const parts = relative.split(/[\\/]/).filter(Boolean);
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    try {
      if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('Переход по ссылке запрещён');
    } catch (error) {
      if (error.code !== 'ENOENT' || !create) throw error;
      if (index < parts.length - 1) await fs.mkdir(current, { recursive: true });
    }
  }
  return current;
}

async function list(root, relative = '') {
  return (await fs.readdir(await resolve(root, relative), { withFileTypes: true }))
    .filter(entry => !entry.name.startsWith('.') && entry.name !== 'node_modules' && !entry.isSymbolicLink())
    .slice(0, 500).map(entry => ({ name: entry.name, directory: entry.isDirectory() }));
}

async function read(root, relative) {
  const handle = await fs.open(await resolve(root, relative), 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 512_000) throw new Error('Требуется текстовый файл до 512 КБ');
    const contents = await handle.readFile();
    if (contents.includes(0)) throw new Error('Бинарный файл');
    return contents.toString('utf8');
  } finally { await handle.close(); }
}

async function write(root, relative, content, expected) {
  if (typeof content !== 'string' || Buffer.byteLength(content) > 512_000 || content.includes(String.fromCharCode(0))) {
    throw new Error('Expected UTF-8 text up to 512 KB');
  }
  const target = await resolve(root, relative, true);
  if (expected === undefined) {
    await fs.writeFile(target, content, { flag: 'wx' });
    return;
  }
  if (await read(root, relative) !== expected) throw new Error('Файл изменился. Откройте его заново.');
  const temporary = target + '.' + require('node:crypto').randomUUID() + '.tmp';
  try {
    await fs.writeFile(temporary, content, { flag: 'wx' });
    await fs.rename(temporary, target);
  } finally { await fs.rm(temporary, { force: true }); }
}

async function removeCreated(root, relative, expected) {
  const target = await resolve(root, relative);
  if (await read(root, relative) !== expected) throw new Error('The file changed. Undo was cancelled.');
  await fs.unlink(target);
}

function projectName(name) {
  if (typeof name !== 'string' || name.length === 0 || name.length > 120 ||
      name.startsWith('.') || name.trim() !== name || name.endsWith('.') ||
      /[<>:"/\\|?*\x00-\x1f]/.test(name) ||
      /^(con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?: *\.|$)/i.test(name)) {
    throw new Error('Некорректное имя папки проекта');
  }
  return name;
}

async function createProject(parent, name) {
  const folder = path.join(await fs.realpath(parent), projectName(name));
  await fs.mkdir(folder);
  return fs.realpath(folder);
}

module.exports = { resolve, list, read, write, removeCreated, createProject, projectName };
