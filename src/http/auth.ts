import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AuthenticationError, ForbiddenError } from '../errors';

export type Role = 'agent' | 'manager';

declare module 'express-serve-static-core' {
  interface Request {
    role?: Role;
  }
}

const digest = (s: string) => createHash('sha256').update(s).digest();

// Hashing first gives both sides equal length, so the comparison leaks neither length nor content.
const same = (a: Buffer, b: Buffer) => timingSafeEqual(a, b);

export function authenticate(tokens: { agent: string; manager: string }): RequestHandler {
  const agent = digest(tokens.agent);
  const manager = digest(tokens.manager);
  return (req: Request, _res: Response, next: NextFunction) => {
    const header = req.header('authorization') ?? '';
    const m = /^Bearer\s+(\S+)$/i.exec(header);
    if (!m) return next(new AuthenticationError());
    const given = digest(m[1]!);
    // Both comparisons always run so timing does not reveal which role a token almost matched.
    const isManager = same(given, manager);
    const isAgent = same(given, agent);
    if (isManager) req.role = 'manager';
    else if (isAgent) req.role = 'agent';
    else return next(new AuthenticationError());
    next();
  };
}

export const requireManager: RequestHandler = (req, _res, next) => {
  if (req.role !== 'manager') return next(new ForbiddenError('This action needs the manager role'));
  next();
};
