export type LlmTask = 'triage' | 'draft';

export interface LlmRequest {
  task: LlmTask;
  system: string;
  user: string;
  maxOutputTokens: number;
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmResponse {
  text: string;
  usage?: LlmUsage;
  model: string;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  complete(req: LlmRequest, signal: AbortSignal): Promise<LlmResponse>;
}

export type AiErrorKind = 'timeout' | 'unavailable' | 'auth' | 'invalid_output' | 'budget';

/** Provider failure. Messages stay generic: no keys, prompts or response bodies. */
export class AiProviderError extends Error {
  constructor(
    public readonly kind: AiErrorKind,
    message: string,
    public readonly retryable = false,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

/** Caps how many model calls (retries included) one run or one eval job may make. */
export class CallBudget {
  private used = 0;
  constructor(private readonly max: number) {}

  consume(): void {
    if (this.used >= this.max) throw new AiProviderError('budget', 'LLM call budget exhausted');
    this.used += 1;
  }

  get calls(): number {
    return this.used;
  }
}
