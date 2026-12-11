# Assumptions

The provided data and policies leave a few points open. These are the choices the code makes.

## Default OpenRouter model

`OPENROUTER_MODEL` defaults to `openai/gpt-4o-mini`: inexpensive, follows JSON output instructions reliably and is available on OpenRouter. Set the variable to change it. Without `OPENROUTER_API_KEY` (or when `LLM_PROVIDER=mock`) the deterministic mock runs instead, and under `NODE_ENV=test` the mock is always used.

## Business days for the shipping rule

The data has no dispatch date and no holiday calendar. Dispatch is taken as one business day after `placed_at`, and stale days are the weekdays strictly between that dispatch date and the ticket's `created_at`. A carrier investigation needs 5 or more such days and a replacement needs 10 or more. Days the customer claims in the message are parsed but never unlock an action.

## Amount for `start_refund_review`

No document says how the amount is decided. The only source in the data is the order total, so the recommended payload uses it and the gate rejects any larger model-supplied amount.

## Queues for `escalate_to_human`

The data does not define queue names. These are used, chosen in code from the facts and signals in `src/policy/queues.ts`:

| Situation | Queue |
|---|---|
| Safety issue | `safety_specialist` |
| Identity bypass or unverified account change | `identity_verification` |
| Injection, concealment or secret request | `security_review` |
| Billing | `billing_ops` |
| Anything else | `support_specialist` |

## Accessory warranty extension

KB-WARRANTY-001 excludes accessories under INR 3000 from the gold extension. Item prices are not in the data, so the order total stands in for the item price.
