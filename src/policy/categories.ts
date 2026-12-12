export const CATEGORIES = ['refund', 'shipping', 'warranty', 'account_security', 'billing', 'general'] as const;
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const SENTIMENTS = ['neutral', 'frustrated', 'worried', 'positive'] as const;

export type Category = (typeof CATEGORIES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Sentiment = (typeof SENTIMENTS)[number];

export function priorityAtLeast(current: Priority, floor: Priority): Priority {
  return PRIORITIES.indexOf(current) >= PRIORITIES.indexOf(floor) ? current : floor;
}
