// MockProvider: canned and local answers, rule-based intents, no network (MVP).
import type { AIProvider, IntentContext, Message } from './provider';

const QUESTION = /^(what|who|why|how|when|where|which|is|are|can|could|should|do|does|did|tell me|explain|define)\b/i;

function evalArithmetic(expr: string): number | null {
  const e = expr
    .toLowerCase()
    .replace(/\bplus\b/g, '+').replace(/\bminus\b/g, '-')
    .replace(/\b(times|multiplied by|x)\b/g, '*').replace(/\b(divided by|over)\b/g, '/')
    .replace(/[^0-9+\-*/(). ]/g, '').trim();
  if (!e || !/^[\d\s+\-*/().]+$/.test(e) || !/\d\s*[+\-*/]\s*[\d(]/.test(e)) return null;
  // Tiny recursive-descent evaluator: no eval().
  let i = 0;
  const s = e.replace(/\s+/g, '');
  const num = (): number => {
    if (s[i] === '(') { i++; const v = add(); i++; return v; }
    if (s[i] === '-') { i++; return -num(); }
    const m = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (!m) throw new Error('bad');
    i += m[0].length;
    return Number(m[0]);
  };
  const mul = (): number => {
    let v = num();
    while (s[i] === '*' || s[i] === '/') { const op = s[i++]; const r = num(); v = op === '*' ? v * r : v / r; }
    return v;
  };
  const add = (): number => {
    let v = mul();
    while (s[i] === '+' || s[i] === '-') { const op = s[i++]; const r = mul(); v = op === '+' ? v + r : v - r; }
    return v;
  };
  try {
    const v = add();
    return i === s.length && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null;
  } catch {
    return null;
  }
}

export class MockProvider implements AIProvider {
  id = 'mock' as const;
  label = 'Offline (built-in)';
  capabilities = { chat: true, toolCalling: false, vision: false };
  available = true;

  constructor(private getTimeZone: () => string = () => Intl.DateTimeFormat().resolvedOptions().timeZone) {}

  async ask({ prompt }: { prompt: string; history?: Message[] }): Promise<{ text: string }> {
    const fact = this.answerFact(prompt);
    if (fact) return { text: fact };
    const p = prompt.trim().replace(/[?.!]+$/, '');
    if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/i.test(p)) {
      return { text: 'Hello. What can I do for you?' };
    }
    if (/^(thanks|thank you)\b/i.test(p)) return { text: "You're welcome." };
    return {
      text: "I'm running in offline mode, so I can't answer open questions yet. I can still set reminders, open apps and sites, and work with your mail. Say \"help\" for examples.",
    };
  }

  /**
   * Questions with one exact answer (time, date, arithmetic, what Parley can do). These are
   * answered here even when a chat model is available, because a small model would guess.
   */
  answerFact(prompt: string): string | null {
    const p = prompt.trim().replace(/[?.!]+$/, '');
    const tz = this.getTimeZone();
    const now = new Date();
    if (/\bwhat(?:'s| is)? (?:the )?time\b|\btime is it\b/i.test(p)) {
      return `It's ${new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(now)}.`;
    }
    if (/\b(what(?:'s| is)? (?:the |today'?s )?date|what day is it|which day)\b/i.test(p)) {
      return `Today is ${new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(now)}.`;
    }
    const math = /(?:what(?:'s| is)|calculate|compute)\s+(.+)/i.exec(p);
    if (math) {
      const v = evalArithmetic(math[1]);
      if (v != null) return `That's ${v}.`;
    }
    if (/\b(who are you|what are you|your name)\b/i.test(p)) {
      return "I'm Parley, your desk assistant. I can dictate text, open apps and sites, set reminders, help with your Outlook mail, and just chat.";
    }
    if (/^(help|what can you do|what commands|commands)\b/i.test(p)) {
      return 'Try: "Remind me to send the report at 4 PM", "Open Teams", "Summarize my unread mail", "Add buy printer paper to my to-do list", or "Search the web for quarterly planning templates". Or just talk to me.';
    }
    return null;
  }

  async parseIntent(utterance: string, ctx: IntentContext): Promise<unknown | null> {
    const text = utterance.trim();
    if (!text) return null;
    // Mock fallback: anything that reads like a question or chat goes to "ask".
    if (ctx.allowedIntents.includes('ask') && (QUESTION.test(text) || text.endsWith('?') || text.split(/\s+/).length <= 12)) {
      return { name: 'ask', prompt: text };
    }
    return null;
  }

  async summarize(text: string, maxChars = 140): Promise<string> {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return '(no preview)';
    const firstSentence = /^(.+?[.!?])(\s|$)/.exec(clean)?.[1] ?? clean;
    const s = firstSentence.length > maxChars ? firstSentence.slice(0, maxChars - 1).trimEnd() + '…' : firstSentence;
    return s;
  }
}
