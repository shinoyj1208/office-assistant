// Local rule-based parser (Section 8.3, step 2). Returns a candidate Intent or null;
// candidates are still validated against the schema before anything runs.
import type { Intent } from './schema';
import { findTime, stripTime } from './dates';

export interface ParseContext {
  now: Date;
  timeZone: string;
  searchEngine: 'bing' | 'google' | 'duckduckgo';
  siteShortcuts: { name: string; url: string }[];
}

/** Normalise a transcript for matching: trim, drop trailing punctuation and polite filler. */
export function normalizeUtterance(raw: string): string {
  return raw
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(hey|ok|okay|so|um+|uh+)[,\s]+/i, '')
    .replace(/^(please|could you|can you|would you)\s+/i, '')
    .replace(/[.!?,;\s]+$/, '')
    .replace(/\s+please$/i, '')
    .trim();
}

const DOMAIN_RE = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(\/\S*)?$/i;
const SPOKEN_DOT = /\s+dot\s+/gi;

function toHttpsUrl(target: string): string | null {
  const t = target.replace(SPOKEN_DOT, '.').replace(/\s+/g, '').toLowerCase();
  const m = DOMAIN_RE.exec(t);
  if (!m) return null;
  return `https://${m[1]}${m[2] ?? ''}`;
}

function stripArticles(s: string) {
  return s.replace(/^(the|my|our|a|an)\s+/i, '').replace(/\s+(app|application|website|site|page)$/i, '').trim();
}

function capitalize(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

type Rule = (text: string, ctx: ParseContext) => Intent | null | undefined;

const rules: Rule[] = [
  // Mail: summarize / list unread / search / draft reply / send
  (t) => (/\b(summari[sz]e|digest|recap)\b.*\b(mail|e-?mails?|inbox|messages)\b/i.test(t) ? { name: 'summarize_mail', filter: 'unread' } : null),
  (t) => {
    if (!/\b(unread|new)\b.*\b(mail|e-?mails?|messages)\b|\b(check|read)\s+(my\s+)?(mail|e-?mails?|inbox)\b|^(any|do i have any)\s+(new\s+)?(mail|e-?mails?)\b/i.test(t)) return null;
    const n = /\b(\d{1,2}|one|two|three|four|five|ten)\b/i.exec(t)?.[1];
    const words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10 };
    const limit = n ? (Number(n) || words[n.toLowerCase()] || 5) : 5;
    return { name: 'list_unread_mail', limit: Math.min(Math.max(limit, 1), 25) };
  },
  (t) => {
    const m = /^(?:find|search(?: for)?|look for|show me)\s+(?:my\s+)?(?:e-?mails?|mails?|messages)\s+(?:from|about|for|with)\s+(.+)$/i.exec(t)
      ?? /^search\s+(?:my\s+)?(?:mail|e-?mail|inbox)\s+for\s+(.+)$/i.exec(t);
    return m ? { name: 'search_mail', query: m[1].trim() } : null;
  },
  (t) => {
    const m = /^(?:draft|write|prepare)\s+(?:a\s+)?reply\s+to\s+(?:the\s+)?(?:last|latest|most recent)\s+(?:e-?mail|mail|message)\s+from\s+(.+?)\s+(?:saying|that says|to say|telling (?:them|him|her))\s+(?:that\s+)?(.+)$/i.exec(t);
    return m ? { name: 'draft_reply', from: m[1].trim(), body: capitalize(m[2].trim()) + '.' } : null;
  },
  (t) => {
    const m = /^(?:send|reply)\s+(?:an?\s+)?(?:e-?mail|mail|message|reply)\s+to\s+(.+?)\s+(?:saying|that says)\s+(.+)$/i.exec(t);
    return m ? { name: 'send_mail', to: m[1].trim(), body: m[2].trim() } : null;
  },

  // To Do
  (t) => (/^(?:what(?:'s| is| are)\s+(?:on\s+)?|list|show(?: me)?|read(?: me)?|tell me)\s*(?:my\s+)?(?:today'?s\s+|open\s+)?(?:to-?dos?|tasks|to-?do list)(?:\s+(?:for\s+)?today)?$/i.test(t) ? { name: 'list_todos' } : null),
  (t) => {
    const m = /^(?:mark|tick off|check off|complete|finish|close)\s+(?:the\s+)?(?:task\s+|to-?do\s+)?(.+?)(?:\s+as\s+(?:done|complete(?:d)?|finished))?$/i.exec(t);
    if (!m || /^(as )/.test(m[1])) return null;
    return { name: 'complete_todo', title: m[1].replace(/^["']|["']$/g, '').trim() };
  },
  (t, ctx) => {
    const m = /^remind me\s+(.+)$/i.exec(t);
    if (!m) return null;
    const rest = m[1];
    const time = findTime(rest, ctx.now, ctx.timeZone);
    if (!time) return undefined; // matched but incomplete: no time given
    const title = stripTime(rest, time).replace(/^(to|that|about)\s+/i, '').trim();
    if (!title) return undefined;
    return { name: 'create_reminder', title: capitalize(title), when: time.date.toISOString() };
  },
  (t, ctx) => {
    const m = /^(?:add|create|make|new|put)\s+(?:an?\s+)?(?:new\s+)?(?:to-?do|task)(?:\s*:|\s+to|\s+called)?\s+(.+)$/i.exec(t)
      ?? /^(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my\s+)?(?:to-?do(?:\s+list)?|tasks?|task list|list)$/i.exec(t)
      ?? /^to-?do:?\s+(.+)$/i.exec(t);
    if (!m) return null;
    let title = m[1].trim();
    const time = findTime(title, ctx.now, ctx.timeZone);
    let due: string | undefined;
    if (time) {
      const stripped = stripTime(title, time).replace(/^(to)\s+/i, '');
      if (stripped) {
        title = stripped;
        due = time.date.toISOString();
      }
    }
    return due ? { name: 'create_todo', title: capitalize(title), due } : { name: 'create_todo', title: capitalize(title) };
  },

  // Web search
  (t, ctx) => {
    const m = /^(?:search|look up|google|bing)(?:\s+(?:the web|online|the internet|google|bing))?(?:\s+for)?\s+(.+)$/i.exec(t);
    if (!m || /^(?:my\s+)?(?:mail|e-?mails?|inbox)\b/i.test(m[1])) return null;
    const engine = /^google/i.test(t) || /\bgoogle\b/i.test(t.split(' ').slice(0, 3).join(' ')) ? 'google' : ctx.searchEngine;
    return { name: 'web_search', query: m[1].trim(), engine };
  },

  // Open app / site
  (t, ctx) => {
    const m = /^(?:open|launch|start|run|go to)\s+(?:up\s+)?(.+)$/i.exec(t);
    if (!m) return null;
    const target = m[1].trim();
    const bare = stripArticles(target).toLowerCase();
    const site = ctx.siteShortcuts.find((s) => s.name.trim().toLowerCase() === bare || stripArticles(s.name).toLowerCase() === bare);
    if (site) return { name: 'open_url', url: site.url };
    const url = toHttpsUrl(target);
    if (url) return { name: 'open_url', url };
    if (/^go to/i.test(t)) return { name: 'web_search', query: target, engine: ctx.searchEngine };
    return { name: 'open_app', appName: stripArticles(target) };
  },
];

/**
 * Parse with local rules.
 * - Intent: matched.
 * - 'incomplete': a rule matched but a required part is missing (for example, no time in a reminder).
 * - null: no rule matched; caller falls back to AIProvider.parseIntent.
 */
export function parseRules(raw: string, ctx: ParseContext): Intent | 'incomplete' | null {
  const text = normalizeUtterance(raw);
  if (!text) return null;
  for (const rule of rules) {
    const r = rule(text, ctx);
    if (r === undefined) return 'incomplete';
    if (r) return r;
  }
  return null;
}
