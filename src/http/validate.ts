import { z } from 'zod';
import { ValidationError } from '../errors';

export const ID = {
  ticket: /^tkt_[A-Za-z0-9_-]{1,40}$/,
  doc: /^[A-Za-z0-9._-]{1,64}$/,
  action: /^act_[a-f0-9]{12}$/,
  run: /^run_[a-f0-9]{12}$/,
  evalRun: /^evr_[a-f0-9]{12}$/,
};

/** Parses with zod and turns failures into the uniform 400 body. */
export function parse<S extends z.ZodType>(schema: S, data: unknown, where: string): z.infer<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const details = r.error.issues.map((i) => ({ path: [where, ...i.path].join('.'), message: i.message }));
  const first = details[0];
  throw new ValidationError(first ? `${first.path}: ${first.message}` : `${where} is invalid`, details);
}

export function pathId(value: unknown, re: RegExp, name: string): string {
  if (typeof value !== 'string' || !re.test(value)) {
    throw new ValidationError(`${name} has an invalid format`, [{ path: `params.${name}`, message: 'invalid format' }]);
  }
  return value;
}
