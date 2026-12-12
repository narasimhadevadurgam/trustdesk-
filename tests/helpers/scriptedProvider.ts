import { AiProviderError, type LlmProvider, type LlmRequest, type LlmResponse } from '../../src/llm/types';
import { MockProvider } from '../../src/llm/mock/mockProvider';

type Reply = string | object | ((req: LlmRequest) => string | object) | AiProviderError;

/**
 * Returns canned model output per task so a test can feed the pipeline an exact
 * hostile answer. Tasks without a script fall through to the deterministic mock.
 */
export class ScriptedProvider implements LlmProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-test';
  readonly requests: LlmRequest[] = [];
  private readonly fallback = new MockProvider();

  constructor(private readonly script: Partial<Record<'triage' | 'draft', Reply>>) {}

  async complete(req: LlmRequest): Promise<LlmResponse> {
    this.requests.push(req);
    const reply = this.script[req.task];
    if (reply === undefined) return this.fallback.complete(req);
    if (reply instanceof AiProviderError) throw reply;
    const out = typeof reply === 'function' ? reply(req) : reply;
    return { text: typeof out === 'string' ? out : JSON.stringify(out), model: this.model };
  }
}
