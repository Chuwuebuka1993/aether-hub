import { constants as fsConstants } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_LIST_ITEMS = 200;
const DEFAULT_WORKSPACE_BYTES = 100 * 1024 * 1024;
const DEFAULT_WORKSPACE_ENTRIES = 10_000;
const MAX_WORKSPACE_DEPTH = 16;

function pathSegments(value, allowRoot = false) {
  if (allowRoot && (value === undefined || value === '' || value === '.')) return [];
  if (typeof value !== 'string' || !value || value.includes('\\') || value.includes('\0') || isAbsolute(value)) {
    throw new Error('Workspace path is invalid.');
  }
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('Workspace path is invalid.');
  return parts;
}

async function inspectPath(root, value, { allowRoot = false, allowMissingLeaf = false } = {}) {
  const parts = pathSegments(value, allowRoot);
  let current = root;
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    try {
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) throw new Error('Symbolic links are not allowed in the workspace.');
      if (index < parts.length - 1 && !stat.isDirectory()) throw new Error('Workspace parent is not a directory.');
    } catch (error) {
      if (error.code === 'ENOENT' && allowMissingLeaf && index === parts.length - 1) break;
      throw error;
    }
  }
  const rel = relative(root, current);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('Path escapes the workspace.');
  return current;
}

async function measureUsage(root, maxEntries) {
  const pending = [{ directory: root, depth: 0 }];
  let entries = 0;
  let bytes = 0;
  while (pending.length) {
    const current = pending.pop();
    if (current.depth > MAX_WORKSPACE_DEPTH) throw new Error('Workspace directory depth limit exceeded.');
    const children = await readdir(current.directory, { withFileTypes: true });
    for (const child of children) {
      entries++;
      if (entries > maxEntries) throw new Error('Workspace entry quota exceeded.');
      const target = join(current.directory, child.name);
      const stat = await lstat(target);
      if (stat.isSymbolicLink()) throw new Error('Symbolic links are not allowed in the workspace.');
      if (stat.isDirectory()) {
        pending.push({ directory: target, depth: current.depth + 1 });
      } else if (stat.isFile()) {
        if (stat.nlink > 1) throw new Error('Hard-linked files are not allowed in the workspace.');
        bytes += stat.size;
      } else {
        throw new Error('Special files are not allowed in the workspace.');
      }
    }
  }
  return { entries, bytes };
}

export async function createWorkspaceTools(options = {}) {
  if (typeof options.rootDir !== 'string' || !options.rootDir) throw new TypeError('A workspace root directory is required.');
  const requestedRoot = resolve(options.rootDir);
  const requestedStat = await lstat(requestedRoot);
  if (requestedStat.isSymbolicLink() || !requestedStat.isDirectory()) {
    throw new Error('Workspace root must be a real directory, not a symbolic link.');
  }
  const root = await realpath(requestedRoot);
  if (root !== requestedRoot) throw new Error('Workspace root path must not contain symbolic links.');
  await chmod(root, 0o700);

  const maxTotalBytes = Math.max(1, Math.min(1024 * 1024 * 1024, Number(options.maxTotalBytes) || DEFAULT_WORKSPACE_BYTES));
  const maxEntries = Math.max(1, Math.min(100_000, Math.floor(Number(options.maxEntries) || DEFAULT_WORKSPACE_ENTRIES)));

  let writeTail = Promise.resolve();
  async function writeWorkspaceFile({ path, content }) {
        const newBytes = Buffer.byteLength(content, 'utf8');
        if (newBytes > MAX_FILE_BYTES) throw new Error('Workspace file exceeds the per-file size limit.');
        const target = await inspectPath(root, path, { allowMissingLeaf: true });
        const existing = await lstat(target).catch(error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink > 1)) {
          throw new Error('Workspace write target must be a singly-linked regular file.');
        }
        const usage = await measureUsage(root, maxEntries);
        const previousBytes = existing?.size || 0;
        if (usage.bytes - previousBytes + newBytes > maxTotalBytes) {
          throw new Error('Workspace total byte quota exceeded.');
        }
        if (!existing && usage.entries >= maxEntries) throw new Error('Workspace entry quota exceeded.');

        const parent = await realpath(dirname(target));
        const rel = relative(root, parent);
        if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
          throw new Error('Workspace parent escapes the workspace.');
        }
        const temp = join(parent, '.afa-write-' + randomUUID() + '.tmp');
        let handle;
        try {
          handle = await open(temp,
            fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW || 0),
            0o600);
          await handle.writeFile(content, { encoding: 'utf8' });
          await handle.sync();
          await handle.close();
          handle = null;
          await rename(temp, target);
        } finally {
          if (handle) await handle.close().catch(() => {});
          await unlink(temp).catch(() => {});
        }
        return { path, bytes: newBytes };
  }

  return [
    {
      name: 'workspace.list',
      description: "List files and directories inside the private AFA workspace, including each entry's type.",
      permission: 'read',
      schema: { type: 'object', properties: { path: { type: 'string', maxLength: 512 } }, required: [], additionalProperties: false },
      approvalSummary: ({ path }) => 'List workspace directory: ' + (path || '/'),
      handler: async ({ path }) => {
        const target = await inspectPath(root, path, { allowRoot: true });
        const stat = await lstat(target);
        if (!stat.isDirectory()) throw new Error('Workspace target is not a directory.');
        const entries = await readdir(target, { withFileTypes: true });
        return entries.filter(entry => entry.isDirectory() || entry.isFile()).map(entry => ({ name: entry.name, type: entry.isDirectory() ? 'directory' : 'file' })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_LIST_ITEMS);
      }
    },
    {
      name: 'workspace.read',
      description: 'Read a bounded UTF-8 text file from the private AFA workspace.',
      permission: 'read',
      schema: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 512 } }, required: ['path'], additionalProperties: false },
      handler: async ({ path }) => {
        const target = await inspectPath(root, path);
        const handle = await open(target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.nlink > 1 || stat.size > MAX_FILE_BYTES) {
            throw new Error('Workspace file is not a bounded, singly-linked regular file.');
          }
          return await handle.readFile({ encoding: 'utf8' });
        } finally {
          await handle.close();
        }
      }
    },
    {
      name: 'workspace.mkdir',
      description: 'Create a private directory inside the AFA workspace; explicit write approval is required.',
      permission: 'write',
      schema: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 512 } }, required: ['path'], additionalProperties: false },
      approvalSummary: ({ path }) => 'Create workspace directory: ' + path,
      handler: async ({ path }) => {
        const target = await inspectPath(root, path, { allowMissingLeaf: true });
        const existing = await lstat(target).catch(error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (existing) {
          if (!existing.isDirectory() || existing.isSymbolicLink()) {
            throw new Error('Workspace directory target is not a real directory.');
          }
          return { path, created: false };
        }
        const parent = await realpath(dirname(target));
        const rel = relative(root, parent);
        if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
          throw new Error('Workspace parent escapes the workspace.');
        }
        try {
          await mkdir(target, { mode: 0o700 });
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          const raced = await lstat(target);
          if (!raced.isDirectory() || raced.isSymbolicLink()) throw error;
          return { path, created: false };
        }
        const created = await lstat(target);
        if (!created.isDirectory() || created.isSymbolicLink()) {
          throw new Error('Workspace directory creation did not produce a real directory.');
        }
        await chmod(target, 0o700);
        return { path, created: true };
      }
    },
    {
      name: 'workspace.write',
      description: 'Write a bounded UTF-8 text file inside the private AFA workspace; explicit approval is required.',
      permission: 'write',
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string', minLength: 1, maxLength: 512 },
          content: { type: 'string', maxLength: MAX_FILE_BYTES }
        },
        required: ['path', 'content'],
        additionalProperties: false
      },
      approvalSummary: ({ path, content }) => 'Write workspace file: ' + path + ' (' + Buffer.byteLength(content, 'utf8') + ' bytes)',
      handler: async input => {
        const operation = writeTail.then(() => writeWorkspaceFile(input));
        writeTail = operation.catch(() => {});
        return operation;
      }
    }
  ];
}
