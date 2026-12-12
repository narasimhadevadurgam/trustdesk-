import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

declare module 'express-serve-static-core' {
  interface Request {
    requestId: string;
  }
}

/** Every response and error body carries an id that also appears in the server log. */
export function requestId(req: Request, res: Response, next: NextFunction): void {
  // A caller-supplied id is never trusted as-is; it could carry log-forging characters.
  req.requestId = randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
}
