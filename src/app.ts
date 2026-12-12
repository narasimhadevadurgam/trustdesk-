import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { AiDeps } from './ai/deps';
import { projectRoot } from './config';
import { authenticate } from './http/auth';
import { errorHandler, notFoundHandler } from './http/errorHandler';
import { requestId } from './http/requestId';
import { agentRunRoutes } from './http/routes/agentRuns';
import { documentRoutes } from './http/routes/documents';
import { healthRoutes } from './http/routes/health';
import { ticketRoutes } from './http/routes/tickets';
import { toolActionRoutes, toolRoutes } from './http/routes/toolActions';
import { evalRunRoutes } from './http/routes/evalRuns';
import type { JobRunner } from './eval/jobs';
import type { Executor } from './services/actionService';

export interface AppDeps {
  ai: AiDeps;
  jobs: JobRunner;
  tokens: { agent: string; manager: string };
  /** Replaces the replacement-order executor; tests use it to simulate a failing side effect. */
  executor?: Executor;
}

function readVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Builds the Express app without listening, so tests can drive it directly. */
export function buildApp(deps: AppDeps): Express {
  const { ai } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.use(requestId);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"] } } }));
  app.use(express.json({ limit: '256kb' }));

  app.use(healthRoutes(ai.pool, { provider: ai.llm.providerName, model: ai.llm.model, version: readVersion() }));
  app.use(express.static(path.join(projectRoot, 'public')));

  const api = express.Router();
  api.use(authenticate(deps.tokens));
  api.use('/tickets', ticketRoutes(ai));
  api.use('/documents', documentRoutes(ai.pool, ai.retriever));
  api.use('/tools', toolRoutes(ai.pool));
  api.use('/tool-actions', toolActionRoutes(ai.pool, deps.executor));
  api.use('/agent-runs', agentRunRoutes(ai.pool));
  api.use('/eval-runs', evalRunRoutes(ai.pool, deps.jobs));
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
