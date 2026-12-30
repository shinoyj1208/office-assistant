// Command understanding with a tool-calling model. The rule parser runs first; this handles what
// the rules don't recognise. The model only ever picks an allowed tool and fills its arguments:
// the result is untrusted and the command pipeline validates it against the Intent schema.
import type { ChatMessage, OpenAICompatibleEngine } from './chat';
import type { IntentContext } from './provider';

/** The current local time in `timeZone` as ISO 8601 with its UTC offset, e.g. 2026-12-22T09:05:00+05:30. */
export function localIsoWithOffset(now: Date, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      timeZoneName: 'longOffset',
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  // "GMT+05:30" / "GMT-08:00" / "GMT" (UTC)
  const offset = /GMT([+-]\d{2}:\d{2})/.exec(parts.timeZoneName ?? '')?.[1] ?? '+00:00';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

export function intentSystemPrompt(ctx: IntentContext): string {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: ctx.timeZone, weekday: 'long' }).format(ctx.now);
  return [
    'You turn what the user says to a desktop voice assistant into exactly one function call.',
    `Now: ${weekday} ${localIsoWithOffset(ctx.now, ctx.timeZone)} (time zone ${ctx.timeZone}).`,
    ...(ctx.userName ? [`The user's name is ${ctx.userName}.`] : []),
    'Rules:',
    '- Write every date-time as absolute ISO 8601 with the UTC offset shown above. Resolve "tomorrow", "after lunch" (13:00), "this evening" (18:00), "in 20 minutes" and weekdays from Now.',
    '- Reminder and to-do titles are short imperative phrases without the time words, e.g. "Call Priya".',
    '- The input is speech-to-text, so allow for misheard words.',
    '- If the user is chatting, asking a general question, or the request needs details they did not give, call "ask" with their words.',
    '- Never invent email addresses, message ids or URLs the user did not say.',
  ].join('\n');
}

/**
 * Ask a tool-calling model for an intent. Returns untrusted `{ name, ...args }`, or null if there
 * are no tools to choose from. Text instead of a call is treated as a question for the chat.
 */
export async function parseIntentWithTools(
  engine: Pick<OpenAICompatibleEngine, 'callTool'>,
  utterance: string,
  ctx: IntentContext,
  history: ChatMessage[] = [],
): Promise<unknown | null> {
  const tools = ctx.tools ?? [];
  if (!tools.length) return null;
  const messages: ChatMessage[] = [{ role: 'system', content: intentSystemPrompt(ctx) }, ...history.slice(-4), { role: 'user', content: utterance }];
  const choice = await engine.callTool(messages, tools);
  if ('tool' in choice) {
    if (!tools.some((t) => t.name === choice.tool)) return null; // a tool we didn't offer
    const args = choice.args && typeof choice.args === 'object' && !Array.isArray(choice.args) ? choice.args : {};
    return { ...args, name: choice.tool };
  }
  return ctx.allowedIntents.includes('ask') ? { name: 'ask', prompt: utterance } : null;
}
