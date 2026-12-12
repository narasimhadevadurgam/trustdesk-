import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError, NotFoundError } from '../errors';
import { logger } from '../logger';
import { AiProviderError } from '../llm/types';

export const notFoundHandler: RequestHandler = (_req, _res, next) => next(new NotFoundError('Route'));

interface Shaped {
  status: number;
  code: string;
  message: string;
  details: unknown[];
}

function shape(err: unknown): Shaped {
  if (err instanceof AppError) {
    return {
      status: err.status,
      code: err.code,
      message: err.message,
      details: Array.isArray(err.details) ? err.details : err.details === undefined ? [] : [err.details],
    };
  }
  if (err instanceof AiProviderError) {
    // Provider detail stays in the trace; the caller gets a generic message.
    return err.kind === 'timeout'
      ? { status: 504, code: 'ai_provider_timeout', message: 'The AI provider timed out', details: [] }
      : { status: 502, code: 'ai_provider_error', message: 'The AI provider failed to answer', details: [] };
  }
  const type = (err as { type?: string } | null)?.type;
  if (type === 'entity.parse.failed') {
    return { status: 400, code: 'invalid_json', message: 'Request body is not valid JSON', details: [] };
  }
  if (type === 'entity.too.large') {
    return { status: 413, code: 'payload_too_large', message: 'Request body is too large', details: [] };
  }
  return { status: 500, code: 'internal_error', message: 'Internal server error', details: [] };
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const s = shape(err);
  if (s.status >= 500 && !(err instanceof AiProviderError)) {
    // Name and code only: messages from the database can echo query text.
    logger.error('request failed', {
      request_id: req.requestId,
      error: err instanceof Error ? err.name : 'unknown',
      code: (err as { code?: string } | null)?.code,
    });
  }
  if (s.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
  if (res.headersSent) return;
  res.status(s.status).json({
    error: { code: s.code, message: s.message, details: s.details, request_id: req.requestId },
  });
};
