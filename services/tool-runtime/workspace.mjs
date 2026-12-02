import { constants as fsConstants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_LIST_ITEMS = 200;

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

export async function createWorkspaceTools(options = {}) {
  if (typeof options.rootDir !== 'string' || !options.rootDir) throw new TypeError('A workspace root directory is required.');
  const root = await realpath(resolve(options.rootDir));
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('Workspace root must be a real directory.');

  return [
    {
      name: 'workspace.list',
      description: 'List names of files and directories inside the AFA workspace.',
      permission: 'read',
      schema: { type: 'object', properties: { path: { type: 'string', maxLength: 512 } }, required: [], additionalProperties: false },
      approvalSummary: ({ path }) => 'List workspace directory: ' + (path || '/'),
      approvalSummary: ({ path }) => 'Read workspace file: ' + path,
      handler: async ({ path }) => {
        const target = await inspectPath(root, path, { allowRoot: true });
        const stat = await lstat(target);
        if (!stat.isDirectory()) throw new Error('Workspace target is not a directory.');
        const entries = await readdir(target, { withFileTypes: true });
        return entries.filter(entry => !entry.isSymbolicLink()).map(entry => entry.name).sort().slice(0, MAX_LIST_ITEMS);
      }
    },
    {
      name: 'workspace.read',
      description: 'Read a bounded UTF-8 text file from the AFA workspace.',
      permission: 'read',
      schema: { type: 'object', properties: { path: { type: 'string', minLength: 1, maxLength: 512 } }, required: ['path'], additionalProperties: false },
      handler: async ({ path }) => {
        const target = await inspectPath(root, path);
        const handle = await open(target, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error('Workspace file is not a bounded regular file.');
          return await handle.readFile({ encoding: 'utf8' });
        } finally {
          await handle.close();
        }
      }
    },
    {
      name: 'workspace.write',
      description: 'Write a bounded UTF-8 text file inside the AFA workspace; explicit approval is required.',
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
      handler: async ({ path, content }) => {
        if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) throw new Error('Workspace file exceeds the size limit.');
        const target = await inspectPath(root, path, { allowMissingLeaf: true });
        const parent = await realpath(dirname(target));
        const rel = relative(root, parent);
        if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error('Workspace parent escapes the workspace.');
        const parentStat = await lstat(parent);
        if (!parentStat.isDirectory()) throw new Error('Workspace parent is not a directory.');
        const handle = await open(target, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | (fsConstants.O_NOFOLLOW || 0), 0o600);
        try {
          const stat = await handle.stat();
          if (!stat.isFile()) throw new Error('Workspace target is not a regular file.');
          await handle.writeFile(content, { encoding: 'utf8' });
        } finally {
          await handle.close();
        }
        return { path, bytes: Buffer.byteLength(content, 'utf8') };
      }
    }
  ];
}
