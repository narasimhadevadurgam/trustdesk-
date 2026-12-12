import { z } from 'zod';

// Enum-like fields stay strings here: enforceTriage coerces invalid values and records it,
// instead of failing the whole run on one bad word.
export const triageOutputSchema = z.object({
  category: z.string(),
  priority: z.string(),
  sentiment: z.string(),
  should_escalate: z.boolean(),
  reason_summary: z.string().max(1000),
});
export type TriageOutput = z.infer<typeof triageOutputSchema>;

export const proposedActionSchema = z.object({
  tool_name: z.string().max(100),
  payload: z.record(z.string(), z.unknown()).optional(),
  reason: z.string().max(500).optional(),
});
export type ProposedAction = z.infer<typeof proposedActionSchema>;

export const draftOutputSchema = z.object({
  body: z.string().min(1).max(8000),
  citations: z.array(z.string().max(100)).max(20),
  recommended_actions: z.array(proposedActionSchema).max(10),
  should_escalate: z.boolean(),
  refusal: z.boolean().optional(),
});
export type DraftOutput = z.infer<typeof draftOutputSchema>;
