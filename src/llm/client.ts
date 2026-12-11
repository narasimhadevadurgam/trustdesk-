import { z } from 'zod';
import { AiProviderError, type CallBudget, type LlmProvider, type LlmTask, type LlmUsage } from './types';

export interface LlmClientOptions {
  timeoutMs: number;
  maxRetries: number;
  maxOutputTokens: number;
  /** First backoff step; doubles per retry. */
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface JsonCall<T> {
  data: T;
  calls: number;
  latencyMs: number;
  usage: LlmUsage;
  model: string;
}

const MAX_RETRY_AFTER_MS = 5000;
const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  return JSON.parse((fenced?.[1] ?? text).trim());
}

/** Wraps a provider with timeout, capped retries, a call budget and schema-checked JSON output. */
export class LlmClient {
  constructor(
    readonly provider: LlmProvider,
    private readonly opts: LlmClientOptions,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }
  get model(): string {
    return this.provider.model;
  }

  async callJson<T>(
    req: { task: LlmTask; system: string; user: string },
    schema: z.ZodType<T>,
    budget: CallBudget,
  ): Promise<JsonCall<T>> {
    const sleep = this.opts.sleep ?? defaultSleep;
    const usage: LlmUsage = { promptTokens: 0, completionTokens: 0 };
    let latencyMs = 0;
    let calls = 0;
    let parseRetried = false;

    for (let attempt = 0; ; attempt++) {
      budget.consume();
      calls += 1;
      const started = Date.now();
      try {
        const res = await this.once({ ...req, maxOutputTokens: this.opts.maxOutputTokens });
        latencyMs += Date.now() - started;
        usage.promptTokens += res.usage?.promptTokens ?? 0;
        usage.completionTokens += res.usage?.completionTokens ?? 0;

        let parsed: z.ZodSafeParseResult<T>;
        try {
          parsed = schema.safeParse(extractJson(res.text));
        } catch {
          parsed = { success: false } as z.ZodSafeParseResult<T>;
        }
        if (parsed.success) return { data: parsed.data, calls, latencyMs, usage, model: res.model };

        // One extra try for unusable output, then give up.
        if (parseRetried || attempt >= this.opts.maxRetries) {
          throw new AiProviderError('invalid_output', 'Model output did not match the expected format');
        }
        parseRetried = true;
      } catch (err) {
        latencyMs += Date.now() - started;
        if (!(err instanceof AiProviderError)) throw err;
        if (!err.retryable || attempt >= this.opts.maxRetries) throw err;
        const backoff = (this.opts.baseDelayMs ?? 300) * 2 ** attempt + Math.floor(Math.random() * 100);
        await sleep(Math.min(err.retryAfterMs ?? backoff, MAX_RETRY_AFTER_MS));
      }
    }
  }

  private async once(req: { task: LlmTask; system: string; user: string; maxOutputTokens: number }) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs);
    try {
      return await this.provider.complete(req, ctrl.signal);
    } catch (err) {
      if (err instanceof AiProviderError) throw err;
      if (ctrl.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        // Timeouts are not retried: a slow provider would multiply the wait.
        throw new AiProviderError('timeout', 'Model request timed out');
      }
      throw new AiProviderError('unavailable', 'Model request failed', true);
    } finally {
      clearTimeout(timer);
    }
  }
}
