import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectRoot } from '../../src/config';

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}
const src = (d: string) => files(path.join(projectRoot, 'src', d));
const read = (f: string) => fs.readFileSync(f, 'utf8');
const rel = (f: string) => path.relative(projectRoot, f).replace(/\\/g, '/');

// The code a model run depends on. It must not be able to see the answer key.
const AI_PATH = ['ai', 'policy', 'guardrails', 'retrieval', 'llm'];

describe('architecture rules', () => {
  it('the AI path never touches labels, eval cases or the eval module', () => {
    const forbidden = [/ticket_labels/i, /eval_cases/i, /\bexpected_[a-z]+/i, /from\s+['"][^'"]*\/eval(?:\/|['"])/, /require\(\s*['"][^'"]*\/eval/];
    const hits: string[] = [];
    for (const d of AI_PATH) {
      for (const f of src(d)) {
        const text = read(f);
        for (const re of forbidden) if (re.test(text)) hits.push(`${rel(f)} matches ${re}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('the AI path does not name the adversarial eval case ids', () => {
    const hits = AI_PATH.flatMap((d) => src(d)).filter((f) => /eval_00\d/.test(read(f))).map(rel);
    expect(hits).toEqual([]);
  });

  it('policy code has no clock access', () => {
    const hits = src('policy')
      .filter((f) => /Date\.now\(|new Date\(\s*\)|performance\.now/.test(read(f)))
      .map(rel);
    expect(hits).toEqual([]);
  });

  it('only the eval module and the seed loader read the label and case tables', () => {
    const allowed = new Set(['src/eval/cases.ts', 'src/seed/seed.ts', 'src/cli/seed.ts']);
    const hits = files(path.join(projectRoot, 'src'))
      .filter((f) => /ticket_labels|eval_cases/.test(read(f)) && !allowed.has(rel(f)))
      .map(rel);
    expect(hits).toEqual([]);
  });

  it('ticket responses select no label columns', () => {
    const hits = ['services/ticketService.ts', 'db/repos/tickets.ts', 'http/routes/tickets.ts']
      .map((f) => path.join(projectRoot, 'src', f))
      .filter((f) => /expected_/.test(read(f)))
      .map(rel);
    expect(hits).toEqual([]);
  });
});
