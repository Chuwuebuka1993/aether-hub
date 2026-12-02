import { randomUUID } from 'node:crypto';

const MAX_PROMPT_CHARS = 12_000;
const MAX_RESULT_CHARS = 24_000;
const MAX_EVENTS = 24;
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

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
    events: task.events.map(event => ({ ...event }))
  };
}

function addEvent(task, type, detail) {
  task.events.push({ type, at: new Date().toISOString(), ...(detail ? { detail } : {}) });
  if (task.events.length > MAX_EVENTS) task.events.splice(0, task.events.length - MAX_EVENTS);
}

export function createAgentRuntime(options = {}) {
  const executor = options.executor;
  if (typeof executor !== 'function') throw new TypeError('Agent runtime requires an executor function.');
  const concurrency = Math.floor(Math.max(1, Math.min(4, Number(options.concurrency) || 1)));
  const maxTasks = Math.floor(Math.max(1, Math.min(500, Number(options.maxTasks) || 100)));
  const tasks = new Map();
  const queue = [];
  const active = new Set();
  let scheduled = false;

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(pump);
  }

  function finish(task, status, detail) {
    task.status = status;
    task.completedAt = new Date().toISOString();
    if (detail) addEvent(task, 'task.' + status, detail);
    else addEvent(task, 'task.' + status);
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
        .then(() => executor(task.prompt, { signal: task.controller.signal, taskId: task.id }))
        .then(result => {
          if (task.status === 'cancelling' || task.controller.signal.aborted) {
            finish(task, 'cancelled');
            return;
          }
          const content = typeof result?.content === 'string' ? result.content.slice(0, MAX_RESULT_CHARS) : '';
          if (!content) {
            finish(task, 'failed', 'Executor returned no usable text result.');
            task.error = 'Task execution failed.';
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

  function create(input = {}) {
    if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.trim().length > MAX_PROMPT_CHARS) {
      throw new Error('A task prompt is required and must be no longer than 12000 characters.');
    }
    if (Object.hasOwn(input, 'paidApproval') || Object.keys(input).some(key => key !== 'prompt')) {
      throw new Error('Only a prompt is accepted by the agent task API.');
    }
    while (tasks.size >= maxTasks) {
      const oldestTerminal = [...tasks.values()].find(task => TERMINAL.has(task.status));
      if (!oldestTerminal) throw new Error('Agent task capacity has been reached.');
      tasks.delete(oldestTerminal.id);
    }
    const task = {
      id: randomUUID(),
      prompt: input.prompt.trim(),
      status: 'queued',
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      result: null,
      error: null,
      events: [],
      controller: null
    };
    addEvent(task, 'task.queued');
    tasks.set(task.id, task);
    queue.push(task.id);
    schedule();
    return publicTask(task);
  }

  function get(id) {
    const task = tasks.get(id);
    return task ? publicTask(task) : null;
  }

  function list() {
    return [...tasks.values()].map(publicTask).reverse();
  }

  function cancel(id) {
    const task = tasks.get(id);
    if (!task) return null;
    if (TERMINAL.has(task.status) || task.status === 'cancelling') return publicTask(task);
    if (task.status === 'queued') {
      finish(task, 'cancelled');
    } else if (task.status === 'running') {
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

  return Object.freeze({ create, get, list, cancel, waitForIdle });
}
