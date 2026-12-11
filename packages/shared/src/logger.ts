// Structured logger with redaction: never log mail bodies, transcripts or tokens (Section 12).

const SENSITIVE_KEYS = /^(body|text|transcript|utterance|token|accessToken|refreshToken|idToken|password|comment|preview|subject|title|prompt|content|lines|speak|confirmText|message)$/i;
const TOKEN_LIKE = /\b(eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Za-z0-9_\-]{60,})\b/g;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSink = (line: string) => void;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth]';
  if (value == null) return value;
  if (typeof value === 'string') return value.replace(TOKEN_LIKE, '[redacted-token]');
  if (typeof value !== 'object') return value;
  if (value instanceof Error) return { name: value.name, message: redactString(value.message) };
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEYS.test(k) ? '[redacted]' : redact(v, depth + 1);
  }
  return out;
}

function redactString(s: string) {
  return s.replace(TOKEN_LIKE, '[redacted-token]');
}

export class Logger {
  constructor(private sink: LogSink = (l) => console.log(l), private scope = 'app') {}

  child(scope: string) {
    return new Logger(this.sink, `${this.scope}:${scope}`);
  }

  log(level: LogLevel, event: string, data?: Record<string, unknown>) {
    const entry = { t: new Date().toISOString(), level, scope: this.scope, event, ...(data ? { data: redact(data) } : {}) };
    try {
      this.sink(JSON.stringify(entry));
    } catch {
      /* logging must never throw */
    }
  }
  debug(e: string, d?: Record<string, unknown>) { this.log('debug', e, d); }
  info(e: string, d?: Record<string, unknown>) { this.log('info', e, d); }
  warn(e: string, d?: Record<string, unknown>) { this.log('warn', e, d); }
  error(e: string, d?: Record<string, unknown>) { this.log('error', e, d); }
}
