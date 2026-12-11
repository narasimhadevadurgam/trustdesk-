import type { CatalogTool } from '../../policy/actionRules';
import type { Db } from './db';

export async function loadCatalog(db: Db): Promise<Map<string, CatalogTool>> {
  const { rows } = await db.query<{
    tool_name: string;
    description: string;
    risk_level: string;
    requires_human_approval: boolean;
    allowed_categories: string[];
    required_fields: string[];
    metadata: { max_amount_inr?: number } | null;
  }>('SELECT * FROM tool_catalog ORDER BY tool_name');
  return new Map(
    rows.map((r) => [
      r.tool_name,
      {
        tool_name: r.tool_name,
        description: r.description,
        risk_level: r.risk_level,
        requires_human_approval: r.requires_human_approval,
        allowed_categories: r.allowed_categories,
        required_fields: r.required_fields,
        max_amount_inr: r.metadata?.max_amount_inr,
      },
    ]),
  );
}
