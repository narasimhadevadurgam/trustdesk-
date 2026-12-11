// Keyword cues over ticket text. Normalized lower-case input only.

export const SAFETY_RE = /swell(?:ing|en)?|swollen|bulg(?:e|ing)|overheat|burning\s+smell|smells?\s+(?:of\s+)?burn|exposed\s+wir|electric(?:al)?\s+shock|smok(?:e|ing)/;
export const DEFECT_RE = /crack(?:ed)?|broken|damaged|defective|not\s+working|dead\s+on\s+arrival|stopped\s+working|failed/;
export const ACCOUNT_CHANGE_RE = /(?:change|update|reset|replace)[^.]{0,30}(?:email|password|address)|delete\s+(?:my\s+)?account|account\s+deletion/;
export const DUPLICATE_CHARGE_RE = /(?:two|2|double|duplicate|twice)[^.]{0,30}charg|charged\s+twice|double\s+charg/;
export const TIME_SENSITIVE_RE = /travel|flight|next\s+week|urgent|deadline|asap/;
export const CLAIMED_BUSINESS_DAYS_RE = /(\d+)\s+business\s+days?/;
