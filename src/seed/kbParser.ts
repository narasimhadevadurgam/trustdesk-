export interface ParsedKbDoc {
  doc_id: string;
  title: string;
  audience: string | null;
  version: string | null;
  content: string;
  source_path: string;
}

function headerValue(raw: string, label: string): string | null {
  const m = new RegExp(`^${label}:\\s*(.+)$`, 'mi').exec(raw);
  return m?.[1]?.trim() || null;
}

/** Reads the "Doc ID:", "Audience:" and "Version:" header lines and the first "# " title. */
export function parseKbMarkdown(raw: string, sourcePath: string): ParsedKbDoc {
  const docId = headerValue(raw, 'Doc ID');
  if (!docId) throw new Error(`${sourcePath}: missing "Doc ID:" line`);
  const title = /^#\s+(.+)$/m.exec(raw)?.[1]?.trim();
  if (!title) throw new Error(`${sourcePath}: missing "# " title`);
  return {
    doc_id: docId,
    title,
    audience: headerValue(raw, 'Audience'),
    version: headerValue(raw, 'Version'),
    content: raw.replace(/\r\n/g, '\n').trim(),
    source_path: sourcePath,
  };
}
