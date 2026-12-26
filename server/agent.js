const DEFAULT_OPENAI_BASE = "https://api.groq.com/openai/v1";
const DEFAULT_MODEL = "openai/gpt-oss-120b";
const MODEL_TIMEOUT_MS = 20_000;

function getAgentConfig() {
  const apiKey = String(process.env.GROQ_API_KEY || process.env.OPENAI_API_KEY || "").trim();
  const baseUrl = String(process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE)
    .trim()
    .replace(/\/+$/, "");
  const model = String(process.env.OPENAI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  return { apiKey, baseUrl, model };
}

function isAgentConfigured() {
  return Boolean(getAgentConfig().apiKey);
}

function extractJsonObject(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    /* continue */
  }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch (_) {
      /* continue */
    }
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch (_) {
      return null;
    }
  }
  return null;
}

function normalizeAgentResult(payload) {
  const reply =
    payload && typeof payload.reply === "string" && payload.reply.trim()
      ? payload.reply.trim().slice(0, 1200)
      : "";
  const actions = Array.isArray(payload?.actions) ? payload.actions : [];
  const allowed = new Set(["add", "complete", "uncomplete", "update", "delete", "add_category"]);
  const normalized = [];
  for (const action of actions.slice(0, 20)) {
    if (!action || typeof action !== "object") continue;
    const type = String(action.type || "").trim();
    if (!allowed.has(type)) continue;
    if (type === "add") {
      const text = String(action.text || "").trim().slice(0, 500);
      if (!text) continue;
      normalized.push({
        type,
        text,
        dueDate: typeof action.dueDate === "string" ? action.dueDate : null,
        categoryName:
          typeof action.categoryName === "string" ? action.categoryName.trim().slice(0, 48) : null,
      });
      continue;
    }
    if (type === "add_category") {
      const name = String(action.name || "").trim().slice(0, 48);
      if (!name) continue;
      normalized.push({ type, name });
      continue;
    }
    normalized.push({
      type,
      todoId: typeof action.todoId === "string" ? action.todoId : null,
      matchText: typeof action.matchText === "string" ? action.matchText.trim().slice(0, 200) : null,
      text: typeof action.text === "string" ? action.text.trim().slice(0, 500) : null,
      dueDate: Object.prototype.hasOwnProperty.call(action, "dueDate")
        ? typeof action.dueDate === "string"
          ? action.dueDate
          : null
        : undefined,
      categoryName:
        typeof action.categoryName === "string" ? action.categoryName.trim().slice(0, 48) : null,
    });
  }
  return { reply, actions: normalized };
}

async function callOpenAiChat({ apiKey, baseUrl, model, system, user }) {
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);

  async function request(withJsonMode) {
    const body = {
      model,
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    };
    if (withJsonMode) body.response_format = { type: "json_object" };
    return fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
  }

  try {
    let response = await request(true);
    if (!response.ok && response.status === 400) {
      response = await request(false);
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail =
        (data && data.error && (data.error.message || data.error)) ||
        `LLM request failed (${response.status}).`;
      const error = new Error(typeof detail === "string" ? detail : "LLM request failed.");
      error.statusCode = 502;
      throw error;
    }
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      const error = new Error("The model returned an empty response.");
      error.statusCode = 502;
      throw error;
    }
    return content;
  } catch (error) {
    if (signal.aborted || error?.name === "TimeoutError") {
      const timeoutError = new Error("Agent model request timed out.");
      timeoutError.statusCode = 504;
      throw timeoutError;
    }
    throw error;
  }
}

// Older task-only clients retain their wire format. Route through the same
// authorization, context selector, budget and retry rules as the main Agent.
async function runTodoAgent({ message, todos, categories, today, localOnly, requestId, allowedSources }) {
  const { runGlobalAgent } = require('./global-agent');
  const canRead = allowedSources === undefined || (Array.isArray(allowedSources) && allowedSources.includes('todo'));
  const { reply, actions, evidence } = await runGlobalAgent({
    message, today, localOnly, requestId, currentPage:'todo',
    context:{todo:{todos,categories}}, allowedSources:canRead ? ['todo'] : [],
  });
  const supported = actions.every(row=>row.type.startsWith('todo_'));
  const result = normalizeAgentResult({ reply,
    actions:supported ? actions.map(row=>({...row,type:row.type.slice(5)})) : [],
  });
  if (evidence) {
    if (!supported) evidence.result = 'clarify';
    result.evidence = evidence;
  }
  return result;
}

module.exports = {
  isAgentConfigured,
  getAgentConfig,
  callOpenAiChat,
  extractJsonObject,
  runTodoAgent,
};
