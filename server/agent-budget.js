// The deployment cap is a conservative request ceiling, not an estimate of
// available TPM. Operators may lower either budget, never relax these defaults.
const { select } = require('../agent-sources');
const REQUEST_LIMIT = 8000;
const OUTPUT_LIMIT = 1536;
const TEMPLATE_RESERVE = 464;
const COMPACT_LIMIT = 3000;

function tooLarge() {
  return Object.assign(new Error('Narrow the request and try again.'), { code:'AGENT_TOO_LARGE', statusCode:413 });
}

function oversized(status, detail) {
  if (status === 413) return true;
  if (![400, 422, 429].includes(status)) return false;
  if (['context_length_exceeded','request_too_large','input_too_long'].includes(detail?.code)) return true;
  const message = typeof detail?.message === 'string' ? detail.message : '';
  // A transient or cumulative 429 cannot be fixed by resending the request.
  return /request too large|maximum context length|context (?:length|window) exceeded|too many input tokens/i.test(message);
}

function ceiling(value, fallback) {
  if (!value) return fallback;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit <= 0) throw tooLarge();
  return Math.min(limit, fallback);
}

function budget(model) {
  const outputLimit = ceiling(process.env.AGENT_OUTPUT_TOKENS, OUTPUT_LIMIT);
  const total = ceiling(process.env.AGENT_CONTEXT_TOKENS, REQUEST_LIMIT);
  const inputLimit = Math.min(6000, total - outputLimit - TEMPLATE_RESERVE);
  if (inputLimit < 1) throw tooLarge();
  // Only count with the encoding this deployment can identify. For other
  // providers reserve a token per UTF-8 byte and label it an estimate.
  if (/^(?:openai\/)?gpt-oss-(?:20|120)b$/.test(model)) {
    const { countTokens } = require('gpt-tokenizer/encoding/o200k_harmony');
    return { inputLimit, outputLimit, countMode:'o200k_harmony',
      count:value => countTokens(value, { disallowedSpecial:new Set() }) };
  }
  return { inputLimit, outputLimit, countMode:'estimated_utf8_bytes', count:value => Buffer.byteLength(value) };
}

function chatPrompt({ model, system, message, today, currentPage, context, plan, allowedSources }) {
  const { count, inputLimit, outputLimit, countMode } = budget(model);
  const fixed = count(system);
  const read = key => {
    if (allowedSources !== undefined && !(Array.isArray(allowedSources) && allowedSources.includes(key))) return;
    const source = context?.[key];
    if (!source?.localOnly) return source;
  };
  let allowed, supplied;
  function fit(cap, compact) {
    for (const limit of compact ? [4, 1] : [36, 16, 8, 4, 1]) {
      const data = select(plan, today, read, {limit, partial:context?.partial === true});
      // Never remove the user's constraints, including antecedents needed
      // to interpret a follow-up, or retry an analysis with zero records.
      const previousTurns=plan.turns.map(({question,answer})=>({question,answer}));
      const user = JSON.stringify({ message, previousTurns, currentPage, today, context:data });
      if (user.length > 32000) continue;
      const inputTokens = fixed + count(user);
      if (inputTokens > cap) continue;
      allowed = new Set(data.references || []);
      supplied = data;
      const sources = Object.keys(data).filter(key => key !== 'references' && key !== 'partial');
      if (plan.turns.length) sources.push('conversation');
      return {user, usage:{sources, inputTokens, inputLimit, outputLimit, countMode}};
    }
    return null;
  }
  const initial = fit(inputLimit, false);
  if (!initial) throw tooLarge();
  return {
    ...initial,
    compact:() => fit(Math.min(COMPACT_LIMIT, initial.usage.inputTokens - 1), true),
    cited:key => allowed.has(key),
    supplied:()=>supplied,
  };
}
module.exports = { chatPrompt, oversized, tooLarge };
