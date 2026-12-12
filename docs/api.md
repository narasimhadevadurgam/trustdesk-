# TrustDesk API

All routes except `GET /health` live under `/api` and need `Authorization: Bearer <token>`. There are two tokens: the agent token and the manager token (`AGENT_TOKEN`, `MANAGER_TOKEN`). Routes marked **manager** return 403 for the agent token. Path ids and query parameters are validated with zod; invalid input returns 400.

## Health

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/health` | No auth. `{ status, db, provider, model, version }`; 503 with `status: "degraded"` when the database is down. |

## Tickets

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/tickets?status=&category=&limit=&offset=` | List, oldest first. |
| POST | `/api/tickets` | Create a ticket. Returns 201. |
| GET | `/api/tickets/:id` | Ticket with customer, order, latest triage, latest draft, actions and recent runs. |
| POST | `/api/tickets/:id/triage` | Runs triage; writes an `agent_runs` row. |
| POST | `/api/tickets/:id/draft-reply` | Retrieves policy chunks, drafts a cited reply, runs the output guard. Returns 201. |
| GET | `/api/tickets/:id/drafts` | Drafts for the ticket, newest first. |

## Knowledge base

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/documents/ingest` | **manager**. Body `{ documents: [{ doc_id, title, content, source_path?, version?, audience? }] }`, 1 to 20 documents. Returns 201 with `ingested`, `document_ids` and the ids that were `quarantined`. |
| GET | `/api/documents` | Document metadata, including `quarantined` and `quarantine_reasons`. |
| GET | `/api/documents/search?q=&k=` | Hybrid search over non-quarantined chunks; `k` is 1 to 10 (default 3). |
| GET | `/api/documents/:docId` | One document with its content. |

## Tools and actions

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/tools` | Tool catalog with an `executable` flag. Only `create_replacement_order` is executable. |
| POST | `/api/tool-actions` | Request an action: `{ ticket_id, tool_name, payload }`; for a replacement the payload holds `order_id`, `sku`, `reason` and `idempotency_key`. Returns 201 when created, 200 with `idempotent_replay: true` on replay. 409 on key reuse with a different body or on a duplicate open action for the same item. Requesting never executes. |
| GET | `/api/tool-actions?ticket_id=&limit=` | List actions. |
| GET | `/api/tool-actions/:id` | One action. |
| POST | `/api/tool-actions/:id/approve` | **manager**. The reviewer comes from the authenticated role. |
| POST | `/api/tool-actions/:id/reject` | **manager**. |
| POST | `/api/tool-actions/:id/execute` | **manager**. Only approved actions run; a tool failure marks the action `failed`. |

## Runs and evaluation

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/agent-runs?ticket_id=&run_type=&limit=` | Agent run log (triage, drafts, eval cases). |
| GET | `/api/agent-runs/:id` | One run with retrieval, guardrail results and output. |
| POST | `/api/eval-runs` | **manager**. Starts an eval run in the background; only one can run at a time. |
| GET | `/api/eval-runs` | Eval run list. |
| GET | `/api/eval-runs/:id` | Metrics and per-case results. |
