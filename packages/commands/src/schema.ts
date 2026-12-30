// Intent schema (Section 8.1). Every command becomes one validated Intent;
// free-form model output is never executed directly.
import { z } from 'zod';

const nonEmpty = z.string().trim().min(1).max(500);
const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'invalid date');

export const httpsUrl = z
  .string()
  .trim()
  .refine((s) => {
    try {
      const u = new URL(s);
      return u.protocol === 'https:' && !!u.hostname;
    } catch {
      return false;
    }
  }, 'only https URLs are allowed');

export const IntentSchema = z.discriminatedUnion('name', [
  z.object({ name: z.literal('open_app'), appName: nonEmpty.describe('App name as spoken, e.g. "Teams", "Excel"') }).strict(),
  z.object({ name: z.literal('open_url'), url: httpsUrl.describe('Full https URL') }).strict(),
  z.object({ name: z.literal('web_search'), query: nonEmpty, engine: z.enum(['bing', 'google', 'duckduckgo']).describe('Use the user\'s default unless they name one') }).strict(),
  z.object({ name: z.literal('create_reminder'), title: nonEmpty.describe('What to be reminded about'), when: isoDate.describe('Absolute ISO 8601 date-time with UTC offset') }).strict(),
  z.object({ name: z.literal('create_todo'), title: nonEmpty, due: isoDate.describe('Due date as ISO 8601, only if the user gave one').optional() }).strict(),
  z.object({ name: z.literal('list_todos') }).strict(),
  z.object({ name: z.literal('complete_todo'), title: nonEmpty.describe('The to-do as the user named it; it is matched loosely') }).strict(),
  z.object({ name: z.literal('list_unread_mail'), limit: z.number().int().min(1).max(25).describe('How many to list; 5 if not said') }).strict(),
  z.object({ name: z.literal('summarize_mail'), messageId: z.string().optional(), filter: z.enum(['unread']).optional() }).strict(),
  z.object({ name: z.literal('search_mail'), query: nonEmpty.describe('Sender name or keywords') }).strict(),
  z.object({ name: z.literal('draft_reply'), messageId: z.string().optional(), from: z.string().describe('Sender of the email to reply to').optional(), body: nonEmpty.describe('The reply text, written as the user would send it') }).strict(),
  z.object({ name: z.literal('send_mail'), messageId: z.string().optional(), to: z.string().optional(), body: nonEmpty }).strict(),
  z.object({ name: z.literal('ask'), prompt: nonEmpty.describe('The user\'s words') }).strict(),
]);

export type Intent = z.infer<typeof IntentSchema>;
export type IntentName = Intent['name'];
export type IntentOf<N extends IntentName> = Extract<Intent, { name: N }>;

/** Risk tiers (Section 8.2). 0 = read only, 1 = reversible, 2 = sensitive/irreversible. */
export const RISK_TIER: Record<IntentName, 0 | 1 | 2> = {
  open_app: 1,
  open_url: 1,
  web_search: 1,
  create_reminder: 1,
  create_todo: 1,
  list_todos: 0,
  complete_todo: 1,
  list_unread_mail: 0,
  summarize_mail: 0,
  search_mail: 0,
  draft_reply: 1,
  send_mail: 2,
  ask: 0,
};

/** Which settings feature switch gates each intent. */
export const INTENT_FEATURE: Record<IntentName, 'mail' | 'todos' | 'apps' | 'web' | 'ask'> = {
  open_app: 'apps',
  open_url: 'web',
  web_search: 'web',
  create_reminder: 'todos',
  create_todo: 'todos',
  list_todos: 'todos',
  complete_todo: 'todos',
  list_unread_mail: 'mail',
  summarize_mail: 'mail',
  search_mail: 'mail',
  draft_reply: 'mail',
  send_mail: 'mail',
  ask: 'ask',
};

/** Intents that exist in the schema but are switched off in this version. */
export const DISABLED_IN_MVP: ReadonlySet<IntentName> = new Set(['send_mail']);

export type ValidationResult = { ok: true; intent: Intent } | { ok: false; error: string };

/** Validate untrusted input (rule parser or AI provider JSON). Unknown intents and parameters are rejected. */
export function validateIntent(input: unknown): ValidationResult {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { ok: false, error: 'not valid JSON' };
    }
  }
  const r = IntentSchema.safeParse(value);
  if (r.success) return { ok: true, intent: r.data };
  return { ok: false, error: r.error.issues.map((i) => `${i.path.join('.') || 'intent'}: ${i.message}`).join('; ') };
}
