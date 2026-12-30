/**
 * Gemma 4 behind the shape of Google's `ai.models.generateContent`, so a caller can use either. It calls the image
 * Worker's POST /text with TEXT_API_SECRET, which is for our servers only. A failure throws with `status` (429 when
 * the day's texts are used up, 503 when text is off or out of reach). There is no fall back to another model here:
 * the caller answers with its own friendly line or word list.
 */
const DEFAULT_WORKER_URL = 'https://little-heroes-free-image-api.recklesswarman.workers.dev';

/** Gemini's request turned into chat messages. */
export function toMessages(contents, config = {}) {
  const out = config.systemInstruction ? [{ role: 'system', content: textOf(config.systemInstruction) }] : [];
  // Calls and their answers must carry the same id. Gemini may leave it out, so they are paired in order.
  const open = [];
  let made = 0;
  for (const turn of typeof contents === 'string' ? [{ parts: [{ text: contents }] }] : [contents].flat()) {
    const parts = typeof turn === 'string' ? [{ text: turn }] : turn.parts || [];
    const asked = parts.filter((p) => p.functionCall);
    const answered = parts.filter((p) => p.functionResponse);
    if (answered.length) {
      for (const { functionResponse: r } of answered) {
        const id = r.id || open.shift() || `call_${made++}`;
        out.push({ role: 'tool', tool_call_id: id, content: JSON.stringify(r.response ?? {}) });
      }
    } else if (asked.length) {
      const calls = asked.map(({ functionCall: c }) => {
        const id = c.id || `call_${made++}`;
        open.push(id);
        return { id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args || {}) } };
      });
      out.push({ role: 'assistant', content: '', tool_calls: calls });
    } else {
      const picture = parts.some((p) => p.inlineData);
      out.push({
        role: turn.role === 'model' ? 'assistant' : 'user',
        content: picture
          ? parts.map((p) => (p.inlineData ? { type: 'image_url', image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` } } : { type: 'text', text: p.text || '' }))
          : parts.map((p) => p.text || '').join('\n')
      });
    }
  }
  return out;
}

function textOf(instruction) {
  if (typeof instruction === 'string') return instruction;
  return (instruction?.parts || []).map((p) => p.text || '').join('\n');
}

/** Gemini's schema types are upper case; the chat form wants JSON Schema's. */
function toSchema(schema) {
  if (Array.isArray(schema)) return schema.map(toSchema);
  if (!schema || typeof schema !== 'object') return schema;
  return Object.fromEntries(Object.entries(schema).map(([key, value]) => [key, key === 'type' && typeof value === 'string' ? value.toLowerCase() : toSchema(value)]));
}

function requestBody({ contents, config = {} }) {
  const tools = (config.tools || []).flatMap((t) => t.functionDeclarations || []);
  const json = config.responseMimeType === 'application/json' || Boolean(config.responseSchema);
  const system = config.responseSchema
    ? { ...config, systemInstruction: `${textOf(config.systemInstruction || '')}\nAnswer only with JSON matching this schema: ${JSON.stringify(toSchema(config.responseSchema))}` }
    : config;
  return {
    messages: toMessages(contents, system),
    max_completion_tokens: config.maxOutputTokens,
    temperature: config.temperature,
    ...(tools.length ? { tools: tools.map((f) => ({ type: 'function', function: { ...f, parameters: toSchema(f.parameters || { type: 'object', properties: {} }) } })) } : {}),
    ...(json ? { response_format: { type: 'json_object' } } : {})
  };
}

/** The model's answer in Gemini's shape. */
function toResponse(result) {
  const choice = result?.choices?.[0] || {};
  const message = choice.message || {};
  const functionCalls = (message.tool_calls || []).map((c, i) => {
    let args = c.function?.arguments;
    if (typeof args === 'string') {
      try { args = JSON.parse(args || '{}'); } catch { args = {}; }
    }
    return { id: c.id || `call_${i}`, name: c.function?.name, args: args || {} };
  });
  const text = typeof message.content === 'string' ? message.content : String(result?.response || '');
  return {
    text,
    functionCalls: functionCalls.length ? functionCalls : undefined,
    candidates: [{
      finishReason: choice.finish_reason === 'length' ? 'MAX_TOKENS' : 'STOP',
      content: { role: 'model', parts: functionCalls.length ? functionCalls.map((c) => ({ functionCall: c })) : [{ text }] }
    }],
    usageMetadata: { promptTokenCount: result?.usage?.prompt_tokens ?? 0, candidatesTokenCount: result?.usage?.completion_tokens ?? 0 }
  };
}

const failure = (message, status, cause) => Object.assign(new Error(message, cause ? { cause } : undefined), { status });

/** A client like GoogleGenAI's, or null when TEXT_API_SECRET is not set. `timeoutMs` bounds one call. */
export function createGemmaClient({ env = process.env, fetchImpl = globalThis.fetch, timeoutMs = 45_000 } = {}) {
  const secret = String(env.TEXT_API_SECRET || '').trim();
  if (!secret) return null;
  const url = `${String(env.CLOUDFLARE_IMAGE_API_URL || env.CLOUDFLARE_WORKER_URL || env.FREE_IMAGE_API_URL || DEFAULT_WORKER_URL).replace(/\/$/, '')}/text`;
  const client = {
    chats: {
      create: ({ config, history = [] } = {}) => ({
        sendMessage: ({ message }) => client.models.generateContent({ contents: [...history, { role: 'user', parts: [{ text: message }] }], config })
      })
    },
    models: {
      async generateContent(request) {
        let answer;
        try {
          answer = await fetchImpl(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
            body: JSON.stringify(requestBody(request)),
            signal: AbortSignal.timeout(timeoutMs)
          });
        } catch (err) {
          throw failure('The text service is out of reach', 503, err);
        }
        if (!answer.ok) throw failure(`The text service answered ${answer.status}`, answer.status);
        const body = await answer.json();
        return toResponse(body.result);
      }
    }
  };
  return client;
}
