// The Intent schema as tool definitions for tool-calling models. Generated from the zod schema so
// the two can't drift; whatever the model returns is still validated with validateIntent.
import { z } from 'zod';
import type { ToolSpec } from '@parley/ai';
import { IntentSchema, type IntentName } from './schema';

const DESCRIPTIONS: Record<IntentName, string> = {
  open_app: 'Open an installed desktop app.',
  open_url: 'Open a website the user named.',
  web_search: 'Search the web.',
  create_reminder: 'Set a reminder that alerts at a specific time. Needs a time; for tasks without one use create_todo.',
  create_todo: 'Add an item to the to-do list.',
  list_todos: 'Read out the to-do list.',
  complete_todo: 'Mark a to-do item as done.',
  list_unread_mail: 'List unread emails.',
  summarize_mail: 'Summarize unread emails.',
  search_mail: 'Find emails by sender or keywords.',
  draft_reply: 'Save a reply draft (never sent) to the latest email from someone.',
  send_mail: 'Send an email.',
  ask: 'Answer a question or chat. Use this for anything that is not one of the other actions.',
};

/** Fields the model can't know (ids from our own lists), left out of the tool parameters. */
const HIDDEN = new Set(['name', 'messageId']);

function parameters(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { unrepresentable: 'any' }) as {
    properties?: Record<string, unknown>;
    required?: string[];
    [k: string]: unknown;
  };
  const properties = Object.fromEntries(Object.entries(json.properties ?? {}).filter(([k]) => !HIDDEN.has(k)));
  const required = (json.required ?? []).filter((k) => !HIDDEN.has(k));
  return { type: 'object', properties, required, additionalProperties: false };
}

const ALL: ToolSpec[] = IntentSchema.options.map((o) => {
  const name = o.shape.name.value as IntentName;
  return { name, description: DESCRIPTIONS[name], parameters: parameters(o) };
});

/** Tool definitions for the given (allowed) intents. */
export function intentTools(allowed: readonly IntentName[]): ToolSpec[] {
  const set = new Set(allowed);
  return ALL.filter((t) => set.has(t.name as IntentName));
}
