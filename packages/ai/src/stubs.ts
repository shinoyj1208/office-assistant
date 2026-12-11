// Placeholders for later phases. They are wired into provider selection so the UI can show
// them, but they refuse to run until implemented and approved (Sections 7 and 18).
import { type AIProvider, ProviderUnavailableError } from './provider';

/**
 * Phase 2: Microsoft 365 Copilot Chat API via Graph. Requires a work account and a Copilot
 * licence per user, has no tool calling and no documented image input; intent parsing must
 * return JSON that the app validates. Check the API's preview/GA status before building.
 */
export class CopilotChatProvider implements AIProvider {
  id = 'copilot' as const;
  label = 'Microsoft 365 Copilot (Phase 2)';
  capabilities = { chat: true, toolCalling: false, vision: false };
  available = false;
  async ask(): Promise<{ text: string }> { throw new ProviderUnavailableError(this.id); }
  async parseIntent(): Promise<unknown | null> { throw new ProviderUnavailableError(this.id); }
  async summarize(): Promise<string> { throw new ProviderUnavailableError(this.id); }
}

/** Phase 3: Azure OpenAI in the company tenant, with function calling and vision. */
export class AzureOpenAIProvider implements AIProvider {
  id = 'azure-openai' as const;
  label = 'Azure OpenAI (Phase 3)';
  capabilities = { chat: true, toolCalling: true, vision: true };
  available = false;
  async ask(): Promise<{ text: string }> { throw new ProviderUnavailableError(this.id); }
  async parseIntent(): Promise<unknown | null> { throw new ProviderUnavailableError(this.id); }
  async summarize(): Promise<string> { throw new ProviderUnavailableError(this.id); }
}
