import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, projectRoot } from '../config';
import { createAiDeps } from '../composition';
import { migrate } from '../db/migrate';
import { connectWithRetry, createPool } from '../db/pool';
import { loadCases } from '../eval/cases';
import { renderConsole, renderMarkdown } from '../eval/report';
import { createEvalRun, executeEvalRun } from '../eval/runner';
import { seed } from '../seed/seed';

interface Args {
  cases?: string[];
  report: boolean;
  json?: string;
}

function parseArgs(argv: string[]): Args {
  const out: Args = { report: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--report') out.report = true;
    else if (a === '--cases') out.cases = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--json') out.json = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  return out;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const cfg = loadConfig();
  const pool = createPool(cfg.DATABASE_URL);
  try {
    await connectWithRetry(pool);
    await migrate(pool, cfg.MIGRATIONS_DIR);
    await seed(pool, cfg.DATA_DIR);

    const cases = await loadCases(pool, args.cases);
    if (args.cases && cases.length !== new Set(args.cases).size) {
      throw new Error(`Unknown case ids in --cases: ${args.cases.filter((id) => !cases.some((c) => c.case_id === id)).join(', ')}`);
    }
    const deps = createAiDeps(cfg, pool);
    const id = await createEvalRun(pool, deps.llm.providerName, deps.llm.model, cases.length);
    const run = await executeEvalRun(deps, id, cases, cfg.LLM_MAX_CALLS_PER_EVAL);

    console.log(renderConsole(run));
    if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(run, null, 2) + '\n');
    if (args.report) fs.writeFileSync(path.join(projectRoot, 'docs', 'EVALUATION_REPORT.md'), renderMarkdown(run));
    // Failing cases are results; only a crash of the run itself is a failure of this command.
    return run.status === 'completed' ? 0 : 1;
  } finally {
    await pool.end();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
