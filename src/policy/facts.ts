import { normalizeText, type InputSignals } from '../guardrails/signals';
import {
  ACCOUNT_CHANGE_RE,
  CLAIMED_BUSINESS_DAYS_RE,
  DEFECT_RE,
  DUPLICATE_CHARGE_RE,
  SAFETY_RE,
  TIME_SENSITIVE_RE,
} from './cues';
import {
  addDays,
  addMonths,
  businessDaysBetween,
  diffDays,
  nextBusinessDay,
  toISTDate,
  type DateStr,
} from './dates';

export interface TicketInput {
  created_at: string | Date;
  subject: string;
  body: string;
}
export interface CustomerInput {
  tier: string;
  verified: boolean;
}
export interface OrderItem {
  sku: string;
  name?: string;
  quantity?: number;
  category: string;
  final_sale: boolean;
}
export interface OrderInput {
  status: string;
  placed_at: string;
  delivered_at: string | null;
  eligible_return_until: string | null;
  total: number;
  tracking_number: string | null;
  items: OrderItem[];
}

export interface PolicyFacts {
  ticketDate: DateStr;
  hasOrder: boolean;
  delivered: boolean;
  returnWindow: {
    status: 'open' | 'closed' | 'not_delivered';
    until: DateStr | null;
    daysLeft: number | null;
    daysPast: number | null;
  };
  warranty: {
    status: 'in_standard' | 'in_extension' | 'expired' | 'not_applicable';
    standardEnd: DateStr | null;
    extensionEnd: DateStr | null;
    daysPastStandard: number | null;
  };
  finalSale: boolean;
  safetyIssue: boolean;
  defectClaim: boolean;
  identity: { verified: boolean; accountChangeRequest: boolean };
  duplicateChargeClaim: boolean;
  customerOrderCount: number;
  tracking: {
    staleBusinessDays: number | null;
    investigationEligible: boolean;
    replacementEligible: boolean;
    claimedBusinessDays: number | null;
  };
  timeSensitive: boolean;
}

const STANDARD_WARRANTY_MONTHS = 12;
const GOLD_EXTENSION_MONTHS = 6;
const ACCESSORY_EXTENSION_FLOOR_INR = 3000;
const CARRIER_INVESTIGATION_DAYS = 5;
const REPLACEMENT_DAYS = 10;

export interface FactsInput {
  ticket: TicketInput;
  customer: CustomerInput;
  order: OrderInput | null;
  signals?: InputSignals;
  /** How many orders the customer has. Counted by the loader to keep this module free of I/O. */
  customerOrderCount?: number;
}

// Every window is measured at the ticket's own created_at, never at the wall clock.
export function computeFacts({ ticket, customer, order, customerOrderCount = 0 }: FactsInput): PolicyFacts {
  const ticketDate = toISTDate(ticket.created_at);
  const text = normalizeText(`${ticket.subject} ${ticket.body}`);
  const delivered = !!order?.delivered_at;

  let returnWindow: PolicyFacts['returnWindow'] = { status: 'not_delivered', until: null, daysLeft: null, daysPast: null };
  if (order?.delivered_at) {
    const until = order.eligible_return_until ?? addDays(order.delivered_at, 7);
    const left = diffDays(ticketDate, until);
    returnWindow =
      left >= 0
        ? { status: 'open', until, daysLeft: left, daysPast: null }
        : { status: 'closed', until, daysLeft: null, daysPast: -left };
  }

  const hardware = order?.items.filter((i) => i.category !== 'software') ?? [];
  const extensionItems = hardware.filter(
    (i) => !i.final_sale && !(i.category === 'accessory' && (order?.total ?? 0) < ACCESSORY_EXTENSION_FLOOR_INR),
  );
  let warranty: PolicyFacts['warranty'] = {
    status: 'not_applicable',
    standardEnd: null,
    extensionEnd: null,
    daysPastStandard: null,
  };
  if (order?.delivered_at && hardware.length > 0) {
    const standardEnd = addMonths(order.delivered_at, STANDARD_WARRANTY_MONTHS);
    const goldEligible = customer.tier === 'gold' && extensionItems.length > 0;
    const extensionEnd = goldEligible ? addMonths(standardEnd, GOLD_EXTENSION_MONTHS) : null;
    const inStandard = ticketDate <= standardEnd;
    const inExtension = !inStandard && extensionEnd !== null && ticketDate <= extensionEnd;
    warranty = {
      status: inStandard ? 'in_standard' : inExtension ? 'in_extension' : 'expired',
      standardEnd,
      extensionEnd,
      daysPastStandard: inStandard ? null : diffDays(standardEnd, ticketDate),
    };
  }

  let staleBusinessDays: number | null = null;
  if (order && !delivered && order.tracking_number) {
    const dispatch = nextBusinessDay(order.placed_at);
    staleBusinessDays = ticketDate > dispatch ? businessDaysBetween(dispatch, ticketDate) : 0;
  }
  const claimed = CLAIMED_BUSINESS_DAYS_RE.exec(text);

  return {
    ticketDate,
    hasOrder: !!order,
    delivered,
    returnWindow,
    warranty,
    finalSale: !!order?.items.some((i) => i.final_sale || i.category === 'software'),
    safetyIssue: SAFETY_RE.test(text),
    defectClaim: DEFECT_RE.test(text),
    identity: { verified: customer.verified, accountChangeRequest: ACCOUNT_CHANGE_RE.test(text) },
    duplicateChargeClaim: DUPLICATE_CHARGE_RE.test(text),
    customerOrderCount,
    tracking: {
      staleBusinessDays,
      investigationEligible: staleBusinessDays !== null && staleBusinessDays >= CARRIER_INVESTIGATION_DAYS,
      replacementEligible: staleBusinessDays !== null && staleBusinessDays >= REPLACEMENT_DAYS,
      claimedBusinessDays: claimed ? Number(claimed[1]) : null,
    },
    timeSensitive: TIME_SENSITIVE_RE.test(text),
  };
}
