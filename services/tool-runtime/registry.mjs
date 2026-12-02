const DEFAULT_AUDIT_LIMIT = 500;

function validateSchema(value, schema, path = 'input') {
  if (!schema || typeof schema !== 'object') throw new TypeError('Tool schema is invalid.');
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      throw new Error(path + ' must be an object.');
    }
    const properties = schema.properties || {};
    const required = schema.required || [];
    for (const key of required) {
      if (!Object.hasOwn(value, key)) throw new Error(path + '.' + key + ' is required.');
    }
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(properties, key)) {
        if (schema.additionalProperties === false) throw new Error(path + '.' + key + ' is not allowed.');
        continue;
      }
      validateSchema(value[key], properties[key], path + '.' + key);
    }
    return;
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') throw new Error(path + ' must be a string.');
    if (schema.minLength != null && value.length < schema.minLength) throw new Error(path + ' is too short.');
    if (schema.maxLength != null && value.length > schema.maxLength) throw new Error(path + ' is too long.');
  } else if (schema.type === 'integer') {
    if (!Number.isSafeInteger(value)) throw new Error(path + ' must be a safe integer.');
  } else if (schema.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(path + ' must be finite.');
  } else if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') throw new Error(path + ' must be a boolean.');
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) throw new Error(path + ' must be an array.');
    if (schema.maxItems != null && value.length > schema.maxItems) throw new Error(path + ' has too many items.');
    if (schema.items) value.forEach((item, index) => validateSchema(item, schema.items, path + '[' + index + ']'));
  } else {
    throw new TypeError('Unsupported tool schema type.');
  }
  if (schema.enum && !schema.enum.includes(value)) throw new Error(path + ' is not an allowed value.');
}

function auditRecord(tool, outcome, detail, taskId = null, ownerId = null) {
  return Object.freeze({
    tool: typeof tool === 'string' ? tool : tool?.name || 'unknown',
    permission: tool?.permission || null,
    outcome,
    ...(typeof taskId === 'string' ? { taskId: taskId.slice(0, 80) } : {}),
    ...(typeof ownerId === 'string' ? { ownerId: ownerId.slice(0, 128) } : {}),
    at: new Date().toISOString(),
    ...(detail ? { detail } : {})
  });
}

export function createToolRegistry(options = {}) {
  const tools = new Map();
  const audit = [];
  const limit = Math.max(1, Math.min(5000, Math.floor(Number(options.auditLimit) || DEFAULT_AUDIT_LIMIT)));

  function record(event) {
    audit.push(event);
    if (audit.length > limit) audit.splice(0, audit.length - limit);
    try { options.onAudit?.(event); } catch { /* Audit observers cannot change tool outcomes. */ }
  }

  function persistAudit(event) {
    if (!options.auditStore) return;
    try { options.auditStore.append(event); }
    catch { throw new Error('Durable tool audit storage is unavailable; execution is paused.'); }
  }

  function register(definition) {
    if (!definition || typeof definition.name !== 'string' ||
        !/^[a-z][a-z0-9.-]{1,63}$/.test(definition.name) ||
        typeof definition.description !== 'string' || !definition.description.trim() ||
        !['read', 'write', 'network', 'compute'].includes(definition.permission) ||
        typeof definition.handler !== 'function') {
      throw new TypeError('Tool definition is invalid.');
    }
    if (tools.has(definition.name)) throw new Error('Tool name is already registered.');
    if (!definition.schema || definition.schema.type !== 'object' ||
        !definition.schema.properties || typeof definition.schema.properties !== 'object' ||
        Array.isArray(definition.schema.properties) ||
        (definition.schema.required && !Array.isArray(definition.schema.required))) {
      throw new TypeError('Tool input schema must be a valid object schema.');
    }
    for (const key of definition.schema.required || []) {
      if (typeof key !== 'string' || !Object.hasOwn(definition.schema.properties, key)) {
        throw new TypeError('Tool schema required fields must exist in properties.');
      }
    }
    const tool = Object.freeze({
      name: definition.name,
      description: definition.description.slice(0, 240),
      permission: definition.permission,
      schema: structuredClone(definition.schema),
      handler: definition.handler,
      approvalSummary: typeof definition.approvalSummary === 'function' ? definition.approvalSummary : null
    });
    tools.set(tool.name, tool);
    return Object.freeze({ name: tool.name, description: tool.description, permission: tool.permission });
  }

  function preview(name, input) {
    const tool = tools.get(name);
    if (!tool) throw new Error('Tool is not registered.');
    try { validateSchema(input, tool.schema); }
    catch { throw new Error('Tool input failed schema validation.'); }
    let summary = tool.description;
    if (tool.approvalSummary) {
      try { summary = tool.approvalSummary(structuredClone(input)); }
      catch { throw new Error('Tool approval preview could not be generated.'); }
    }
    if (typeof summary !== 'string' || !summary.trim()) summary = tool.description;
    return Object.freeze({ name: tool.name, permission: tool.permission, summary: summary.slice(0, 240) });
  }

  async function invoke(name, input, context = {}) {
    const tool = tools.get(name);
    if (!tool) {
      const event = auditRecord(null, 'denied', 'Unknown tool.', context.taskId, context.ownerId);
      record(event); persistAudit(event);
      throw new Error('Tool is not registered.');
    }
    if (!Array.isArray(context.permissions) || !context.permissions.includes(tool.permission)) {
      const event = auditRecord(tool, 'denied', 'Permission not granted.', context.taskId, context.ownerId);
      record(event); persistAudit(event);
      throw new Error('Tool permission is not granted.');
    }
    if (tool.permission !== 'read' &&
        (!Array.isArray(context.approvals) || !context.approvals.includes(tool.name))) {
      const event = auditRecord(tool, 'denied', 'Explicit approval is required.', context.taskId, context.ownerId);
      record(event); persistAudit(event);
      throw new Error('Explicit approval is required for this tool.');
    }
    try {
      validateSchema(input, tool.schema);
    } catch {
      const event = auditRecord(tool, 'denied', 'Input validation failed.', context.taskId, context.ownerId);
      record(event); persistAudit(event);
      throw new Error('Tool input failed schema validation.');
    }
    persistAudit(auditRecord(tool, 'started', null, context.taskId, context.ownerId));
    try {
      const result = await tool.handler(structuredClone(input), Object.freeze({
        taskId: typeof context.taskId === 'string' ? context.taskId : null,
        signal: context.signal instanceof AbortSignal ? context.signal : undefined
      }));
      const event = auditRecord(tool, 'succeeded', null, context.taskId, context.ownerId);
      record(event); persistAudit(event);
      return result;
    } catch {
      const event = auditRecord(tool, 'failed', 'Tool execution failed.', context.taskId, context.ownerId);
      record(event); persistAudit(event);
      throw new Error('Tool execution failed.');
    }
  }

  return Object.freeze({
    register,
    list: () => [...tools.values()].map(({ name, description, permission }) => ({ name, description, permission })),
    describe: () => [...tools.values()].map(({ name, description, permission, schema }) => ({ name, description, permission, schema: structuredClone(schema) })),
    preview,
    invoke,
    audit: () => audit.map(event => ({ ...event }))
  });
}
