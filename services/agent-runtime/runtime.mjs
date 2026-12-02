import { randomUUID } from 'node:crypto';

const MAX_PROMPT_CHARS = 12_000;
const MAX_RESULT_CHARS = 24_000;
const MAX_EVENTS = 24;
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const TOOL_PERMISSIONS = new Set(['read', 'write', 'network', 'compute']);

function publicTask(task) {
  return {
    id: task.id,
    prompt: task.prompt,
    status: task.status,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    completedAt: task.completedAt,
    result: task.result,
    error: task.error,
    pendingApproval: task.pendingApproval ? { ...task.pendingApproval } : null,
    permissions: [...task.permissions],
    events: task.events.map(event => ({ ...event }))
  };
}



export function createAgentRuntime(options = {}) {
  const executor = options.executor;
  if (typeof executor !== 'function') throw new TypeError('Agent runtime requires an executor function.');
  const toolRegistry = options.toolRegistry || null;
  if (toolRegistry && (typeof toolRegistry.preview !== 'function' || typeof toolRegistry.invoke !== 'function')) {
    throw new TypeError('Agent tool registry must provide preview and invoke methods.');
  }
  const allowedPermissions = [...new Set(Array.isArray(options.permissions) ? options.permissions : ['read'])];
  if (allowedPermissions.some(permission => !TOOL_PERMISSIONS.has(permission))) {
    throw new TypeError('Agent tool permissions contain an unsupported permission.');
  }
  const concurrency = Math.floor(Math.max(1, Math.min(4, Number(options.concurrency) || 1)));
  const maxTasks = Math.floor(Math.max(1, Math.min(500, Number(options.maxTasks) || 100)));
  const approvalTimeoutMs = Math.floor(Math.max(10, Math.min(15 * 60_000, Number(options.approvalTimeoutMs) || 5 * 60_000)));
  const store = options.store || null;
  if (store && (typeof store.save !== 'function' || typeof store.getAll !== 'function' || typeof store.delete !== 'function')) {
    throw new TypeError('Agent task store must provide save, getAll and delete methods.');
  }
  let storageFailure = null;
  function persist(task) {
    if (!store) return;
    try {
      store.save({
        id: task.id, ownerId: task.ownerId, prompt: task.prompt, status: task.status,
        createdAt: task.createdAt, startedAt: task.startedAt, completedAt: task.completedAt,
        updatedAt: new Date().toISOString(), result: task.result, error: task.error,
        pendingApproval: task.pendingApproval ? { ...task.pendingApproval } : null,
        permissions: [...task.permissions], events: task.events.map(event => ({ ...event }))
      });
    } catch (error) {
      storageFailure = error;
    }
  }
  function addEvent(task, type, detail) {
    task.events.push({ type, at: new Date().toISOString(), ...(detail ? { detail } : {}) });
    if (task.events.length > MAX_EVENTS) task.events.splice(0, task.events.length - MAX_EVENTS);
    persist(task);
  }
  const tasks = new Map();
  const queue = [];
  const active = new Set();
  let scheduled = false;

  if (store) {
    const recovered = store.getAll();
    for (const record of recovered) {
      if (!record || typeof record.id !== 'string' || typeof record.ownerId !== 'string' ||
          typeof record.prompt !== 'string' || !Array.isArray(record.permissions) || !Array.isArray(record.events)) {
        throw new Error('Durable task database contains an invalid record; runtime startup stopped.');
      }
      const task = {
        id: record.id, ownerId: record.ownerId, prompt: record.prompt,
        status: record.status, createdAt: record.createdAt, startedAt: record.startedAt || null,
        completedAt: record.completedAt || null, result: record.result || null, error: record.error || null,
        pendingApproval: null, permissions: [...record.permissions],
        approvalResolver: null, approvalCleanup: null, events: Array.isArray(record.events) ? record.events.slice(-MAX_EVENTS) : [],
        controller: null
      };
      if (task.status === 'queued') {
        addEvent(task, 'task.recovered', 'Queued task restored after service restart.');
        queue.push(task.id);
      } else if (!TERMINAL.has(task.status)) {
        task.status = 'failed';
        task.completedAt = new Date().toISOString();
        task.error = 'Task interrupted by service restart; it was not replayed to avoid duplicate side effects.';
        task.pendingApproval = null;
        addEvent(task, 'task.interrupted', 'In-flight work and approvals are not resumed after restart.');
      }
      tasks.set(task.id, task);
    }
    while (tasks.size > maxTasks) {
      const oldest = tasks.keys().next().value;
      tasks.delete(oldest);
      store.delete(oldest);
    }
    if (queue.length) schedule();
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(pump);
  }

  function finish(task, status, detail) {
    task.status = status;
    task.completedAt = new Date().toISOString();
    task.approvalCleanup?.();
    task.approvalCleanup = null;
    task.pendingApproval = null;
    task.approvalResolver = null;
    if (detail) addEvent(task, 'task.' + status, detail);
    else addEvent(task, 'task.' + status);
  }

  function requestTool(task, name, input) {
    if (storageFailure) throw new Error('Agent task persistence is unavailable; tool execution is paused.');
    if (!toolRegistry) throw new Error('Agent tools are not configured.');
    if (task.status !== 'running' || task.controller?.signal.aborted) throw new Error('Task cannot invoke tools in its current state.');
    if (task.pendingApproval) throw new Error('A tool approval is already pending for this task.');
    const preview = toolRegistry.preview(name, input);
    if (!task.permissions.includes(preview.permission)) {
      addEvent(task, 'tool.denied', 'Permission not granted for ' + preview.name + '.');
      throw new Error('Tool permission is not granted.');
    }
    if (preview.permission === 'read') {
      addEvent(task, 'tool.started', preview.name);
      return toolRegistry.invoke(name, input, {
        taskId: task.id, ownerId: task.ownerId, permissions: task.permissions, approvals: [], signal: task.controller.signal
      }).then(result => {
        addEvent(task, 'tool.completed', preview.name);
        return result;
      });
    }
    const approval = {
      id: randomUUID(),
      tool: preview.name,
      permission: preview.permission,
      summary: preview.summary
    };
    task.pendingApproval = approval;
    task.status = 'awaiting_approval';
    addEvent(task, 'tool.approval_requested', preview.name);
    return new Promise((resolve, reject) => {
      const signal = task.controller.signal;
      let timer;
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
        if (timer) clearTimeout(timer);
      };
      const onAbort = () => {
        cleanup();
        task.approvalCleanup = null;
        task.pendingApproval = null;
        task.approvalResolver = null;
        reject(new Error('Task cancelled.'));
      };
      task.approvalResolver = approved => {
        cleanup();
        task.approvalResolver = null;
        task.approvalCleanup = null;
        task.pendingApproval = null;
        if (signal.aborted) return reject(new Error('Task cancelled.'));
        task.status = 'running';
        if (!approved) {
          addEvent(task, 'tool.approval_denied', preview.name);
          return reject(new Error('Tool approval was denied.'));
        }
        addEvent(task, 'tool.approved', preview.name);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      task.approvalCleanup = cleanup;
      timer = setTimeout(() => {
        cleanup();
        task.approvalCleanup = null;
        task.pendingApproval = null;
        task.approvalResolver = null;
        addEvent(task, 'tool.approval_expired', preview.name);
        reject(new Error('Tool approval expired.'));
      }, approvalTimeoutMs);
    }).then(() => {
      if (task.controller.signal.aborted) throw new Error('Task cancelled.');
      addEvent(task, 'tool.started', preview.name);
      return toolRegistry.invoke(name, input, {
        taskId: task.id, ownerId: task.ownerId, permissions: task.permissions, approvals: [preview.name], signal: task.controller.signal
      });
    }).then(result => {
      addEvent(task, 'tool.completed', preview.name);
      return result;
    });
  }

  function pump() {
    scheduled = false;
    while (active.size < concurrency && queue.length) {
      const task = tasks.get(queue.shift());
      if (!task || task.status !== 'queued') continue;
      task.status = 'running';
      task.startedAt = new Date().toISOString();
      task.controller = new AbortController();
      active.add(task.id);
      addEvent(task, 'task.running');
      Promise.resolve()
        .then(() => executor(task.prompt, {
          signal: task.controller.signal,
          taskId: task.id,
          ownerId: task.ownerId,
          requestTool: (name, input) => requestTool(task, name, input),
          recordAgentEvent: (type, detail) => {
            if (typeof type !== 'string' || !/^[a-z][a-z0-9._-]{0,40}$/.test(type)) return;
            addEvent(task, 'agent.' + type, typeof detail === 'string' ? detail.slice(0, 120) : undefined);
          }
        }))
        .then(result => {
          if (task.status === 'cancelling' || task.controller.signal.aborted) {
            finish(task, 'cancelled');
            return;
          }
          const content = typeof result?.content === 'string' ? result.content.slice(0, MAX_RESULT_CHARS) : '';
          if (!content) {
            task.error = 'Task execution failed.';
            finish(task, 'failed', 'Executor returned no usable text result.');
            return;
          }
          task.result = {
            content,
            ...(typeof result.provider === 'string' ? { provider: result.provider.slice(0, 40) } : {}),
            ...(typeof result.model === 'string' ? { model: result.model.slice(0, 100) } : {})
          };
          finish(task, 'completed');
        })
        .catch(() => {
          if (task.status === 'cancelling' || task.controller.signal.aborted) {
            finish(task, 'cancelled');
          } else {
            task.error = 'Task execution failed.';
            finish(task, 'failed');
          }
        })
        .finally(() => {
          active.delete(task.id);
          task.controller = null;
          schedule();
        });
    }
  }

  function create(input = {}, ownerId = 'default') {
    if (storageFailure) throw new Error('Agent task persistence is unavailable.');
    if (typeof ownerId !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(ownerId)) throw new Error('Task owner identity is invalid.');
    if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.trim().length > MAX_PROMPT_CHARS) {
      throw new Error('A task prompt is required and must be no longer than 12000 characters.');
    }
    if (Object.hasOwn(input, 'paidApproval') || Object.keys(input).some(key => !['prompt', 'permissions'].includes(key))) {
      throw new Error('Only a prompt and task permission grants are accepted by the agent task API.');
    }
    const taskPermissions = input.permissions === undefined ? ['read'] : input.permissions;
    if (!Array.isArray(taskPermissions) || taskPermissions.length > 4 ||
        taskPermissions.some(permission => !allowedPermissions.includes(permission)) ||
        new Set(taskPermissions).size !== taskPermissions.length) {
      throw new Error('Requested task permissions are invalid or not enabled by server policy.');
    }
    while (tasks.size >= maxTasks) {
      const oldestTerminal = [...tasks.values()].find(task => TERMINAL.has(task.status));
      if (!oldestTerminal) throw new Error('Agent task capacity has been reached.');
      tasks.delete(oldestTerminal.id);
      store?.delete(oldestTerminal.id);
    }
    const task = {
      id: randomUUID(),
      ownerId,
      prompt: input.prompt.trim(),
      status: 'queued',
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      result: null,
      error: null,
      pendingApproval: null,
      permissions: [...taskPermissions],
      approvalResolver: null,
      approvalCleanup: null,
      events: [],
      controller: null
    };
    addEvent(task, 'task.queued');
    if (storageFailure) throw new Error('Agent task could not be persisted.');
    tasks.set(task.id, task);
    queue.push(task.id);
    schedule();
    return publicTask(task);
  }

  function get(id, ownerId = 'default') {
    const task = tasks.get(id);
    return task && task.ownerId === ownerId ? publicTask(task) : null;
  }

  function list(ownerId = 'default') {
    return [...tasks.values()].filter(task => task.ownerId === ownerId).map(publicTask).reverse();
  }

  function approveTool(id, approvalId, approved, ownerId = 'default') {
    const task = tasks.get(id);
    if (task && task.ownerId !== ownerId) return null;
    if (!task || task.status !== 'awaiting_approval' || !task.pendingApproval ||
        task.pendingApproval.id !== approvalId || typeof approved !== 'boolean' ||
        typeof task.approvalResolver !== 'function') return null;
    const resolver = task.approvalResolver;
    resolver(approved);
    return publicTask(task);
  }

  function cancel(id, ownerId = 'default') {
    const task = tasks.get(id);
    if (task && task.ownerId !== ownerId) return null;
    if (!task) return null;
    if (TERMINAL.has(task.status) || task.status === 'cancelling') return publicTask(task);
    if (task.status === 'queued') {
      finish(task, 'cancelled');
    } else if (task.status === 'running' || task.status === 'awaiting_approval') {
      task.status = 'cancelling';
      addEvent(task, 'task.cancelling');
      task.controller?.abort();
    }
    return publicTask(task);
  }

  async function waitForIdle() {
    while (active.size || queue.some(id => tasks.get(id)?.status === 'queued') || scheduled) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  return Object.freeze({ create, get, list, cancel, approveTool, waitForIdle, close: () => store?.close?.() });
}
