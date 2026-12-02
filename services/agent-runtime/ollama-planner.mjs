export function createOllamaToolPlanner(options = {}) {
  const baseUrl = String(options.baseUrl || 'http://127.0.0.1:11434').replace(/\/$/, '');
  const model = String(options.model || 'qwen2.5:0.5b');
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = Math.max(2_000, Math.min(120_000, Number(options.timeoutMs) || 45_000));
  const maxTokens = Math.max(64, Math.min(4096, Number(options.maxTokens) || 1024));

  return async function plan(input) {
    if (!Array.isArray(input.tools) || !Array.isArray(input.history) ||
        typeof input.prompt !== 'string' || !input.signal) {
      throw new TypeError('Ollama planner input is invalid.');
    }
    const messages = [
      { role: 'system', content: 'You are the AFA task agent. Use only the supplied tools. Never invent tool names or arguments. Call tools only when needed. When enough information is available, return a concise final answer.' },
      { role: 'user', content: input.prompt }
    ];
    for (const item of input.history) {
      if (item.type === 'assistant_tool_calls') {
        messages.push({
          role: 'assistant',
          content: '',
          tool_calls: item.toolCalls.map(call => ({
            function: { name: call.name, arguments: call.arguments }
          }))
        });
      } else if (item.type === 'tool_result') {
        messages.push({ role: 'tool', tool_name: item.name, content: item.result });
      }
    }
    const tools = input.tools.map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.schema
      }
    }));
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), input.signal]);
    const response = await fetchImpl(baseUrl + '/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal,
      body: JSON.stringify({
        model,
        messages,
        tools,
        stream: false,
        options: { num_predict: maxTokens }
      })
    });
    if (!response.ok) throw new Error('Local Ollama tool-planning request failed.');
    const declared = Number(response.headers.get('content-length') || 0);
    if (declared > 128 * 1024) throw new Error('Ollama planner response exceeded the size limit.');
    const raw = await response.text();
    if (raw.length > 128 * 1024) throw new Error('Ollama planner response exceeded the size limit.');
    let data;
    try { data = JSON.parse(raw); }
    catch { throw new Error('Ollama planner returned invalid JSON.'); }
    const message = data?.message;
    if (!message || typeof message !== 'object') throw new Error('Ollama planner returned no message.');
    if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
      const toolCalls = message.tool_calls.map((call, index) => {
        const fn = call?.function;
        let args = fn?.arguments;
        if (typeof args === 'string') {
          try { args = JSON.parse(args); }
          catch { throw new Error('Ollama returned malformed tool arguments.'); }
        }
        return {
          id: typeof call.id === 'string' ? call.id : 'ollama-' + input.step + '-' + index,
          name: fn?.name,
          arguments: args
        };
      });
      return { type: 'tool_calls', toolCalls };
    }
    if (typeof message.content === 'string' && message.content.trim()) {
      return { type: 'final', content: message.content.trim() };
    }
    throw new Error('Ollama did not return a final answer or structured tool calls.');
  };
}
