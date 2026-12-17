// This limit is for one chat request, not a reservation of the provider's TPM.
// At 8k TPM allow 1,536 for generation and 464 for templates / accounting.
const { scope, select } = require('../agent-sources');
const INPUT_LIMIT = 6000;
const OUTPUT_LIMIT = 1536;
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

function chatPrompt({ system, message, today, currentPage, context, conversation }) {
  // Load only on model calls. Treat control-token spellings in user data as ordinary text.
  const { countTokens } = require('gpt-tokenizer/encoding/o200k_harmony');
  const count = value => countTokens(value, { disallowedSpecial:new Set() });
  const fixed = count(system);
  const plan = scope(message, conversation, currentPage);
  const read = key => context?.[key];
  let allowed;
  function fit(cap, compact) {
    for (const limit of compact ? [4, 1] : [36, 16, 8, 4, 1, 0]) {
      const data = limit ? select(plan, today, read, {limit, partial:context?.partial === true})
        : {partial:true};
      const previousTurns = !limit ? [] : compact || limit < 8 ? plan.turns.slice(-1) : plan.turns;
      const user = JSON.stringify({ message, previousTurns, currentPage, today, context:data });
      if (user.length > 32000) continue;
      const size = fixed + count(user);
      if (size > cap) continue;
      allowed = new Set(data.references || []);
      return {user, size};
    }
    return null;
  }
  const initial = fit(INPUT_LIMIT, false);
  if (!initial) throw tooLarge();
  return {
    user:initial.user,
    // No second attempt if no smaller, meaningful prompt can be built.
    compact:() => fit(Math.min(COMPACT_LIMIT, initial.size - 1), true)?.user,
    cited:key => allowed.has(key),
  };
}
module.exports = { chatPrompt, oversized, tooLarge, OUTPUT_LIMIT };
