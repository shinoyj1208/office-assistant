export * from './provider';
export * from './mock';
export * from './stubs';
import { MockProvider } from './mock';
import { AzureOpenAIProvider, CopilotChatProvider } from './stubs';
import type { AIProvider } from './provider';

/** Pick a provider by id; unavailable providers fall back to the mock so the app keeps working. */
export function createProvider(id: AIProvider['id'], getTimeZone?: () => string): AIProvider {
  if (id === 'copilot') { const p = new CopilotChatProvider(); if (p.available) return p; }
  if (id === 'azure-openai') { const p = new AzureOpenAIProvider(); if (p.available) return p; }
  return new MockProvider(getTimeZone);
}
export * from './personality';
export * from './chat';
export * from './tools';
export * from './stream';
