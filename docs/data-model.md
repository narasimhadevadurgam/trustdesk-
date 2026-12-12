# TrustDesk data model

Postgres tables, created by the SQL files in `migrations/` (applied in order by `src/db/migrate.ts`).

## Core (`001_core.sql`)

- `customers`: id, name, email, `tier` (standard, silver, gold), country, verified, tags.
- `orders`: belongs to a customer. Status, placed and delivered dates, `eligible_return_until`, total (integer, INR), payment status, tracking number, `items` (jsonb).
- `tickets`: belongs to a customer and optionally an order. Channel (email, chat), subject, body, `created_at`, plus the latest triage result (`triage_*` columns and the run that produced it). Policy date windows are computed from `created_at`.
- `ticket_labels`: expected category, priority, sentiment, escalation and actions per ticket. Kept apart from `tickets` because only the eval runner reads it.
- `tool_catalog`: tool name, risk level, whether human approval is required, allowed categories, required fields, and `metadata` (for example the coupon `max_amount_inr`).

## Knowledge (`002_knowledge.sql`)

- `knowledge_documents`: doc id, title, version, audience, full content, checksum, and `quarantined` with `quarantine_reasons` set by the document scanner at ingest.
- `knowledge_chunks`: chunks of a document with heading, content, an embedding and a generated full-text `tsv` column (GIN index). Chunks of quarantined documents are stored for audit but excluded from retrieval.

## AI runs (`003_ai.sql`)

- `agent_runs`: one row per triage, draft or eval case. Records provider, model, latency, LLM call count, token usage, retrieved doc ids, tool calls, guardrail results, output and error. Status is completed, escalated, refused or failed.
- `draft_replies`: the reply body, citations, recommended actions, escalation flag and guard flags, linked to its run.

## Actions (`004_actions.sql`)

- `tool_action_requests`: requested tool, payload, risk level, approval requirement, status (approval_required, approved, rejected, executed, failed), the idempotency key (unique) and a request fingerprint. A partial unique index allows only one live replacement per order and SKU.
- `approvals`: one decision per action, with the reviewer and reason.
- `replacement_orders`: the record written when a replacement action executes. One per action.

## Evaluation (`005_eval.sql`)

- `eval_cases`: case id, ticket, input and expected outcome.
- `eval_runs`: provider, model, timing, metrics and per-case results. A partial unique index allows one running eval at a time.
