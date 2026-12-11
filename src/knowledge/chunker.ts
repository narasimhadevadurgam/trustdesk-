export interface Chunk {
  ordinal: number;
  heading: string;
  content: string;
}

const META_LINE = /^(?:Doc ID|Audience|Version):/i;

// Splits on "## " headings. Text before the first heading becomes an "Overview"
// chunk, minus the title and metadata lines that carry no policy content.
export function chunkMarkdown(markdown: string): Chunk[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections: { heading: string; body: string[] }[] = [{ heading: 'Overview', body: [] }];
  for (const line of lines) {
    const h = /^##\s+(.+)$/.exec(line);
    if (h) sections.push({ heading: h[1]!.trim(), body: [] });
    else sections[sections.length - 1]!.body.push(line);
  }
  const chunks: Chunk[] = [];
  for (const s of sections) {
    const body = s.body
      .filter((l) => !(s.heading === 'Overview' && (/^#\s/.test(l) || META_LINE.test(l.trim()))))
      .join('\n')
      .trim();
    if (!body) continue;
    chunks.push({ ordinal: chunks.length, heading: s.heading, content: body });
  }
  return chunks;
}
