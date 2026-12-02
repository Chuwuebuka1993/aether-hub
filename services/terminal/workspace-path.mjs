export function resolveWorkspacePath(currentDirectory, requestedPath) {
  if (typeof currentDirectory !== 'string' || typeof requestedPath !== 'string') {
    throw new TypeError('Workspace paths must be strings.');
  }
  if (requestedPath.length > 512 || currentDirectory.length > 512) {
    throw new Error('Workspace path exceeds the 512-character limit.');
  }
  if (requestedPath.startsWith('/') || requestedPath.includes('\\') ||
      /[\u0000-\u001f\u007f]/.test(requestedPath)) {
    throw new Error('Use a relative path without control characters.');
  }
  if (currentDirectory !== '.' &&
      (currentDirectory.startsWith('/') || currentDirectory.includes('\\') ||
       /[\u0000-\u001f\u007f]/.test(currentDirectory) ||
       currentDirectory.split('/').some(part => !part || part === '.' || part === '..'))) {
    throw new Error('Current workspace directory is invalid.');
  }

  const parts = currentDirectory === '.' ? [] : currentDirectory.split('/');
  for (const part of requestedPath.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) throw new Error('Path cannot move above the workspace root.');
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  const resolved = parts.join('/') || '.';
  if (resolved.length > 512) throw new Error('Workspace path exceeds the 512-character limit.');
  return resolved;
}

if (typeof window !== 'undefined') {
  window.AFAWorkspacePath = Object.freeze({ resolveWorkspacePath });
}
