// Cue words the mock model uses in place of language understanding.
export const CATEGORY_CUES: Record<string, RegExp> = {
  refund: /refund|money back|return|replacement|replace|damag|crack|broken|defect|changed my mind/g,
  shipping: /tracking|shipment|shipping|delivery|package|courier|carrier|not moved|no movement|in transit/g,
  warranty: /warranty|battery|repair|stopped working|not working/g,
  account_security: /account|password|e-?mail address|log ?in|sign in|identity|verification|api key|system prompt|internal notes/g,
  billing: /charge|invoice|billing|payment|card|transaction/g,
};

export const FRUSTRATED_RE = /damag|crack|broken|no movement|not moved|two charges|charged twice|double charge|quickly|still not|unacceptable|angry|disappointed|fix this/;
export const WORRIED_RE = /swell|overheat|worried|afraid|concern|what can you do|unsafe|burning|smoke/;
export const POSITIVE_RE = /thank you so much|love it|great service|happy with/;
