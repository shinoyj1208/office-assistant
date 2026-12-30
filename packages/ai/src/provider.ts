// AI provider abstraction (Section 7). All AI usage goes through this interface.

export interface Message {
  role: 'user' | 'assistant' | 'system';
  text: string;
}

/** A function a tool-calling model may call (OpenAI "function" tool shape). */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
}

export interface IntentContext {
  now: Date;
  timeZone: string;
  userName?: string;
  /** Names of the intents currently on the allow-list. */
  allowedIntents: string[];
  /** The allowed intents as tools, for providers that can call tools. */
  tools?: ToolSpec[];
}

export interface ProviderCapabilities {
  chat: boolean;
  toolCalling: boolean;
  vision: boolean;
}

export interface AIProvider {
  id: 'mock' | 'local' | 'openai' | 'copilot' | 'azure-openai';
  label: string;
  capabilities: ProviderCapabilities;
  available: boolean;
  /** `onSentence`, if given, receives each spoken sentence as soon as it's ready (streaming). */
  ask(req: { prompt: string; history?: Message[]; onSentence?: (sentence: string) => void }): Promise<{ text: string }>;
  /** Must return untrusted JSON-like data; the caller validates it against the Intent schema. */
  parseIntent(utterance: string, ctx: IntentContext): Promise<unknown | null>;
  /** Short summary of a piece of mail text (mock: extractive). */
  summarize(text: string, maxChars?: number): Promise<string>;
}

export class ProviderUnavailableError extends Error {
  constructor(id: string) {
    super(`The ${id} provider is not available in this version.`);
  }
}
