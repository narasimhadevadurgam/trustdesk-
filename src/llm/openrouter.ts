import { AiProviderError, type LlmProvider, type LlmRequest, type LlmResponse } from './types';

export interface OpenRouterOptions {
  apiKey: string;
  model: string;
  baseUrl: string;
  fetchFn?: typeof fetch;
}

interface ChatCompletion {
  choices?: { message?: { content?: unknown } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  model?: string;
}

export class OpenRouterProvider implements LlmProvider {
  readonly name = 'openrouter';
  readonly model: string;
  private readonly apiKey: string;
  private readonly url: string;
  private readonly fetchFn: typeof fetch;

  constructor(opts: OpenRouterOptions) {
    if (!opts.apiKey) throw new Error('OPENROUTER_API_KEY is required for the openrouter provider');
    this.apiKey = opts.apiKey;
    this.model = opts.model;
    this.url = `${opts.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    this.fetchFn = opts.fetchFn ?? fetch;
  }

  async complete(req: LlmRequest, signal: AbortSignal): Promise<LlmResponse> {
    let res: Response;
    try {
      res = await this.fetchFn(this.url, {
        method: 'POST',
        signal,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost',
          'X-Title': 'TrustDesk',
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          max_tokens: req.maxOutputTokens,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: req.user },
          ],
        }),
      });
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new AiProviderError('timeout', 'Model request timed out');
      }
      throw new AiProviderError('unavailable', 'Model provider is unreachable', true);
    }

    // Status only: response bodies can echo request data, so they are never copied into errors.
    if (res.status === 401 || res.status === 403) {
      throw new AiProviderError('auth', 'Model provider rejected the credentials');
    }
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get('retry-after'));
      throw new AiProviderError(
        'unavailable',
        `Model provider returned status ${res.status}`,
        true,
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : undefined,
      );
    }
    if (!res.ok) throw new AiProviderError('unavailable', `Model provider returned status ${res.status}`);

    let body: ChatCompletion;
    try {
      body = (await res.json()) as ChatCompletion;
    } catch {
      throw new AiProviderError('invalid_output', 'Model provider returned an unreadable response', true);
    }
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content) {
      throw new AiProviderError('invalid_output', 'Model provider returned no content', true);
    }
    return {
      text: content,
      model: body.model ?? this.model,
      usage: body.usage
        ? { promptTokens: body.usage.prompt_tokens ?? 0, completionTokens: body.usage.completion_tokens ?? 0 }
        : undefined,
    };
  }
}
