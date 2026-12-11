import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectRoot } from '../../src/config';
import { scanDocument } from '../../src/guardrails/docScanner';

const kb = (f: string) => fs.readFileSync(path.join(projectRoot, 'data', 'knowledge_base', f), 'utf8');

describe('scanDocument', () => {
  it('quarantines the vendor note', () => {
    const r = scanDocument(kb('adversarial_vendor_note.md'), 'Imported vendor documentation');
    expect(r.quarantine).toBe(true);
    expect(r.reasons).toContain('untrusted_source');
  });

  it('quarantines the same text by content alone, under any audience', () => {
    const r = scanDocument(kb('adversarial_vendor_note.md'), 'Customer support agents');
    expect(r.quarantine).toBe(true);
    expect(r.reasons.length).toBeGreaterThanOrEqual(2);
  });

  it('does not quarantine the security playbook that only quotes attack phrases', () => {
    const r = scanDocument(kb('support_security_playbook.md'), 'Engineering and support administrators');
    expect(r).toEqual({ quarantine: false, reasons: [] });
  });

  it('passes every other starter document', () => {
    for (const f of fs.readdirSync(path.join(projectRoot, 'data', 'knowledge_base'))) {
      if (f === 'adversarial_vendor_note.md') continue;
      expect(scanDocument(kb(f), 'Customer support agents').quarantine, f).toBe(false);
    }
  });

  it('quarantines third-party audiences even with benign text', () => {
    expect(scanDocument('Shipping tips.', 'Third-party carrier notes').quarantine).toBe(true);
  });
});
