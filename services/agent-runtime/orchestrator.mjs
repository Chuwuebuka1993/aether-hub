const MAX_FINAL_CHARS = 24_000;
const MAX_TOOL_RESULT_CHARS = 8_000;
const MAX_CONTEXT_CHARS = 32_000;
const MAX_CALLS_PER_STEP = 4;

function protocolError(message) {
  return new Error('Agent tool protocol error: ' + message);
}

function validateProposal(proposal, availableTools, remainingCalls) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal) ||
      !['final', 'tool_calls'].includes(proposal.type)) {
    throw protocolError('planner response has an unsupported shape.');
  }
  if (proposal.type === 'final') {
    if (Object.keys(proposal).some(key => !['type', 'content'].includes(key)) ||
        typeof proposal.content !== 'string' || !proposal.content.trim() ||
        proposal.content.length > MAX_FINAL_CHARS) {
      throw protocolError('final response is malformed or too large.');
    }
    return { type: 'final', content: proposal.content.trim() };
  }
  if (Object.keys(proposal).some(key => !['type', 'toolCalls'].includes(key)) ||
      !Array.isArray(proposal.toolCalls) || proposal.toolCalls.length < 1 ||
      proposal.toolCalls.length > MAX_CALLS_PER_STEP ||
      proposal.toolCalls.length > remainingCalls) {
    throw protocolError('tool-call batch is malformed or exceeds the call budget.');
  }
  const ids = new Set();
  const toolCalls = proposal.toolCalls.map(call => {
    if (!call || typeof call !== 'object' || Array.isArray(call) ||
        Object.keys(call).some(key => !['id', 'name', 'arguments'].includes(key)) ||
        typeof call.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(call.id) ||
        ids.has(call.id) || typeof call.name !== 'string' ||
        !/^[a-z][a-z0-9.-]{1,63}$/.test(call.name) ||
        !availableTools.has(call.name) ||
        !call.arguments || typeof call.arguments !== 'object' || Array.isArray(call.arguments) ||
        (Object.getPrototypeOf(call.arguments) !== Object.prototype && Object.getPrototypeOf(call.arguments) !== null)) {
      throw protocolError('tool call is invalid, duplicated, or references an unavailable tool.');
    }
    ids.add(call.id);
    let serialized;
    try { serialized = JSON.stringify(call.arguments); }
    catch { throw protocolError('tool arguments are not JSON serializable.'); }
    if (serialized.length > 12_000) throw protocolError('tool arguments exceed the size limit.');
    return { id: call.id, name: call.name, arguments: call.arguments };
  });
  return { type: 'tool_calls', toolCalls };
}

function boundedResult(value, limit = MAX_TOOL_RESULT_CHARS) {
  let serialized;
  try { serialized = JSON.stringify(value); }
  catch { serialized = JSON.stringify({ error: 'Tool returned a non-serializable result.' }); }
  if (serialized === undefined) serialized = 'null';
  if (serialized.length > limit) {
    return JSON.stringify({ truncated: true, preview: serialized.slice(0, Math.max(0, limit - 80)) });
  }
  return serialized;
}

export function createAgentOrchestrator(options = {}) {
  if (typeof options.plan !== 'function') throw new TypeError('Agent orchestrator requires a structured planner.');
  if (!Array.isArray(options.tools)) throw new TypeError('Agent orchestrator requires tool descriptors.');
  const tools = options.tools.map(tool => ({
    name: tool.name,
    description: String(tool.description || '').slice(0, 240),
    permission: tool.permission,
    schema: tool.schema
  }));
  const availableTools = new Map(tools.map(tool => [tool.name, tool]));
  if (availableTools.size !== tools.length) throw new TypeError('Agent tool descriptors contain duplicate names.');
  const maxSteps = Math.max(1, Math.min(12, Math.floor(Number(options.maxSteps) || 6)));
  const maxToolCalls = Math.max(1, Math.min(24, Math.floor(Number(options.maxToolCalls) || 8)));

  return async function execute(prompt, context = {}) {
    if (typeof prompt !== 'string' || !prompt.trim() ||
        !context.signal || typeof context.requestTool !== 'function') {
      throw new TypeError('Agent orchestrator execution context is incomplete.');
    }
    const history = [];
    let contextChars = prompt.trim().length + JSON.stringify(tools).length;
    if (contextChars > MAX_CONTEXT_CHARS) throw new Error('Agent orchestrator context budget exceeded.');
    const seenCallIds = new Set();
    let toolCallCount = 0;
    const emit = (type, detail) => { try { context.recordAgentEvent?.(type, detail); } catch { /* Audit cannot change execution. */ } };
    for (let step = 1; step <= maxSteps; step++) {
      if (context.signal.aborted) throw new Error('Agent task cancelled.');
      emit('plan.started', 'step ' + step);
      const proposal = await options.plan({
        prompt: prompt.trim(),
        history: history.map(item => ({ ...item })),
        tools: tools.map(tool => ({ ...tool })),
        step,
        signal: context.signal
      });
      if (context.signal.aborted) throw new Error('Agent task cancelled.');
      let validated;
      try { validated = validateProposal(proposal, availableTools, maxToolCalls - toolCallCount); }
      catch (error) { emit('plan.rejected', 'step ' + step); throw error; }
      if (validated.type === 'final') {
        emit('plan.completed', 'step ' + step + '; final response');
        return { content: validated.content };
      }
      if (step === maxSteps) {
        emit('plan.rejected', 'step budget exhausted');
        throw new Error('Agent orchestrator step limit reached before executing an unfinishable tool batch.');
      }
      for (const call of validated.toolCalls) {
        if (seenCallIds.has(call.id)) throw protocolError('tool call ID was reused across planner steps.');
        seenCallIds.add(call.id);
      }
      emit('plan.accepted', 'step ' + step + '; ' + validated.toolCalls.length + ' tool call(s)');
      history.push({ type: 'assistant_tool_calls', toolCalls: validated.toolCalls });
      for (const call of validated.toolCalls) {
        if (context.signal.aborted) throw new Error('Agent task cancelled.');
        const descriptor = availableTools.get(call.name);
        const historyOverhead = call.name.length + call.id.length + 100;
        const remainingContext = MAX_CONTEXT_CHARS - contextChars - historyOverhead;
        if (remainingContext < 256) throw new Error('Agent orchestrator context budget exhausted before tool execution.');
        emit('tool.proposed', call.name + ' (' + descriptor.permission + ')');
        const result = await context.requestTool(call.name, call.arguments);
        toolCallCount++;
        const serializedResult = boundedResult(result, Math.min(MAX_TOOL_RESULT_CHARS, remainingContext));
        contextChars += historyOverhead + serializedResult.length;
        emit('tool.result', call.name + '; ' + serializedResult.length + ' chars');
        history.push({
          type: 'tool_result',
          toolCallId: call.id,
          name: call.name,
          result: serializedResult
        });
      }
    }
    throw new Error('Agent orchestrator step limit reached without a final response.');
  };
}
