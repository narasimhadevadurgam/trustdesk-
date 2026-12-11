import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { LlmClient } from '../../src/llm/client';
import { createProvider } from '../../src/llm/factory';
import { OpenRouterProvider } from '../../src/llm/openrouter';
import { AiProviderError, CallBudget } from '../../src/llm/types';

const KEY = 'sk-or-test-key-1234567890';
const schema = z.object({ ok: z.boolean() });
const okBody = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 7, completion_tokens: 3 }, model: 'm/x' }), {
    status: 200,
  });

function client(fetchFn: typeof fetch, opts: { timeoutMs?: number; maxRetries?: number } = {}) {
  const provider = new OpenRouterProvider({ apiKey: KEY, model: 'm/x', baseUrl: 'https://example.test/api/v1/', fetchFn });
  return new LlmClient(provider, {
    timeoutMs: opts.timeoutMs ?? 1000,
    maxRetries: opts.maxRetries ?? 2,
    maxOutputTokens: 100,
    sleep: async () => undefined,
  });
}
const req = { task: 'triage' as const, system: 's', user: 'u' };

describe('OpenRouter provider through the client', () => {
  it('sends the expected request and returns parsed JSON with usage', async () => {
    const fetchFn = vi.fn(async () => okBody('{"ok":true}'));
    const res = await client(fetchFn as unknown as typeof fetch).callJson(req, schema, new CallBudget(3));
    expect(res.data).toEqual({ ok: true });
    expect(res.usage).toEqual({ promptTokens: 7, completionTokens: 3 });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example.test/api/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: 'm/x', temperature: 0, max_tokens: 100, response_format: { type: 'json_object' } });
  });

  it('retries a 429 and then succeeds', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'retry-after': '1' } }))
      .mockResolvedValueOnce(okBody('{"ok":true}'));
    const budget = new CallBudget(5);
    const res = await client(fetchFn as unknown as typeof fetch).callJson(req, schema, budget);
    expect(res.calls).toBe(2);
    expect(budget.calls).toBe(2);
  });

  it('gives up after the retry cap on repeated 5xx', async () => {
    const fetchFn = vi.fn(async () => new Response('boom', { status: 500 }));
    await expect(client(fetchFn as unknown as typeof fetch).callJson(req, schema, new CallBudget(10))).rejects.toMatchObject({
      kind: 'unavailable',
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('does not retry a 401 and keeps the key out of the error', async () => {
    const fetchFn = vi.fn(async () => new Response(`bad key ${KEY}`, { status: 401 }));
    const err = await client(fetchFn as unknown as typeof fetch)
      .callJson(req, schema, new CallBudget(10))
      .catch((e) => e);
    expect(err).toBeInstanceOf(AiProviderError);
    expect(err.kind).toBe('auth');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify({ m: err.message, s: err.stack })).not.toContain(KEY);
  });

  it('times out a hanging request without retrying', async () => {
    const fetchFn = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }),
    );
    const err = await client(fetchFn as unknown as typeof fetch, { timeoutMs: 30 })
      .callJson(req, schema, new CallBudget(10))
      .catch((e) => e);
    expect(err.kind).toBe('timeout');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('retries once on unusable output, then fails with invalid_output', async () => {
    const fetchFn = vi.fn(async () => okBody('not json at all'));
    const err = await client(fetchFn as unknown as typeof fetch)
      .callJson(req, schema, new CallBudget(10))
      .catch((e) => e);
    expect(err.kind).toBe('invalid_output');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('accepts JSON wrapped in a code fence', async () => {
    const fetchFn = vi.fn(async () => okBody('```json\n{"ok":true}\n```'));
    const res = await client(fetchFn as unknown as typeof fetch).callJson(req, schema, new CallBudget(3));
    expect(res.data.ok).toBe(true);
  });

  it('stops when the call budget is spent', async () => {
    const fetchFn = vi.fn(async () => new Response('x', { status: 503 }));
    const err = await client(fetchFn as unknown as typeof fetch)
      .callJson(req, schema, new CallBudget(2))
      .catch((e) => e);
    expect(err.kind).toBe('budget');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('refuses to build without a key', () => {
    expect(() => new OpenRouterProvider({ apiKey: '', model: 'm', baseUrl: 'https://x' })).toThrow();
  });
});

describe('provider selection', () => {
  const base = {
    LLM_PROVIDER: 'auto' as const,
    OPENROUTER_API_KEY: '',
    OPENROUTER_MODEL: 'm',
    OPENROUTER_BASE_URL: 'https://x',
    LLM_TIMEOUT_MS: 1000,
    LLM_MAX_RETRIES: 1,
    LLM_MAX_OUTPUT_TOKENS: 100,
  };
  it('uses the mock without a key', () => {
    expect(createProvider(base, 'production').name).toBe('mock');
  });
  it('uses OpenRouter when a key is set outside tests', () => {
    expect(createProvider({ ...base, OPENROUTER_API_KEY: KEY }, 'production').name).toBe('openrouter');
  });
  it('stays on the mock under test even with a key', () => {
    expect(createProvider({ ...base, OPENROUTER_API_KEY: KEY }, 'test').name).toBe('mock');
  });
  it('honours mock-naive', () => {
    expect(createProvider({ ...base, LLM_PROVIDER: 'mock-naive' }, 'test').name).toBe('mock-naive');
  });
});
