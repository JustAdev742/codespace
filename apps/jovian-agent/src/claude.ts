import Anthropic from "@anthropic-ai/sdk";
import type { MessagesClient } from "./agent.js";

/**
 * A Claude client that follows the key saved on the website. With no saved key
 * it falls back to the SDK's defaults (ANTHROPIC_API_KEY, or `ant auth login`).
 */
export class ClaudeClient implements MessagesClient {
  private cached?: { key: string | undefined; client: Anthropic };

  constructor(private readonly getKey: () => string | undefined) {}

  readonly messages = {
    create: (params: Anthropic.MessageCreateParamsNonStreaming) => this.client().messages.create(params),
  };

  private client(): Anthropic {
    const key = this.getKey();
    if (!this.cached || this.cached.key !== key) {
      this.cached = { key, client: key ? new Anthropic({ apiKey: key }) : new Anthropic() };
    }
    return this.cached.client;
  }
}

/** Where the agent's key comes from, for the website. */
export function keySource(savedKey: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  const key = savedKey || env.ANTHROPIC_API_KEY?.trim();
  return {
    source: savedKey ? "website" : key ? "environment" : "none",
    hint: key ? `…${key.slice(-4)}` : "",
  } as const;
}

/** Checks a key without spending tokens. Returns undefined when it works, else what's wrong. */
export async function testKey(apiKey: string, model: string): Promise<string | undefined> {
  const key = apiKey.trim();
  if (!key) return "Paste a key first.";
  if (!key.startsWith("sk-ant-")) return 'That doesn\'t look like a Claude API key: they start with "sk-ant-".';
  try {
    await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 15_000 }).models.retrieve(model);
    return undefined;
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return "Anthropic rejected that key. Copy it again from the Claude Console.";
    if (error instanceof Anthropic.PermissionDeniedError) return `That key isn't allowed to use ${model}.`;
    if (error instanceof Anthropic.NotFoundError) return `That key works, but ${model} isn't available to its account.`;
    if (error instanceof Anthropic.APIConnectionError) return "Couldn't reach Anthropic to check the key. Try again in a moment.";
    if (error instanceof Anthropic.APIError) return `Anthropic returned an error (${error.status ?? "unknown"}): ${error.message}`;
    return `Couldn't check the key: ${error instanceof Error ? error.message : String(error)}`;
  }
}
