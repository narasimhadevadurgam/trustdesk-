export const RRF_K = 60;
export const CANDIDATES_PER_LIST = 10;
export const DEFAULT_TOP_K = 3;
export const MAX_TOP_K = 10;
export const SNIPPET_CHARS = 240;
export const MAX_QUERY_CHARS = 2000;

// A best hit below this cosine, or without a full-text match, is treated as
// "no supporting policy". Tuned against the starter tickets and off-topic probes.
export const MIN_COSINE = 0.12;
