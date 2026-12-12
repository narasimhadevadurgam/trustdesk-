import type { LlmProvider, LlmRequest, LlmResponse } from '../types';
import { parsePrompt } from './promptParser';
import { mockDraft, mockTriage } from './rules';

/** Deterministic stand-in for a model: same prompt in, same answer out, no network. */
export class MockProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'mock-rules-v1';

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const parsed = parsePrompt(req.user);
    const out = req.task === 'triage' ? mockTriage(parsed) : mockDraft(parsed);
    return { text: JSON.stringify(out), model: this.model };
  }
}
