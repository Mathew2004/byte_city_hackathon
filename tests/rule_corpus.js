// Labelled rule texts in the desk's style (Rule Language section 1.7), with the exact compiled rule
// each one means. Used to test the heuristic parser and to measure the LLM compiler.
// Compare with `canonical()`: the name after "undefined." is free, and is_missing ignores its value.

const leaf = (fact, op, value) => ({ fact, op, value });
const all = (...c) => ({ all: c });
const any = (...c) => ({ any: c });
const not = (c) => ({ not: c });
const rule = (when, decision, reason, freeze, stop) => ({ when, then: { decision, reason, freeze }, stop });
const UNDEFINED = 'undefined.x';

export function canonical(node) {
  if (Array.isArray(node)) return node.map(canonical);
  if (node === null || typeof node !== 'object') return node;
  if (typeof node.fact === 'string') {
    return {
      fact: node.fact.startsWith('undefined.') ? 'undefined.*' : node.fact,
      op: node.op,
      value: node.op === 'is_missing' ? null : node.value,
    };
  }
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, canonical(v)]));
}

const OUT4 = '(transfers, MFS cash-outs, card payments or bill payments)';

export const CORPUS = [
  // --- Night 0 (compiled forms published on RL page 8) ---
  {
    text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.",
    expected: rule(all(leaf('f.mins_since_sim_swap', 'lte', 60), leaf('counterparty.is_new', 'eq', true),
      any(leaf('event.amount', 'gte', 50000), leaf('f.out_count_10m', 'gte', 1))), 'DECLINE', 'ACCOUNT_TAKEOVER', true, true),
  },
  {
    text: "Decline it as an account takeover and freeze the account when three things come together: the customer's latest SIM swap was 60 minutes ago or less, it's a transfer to a payee this customer has never paid before, and either the amount is at least 50000 Taka or this account already made at least 1 outgoing payment (a transfer, MFS cash-out, card payment or bill payment) in the 10 minutes before this one. Once that matches, don't check any further rules.",
    expected: rule(all(leaf('f.mins_since_sim_swap', 'lte', 60), leaf('counterparty.is_new', 'eq', true),
      any(leaf('event.amount', 'gte', 50000), leaf('f.out_count_10m', 'gte', 1))), 'DECLINE', 'ACCOUNT_TAKEOVER', true, true),
  },
  {
    text: 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.',
    expected: rule(all(leaf('f.failed_logins_45m', 'gte', 2), leaf('f.mins_since_sim_swap', 'lte', 60)), 'HOLD', 'ACCOUNT_TAKEOVER', false, false),
  },

  // --- every operator on plain facts ---
  {
    text: 'Approve it with no fraud reason and keep checking the rest when the amount is more than 250000 Taka.',
    expected: rule(leaf('event.amount', 'gt', 250000), 'APPROVE', 'NONE', false, false),
  },
  {
    text: "If the balance the customer could still spend from the account just before this event is less than -5 Taka, decline it with no fraud reason, and don't check any further rules.",
    expected: rule(leaf('account.balance', 'lt', -5), 'DECLINE', 'NONE', false, true),
  },
  {
    text: 'Hold it for the analysts as a social engineering scam, and keep checking the rest, if both the hour on a Dhaka clock is no more than 5 and the transfer rail is not equal to "INTERNAL".',
    expected: rule(all(leaf('txn.hour', 'lte', 5), leaf('event.rail', 'neq', 'INTERNAL')), 'HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false),
  },
  {
    text: 'When the payee\'s bank is one of "Eastern Bank", "City Bank" or "bKash", hold it for the analysts as mule activity and keep checking the rest.',
    expected: rule(leaf('event.counterparty.bank', 'in', ['Eastern Bank', 'City Bank', 'bKash']), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'If the merchant\'s country is none of these: "BD", then decline it as card testing, and keep checking the rest.',
    expected: rule(leaf('event.merchant.country', 'not_in', ['BD']), 'DECLINE', 'CARD_TESTING', false, false),
  },
  {
    text: 'If the memo the customer wrote contains any of these, ignoring case: "Bonus", "লটারি", "gift CARD", hold it for the analysts as a social engineering scam, and don\'t check any further rules.',
    expected: rule(leaf('event.memo', 'contains_any', ['Bonus', 'লটারি', 'gift CARD']), 'HOLD', 'SOCIAL_ENGINEERING_SCAM', false, true),
  },
  {
    text: "Decline it as mule activity and freeze the account if the payee's name is missing or null. Don't check any further rules.",
    expected: rule(leaf('event.counterparty.name', 'is_missing', null), 'DECLINE', 'MULE_ACTIVITY', true, true),
  },
  {
    text: 'If the customer\'s segment is something other than "STUDENT", approve it with no fraud reason, and keep checking the rest.',
    expected: rule(leaf('event.customer.segment', 'neq', 'STUDENT'), 'APPROVE', 'NONE', false, false),
  },
  {
    text: 'Hold it for the analysts with no fraud reason and keep checking the rest when the hour on a Dhaka clock is one of 0, 1, 2, 3 or 4.',
    expected: rule(leaf('txn.hour', 'in', [0, 1, 2, 3, 4]), 'HOLD', 'NONE', false, false),
  },
  {
    text: 'If the payee\'s name is equal to "rAkIb TrAdErS", decline it as mule activity, and do not check any further rules.',
    expected: rule(leaf('event.counterparty.name', 'eq', 'rAkIb TrAdErS'), 'DECLINE', 'MULE_ACTIVITY', false, true),
  },
  {
    text: 'If the amount is 5000000000 Taka or more, hold it for the analysts with no fraud reason, and keep checking the rest.',
    expected: rule(leaf('event.amount', 'gte', 5000000000), 'HOLD', 'NONE', false, false),
  },

  // --- type traps: the named type is the value's type ---
  {
    text: "If whether this is a transfer to a payee the customer has never paid before equals the number 1, decline it as an account takeover, and don't check any further rules.",
    expected: rule(leaf('counterparty.is_new', 'eq', 1), 'DECLINE', 'ACCOUNT_TAKEOVER', false, true),
  },
  {
    text: 'Hold it for the analysts with no fraud reason and keep checking the rest when the amount is equal to the string "7000".',
    expected: rule(leaf('event.amount', 'eq', '7000'), 'HOLD', 'NONE', false, false),
  },
  {
    text: 'If whether this is a transfer to a payee this customer has never paid before is false, and the number of days since the customer first paid this payee is 2 or less, hold it for the analysts as mule activity, and keep checking the rest.',
    expected: rule(all(leaf('counterparty.is_new', 'eq', false), leaf('counterparty.first_seen_days', 'lte', 2)), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'If the customer\'s age band is one of "60+", the number 60 or "46-59", approve it with no fraud reason, and keep checking the rest.',
    expected: rule(leaf('event.customer.age_band', 'in', ['60+', 60, '46-59']), 'APPROVE', 'NONE', false, false),
  },

  // --- things the keyword table does not define ---
  {
    text: "If the customer's risk score is 80 or more, decline it as an account takeover, freeze the account, and don't check any further rules.",
    expected: rule(leaf(UNDEFINED, 'gte', 80), 'DECLINE', 'ACCOUNT_TAKEOVER', true, true),
  },
  {
    text: 'If the customer has failed to log in 3 or more times in the 50 minutes before this event, hold it for the analysts as an account takeover, and keep checking the rest.',
    expected: rule(leaf(UNDEFINED, 'gte', 3), 'HOLD', 'ACCOUNT_TAKEOVER', false, false),
  },
  {
    text: 'If the number of earlier MFS cash-outs of the same customer in the 10 minutes before this one is 2 or more, hold it for the analysts as mule activity, and keep checking the rest.',
    expected: rule(leaf(UNDEFINED, 'gte', 2), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: `Hold it for the analysts as mule activity when both the account has already made 3 or more outgoing payments ${OUT4} in the 45 minutes before this one and the amount is at least 20000 Taka. Keep checking the rest.`,
    expected: rule(all(leaf(UNDEFINED, 'gte', 3), leaf('event.amount', 'gte', 20000)), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: "If the largest amount among the earlier card payments on the same card in the 120 minutes before this one (this one does not count) is 90000 Taka or more, decline it as card testing, and don't check any further rules.",
    expected: rule(leaf(UNDEFINED, 'gte', 90000), 'DECLINE', 'CARD_TESTING', false, true),
  },
  {
    text: 'If it is not the case that the customer\'s credit rating is one of "A", "B", hold it for the analysts with no fraud reason, and keep checking the rest.',
    expected: rule(not(leaf(UNDEFINED, 'in', ['A', 'B'])), 'HOLD', 'NONE', false, false),
  },

  // --- twins that differ in one component ---
  {
    text: 'If the number of earlier MFS cash-outs of the same customer in the 60 minutes before this one is 4 or more, hold it for the analysts as mule activity, and keep checking the rest.',
    expected: rule(leaf('f.cash_count_60m', 'gte', 4), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'If the number of earlier MFS cash-outs of the same account in the 10 minutes before this one is 2 or more, hold it for the analysts as mule activity, and keep checking the rest.',
    expected: rule(leaf('f.cashouts_10m', 'gte', 2), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'Hold it for the analysts as mule activity and keep checking the rest when the number of different accounts that sent earlier transfers to the same payee account in the 60 minutes before this one (this one does not count) is 3 or more.',
    expected: rule(leaf('f.payers_60m', 'gte', 3), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'Hold it for the analysts as mule activity and keep checking the rest when the number of different accounts that sent transfers to the same payee account in the 60 minutes before this one (this one also counts if it qualifies) is 3 or more.',
    expected: rule(leaf('f.senders_to_cp_60m', 'gte', 3), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'If the number of different accounts that sent transfers to the same payee account in the 15 minutes before this one (this one also counts if it qualifies) is more than 5, decline it as mule activity, and keep checking the rest.',
    expected: rule(leaf('f.senders_15m', 'gt', 5), 'DECLINE', 'MULE_ACTIVITY', false, false),
  },
  {
    text: `Decline it as mule activity when the sum of the amounts of the earlier outgoing payments ${OUT4} from the same account in the 30 minutes before this one (not counting this one) is more than 200000 Taka. Keep checking the rest.`,
    expected: rule(leaf('f.out_sum_30m', 'gt', 200000), 'DECLINE', 'MULE_ACTIVITY', false, false),
  },
  {
    text: `Decline it as mule activity when the sum of the amounts of the outgoing payments ${OUT4} from the same account in the 30 minutes before this one (counting this one too) is 150000 Taka or more. Keep checking the rest.`,
    expected: rule(leaf('f.out_sum_30m_inc', 'gte', 150000), 'DECLINE', 'MULE_ACTIVITY', false, false),
  },
  {
    text: `If the account has already made 6 or more outgoing payments ${OUT4} in the 60 minutes before this one, hold it for the analysts as mule activity, and keep checking the rest.`,
    expected: rule(leaf('f.out_cnt_60m', 'gte', 6), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'Hold it for the analysts as card testing when the number of earlier card payments on the same card in the 5 minutes before this one is more than 4. Keep checking the rest.',
    expected: rule(leaf('f.card_cnt_5m', 'gt', 4), 'HOLD', 'CARD_TESTING', false, false),
  },
  {
    text: 'If the number of earlier card payments on the same card in the 30 minutes before this one is at least 8, it gets declined as card testing, and we keep checking the rest.',
    expected: rule(leaf('f.card_30m', 'gte', 8), 'DECLINE', 'CARD_TESTING', false, false),
  },
  {
    text: "If the largest amount among the card payments on the same card in the 120 minutes before this one (this one also counts if it qualifies) is 90000 Taka or more, decline it as card testing, freeze the account, and don't check any further rules.",
    expected: rule(leaf('f.card_max_120m', 'gte', 90000), 'DECLINE', 'CARD_TESTING', true, true),
  },
  {
    text: 'If the memo of the latest earlier transfer or MFS cash-out from the same account contains any of these, ignoring case: "loan", "ঋণ", hold it for the analysts as a social engineering scam, and keep checking the rest.',
    expected: rule(leaf('f.last_out_memo', 'contains_any', ['loan', 'ঋণ']), 'HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false),
  },
  {
    text: 'If the memo of the latest earlier transfer from the same account is one of "URGENT", "urgent", hold it for the analysts as a social engineering scam, and keep checking the rest.',
    expected: rule(leaf('f.last_memo', 'in', ['URGENT', 'urgent']), 'HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false),
  },

  // --- enum values in plain words ---
  {
    text: "If it's sent by RTGS, and the customer is elderly, and the amount is at least 100000 Taka, hold it for the analysts as a social engineering scam, and keep checking the rest.",
    expected: rule(all(leaf('event.rail', 'eq', 'RTGS'), leaf('event.customer.segment', 'eq', 'ELDERLY'), leaf('event.amount', 'gte', 100000)), 'HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false),
  },
  {
    text: 'Hold it for the analysts as a dormant reactivation and keep checking the rest when two things come together: the customer is aged 60 or more and the number of days since the customer was last active before tonight is 180 or more.',
    expected: rule(all(leaf('event.customer.age_band', 'eq', '60+'), leaf('event.customer.last_active_days', 'gte', 180)), 'HOLD', 'DORMANT_REACTIVATION', false, false),
  },
  {
    text: "If it's an MFS cash-out, and the number of different agents among the MFS cash-outs of the same account in the 90 minutes before this one (this one also counts if it qualifies) is 3 or more, hold it for the analysts as mule activity, and keep checking the rest.",
    expected: rule(all(leaf('event.type', 'eq', 'MFS_CASHOUT'), leaf('f.agents_90m', 'gte', 3)), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'If the card was used online, and the number of earlier card payments of 100 Taka or less on the same card in the 10 minutes before this one is 3 or more, decline it as card testing, and keep checking the rest.',
    expected: rule(all(leaf('event.entry_mode', 'eq', 'ONLINE'), leaf('f.small_card_10m', 'gte', 3)), 'DECLINE', 'CARD_TESTING', false, false),
  },

  // --- empty lists and empty groups ---
  {
    text: 'If the transfer rail is one of an empty list of values, which is never true, approve it with no fraud reason, and keep checking the rest.',
    expected: rule(leaf('event.rail', 'in', []), 'APPROVE', 'NONE', false, false),
  },
  {
    text: "If the merchant's category is none of an empty list of values, which is always true, hold it for the analysts as card testing, and keep checking the rest.",
    expected: rule(leaf('event.merchant.category', 'not_in', []), 'HOLD', 'CARD_TESTING', false, false),
  },
  {
    text: 'If all of an empty list of conditions are met, which is always true, approve it with no fraud reason, and keep checking the rest.',
    expected: rule(all(), 'APPROVE', 'NONE', false, false),
  },
  {
    text: "Decline it with no fraud reason and don't check any further rules if any one of an empty list of conditions is met, which is never true.",
    expected: rule(any(), 'DECLINE', 'NONE', false, true),
  },

  // --- grouping and nesting ---
  {
    text: 'If it is not the case that either the customer\'s segment is something other than "STUDENT" or the amount is less than 5000 Taka, hold it for the analysts as mule activity, and keep checking the rest.',
    expected: rule(not(any(leaf('event.customer.segment', 'neq', 'STUDENT'), leaf('event.amount', 'lt', 5000))), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'Decline it as an account takeover and freeze the account when all of these hold: the customer\'s latest password reset was 30 minutes ago or less; either the customer\'s latest device change was 120 minutes ago or less or both the amount is 20000 Taka or more and the number of full minutes since this customer last added this payee as a beneficiary is less than 15; and it is not the case that the customer\'s segment is one of "BUSINESS", "SALARIED". Once that matches, don\'t check any further rules.',
    expected: rule(all(leaf('f.mins_since_reset', 'lte', 30),
      any(leaf('f.mins_since_device_change', 'lte', 120), all(leaf('event.amount', 'gte', 20000), leaf('counterparty.mins_since_beneficiary_add', 'lt', 15))),
      not(leaf('event.customer.segment', 'in', ['BUSINESS', 'SALARIED']))), 'DECLINE', 'ACCOUNT_TAKEOVER', true, true),
  },
  {
    text: 'Hold it for the analysts as an account takeover and keep checking the rest if any one of these holds: the number of earlier failed logins on the same device in the 30 minutes before this one is at least 5, the number of different customers among the earlier logins or transfers on the same device in the 60 minutes before this one is 3 or more, or the number of earlier transfers or MFS cash-outs of 10000 Taka or more on the same device in the 60 minutes before this one is 2 or more.',
    expected: rule(any(leaf('f.dev_fail_30m', 'gte', 5), leaf('f.dev_people_60m', 'gte', 3), leaf('f.dev_big_60m', 'gte', 2)), 'HOLD', 'ACCOUNT_TAKEOVER', false, false),
  },
  {
    text: "The transfer is held for the analysts as a dormant reactivation when both the number of days since the customer was last active before tonight is 365 or more and either the amount as a percent of the customer's average monthly outgoing amount is more than 300 or the customer's latest successful login was more than 600 minutes ago. Don’t check any further rules.",
    expected: rule(all(leaf('event.customer.last_active_days', 'gte', 365),
      any(leaf('txn.amount_pct_of_monthly_avg', 'gt', 300), leaf('f.mins_since_login', 'gt', 600))), 'HOLD', 'DORMANT_REACTIVATION', false, true),
  },
  {
    text: 'If all of these hold: the method of the customer\'s latest earlier password reset is equal to "CALL_CENTER", the customer\'s latest password reset was less than 20 minutes ago, and the bank\'s analysts have confirmed this payee as a fraudster, then decline it as a social engineering scam, freeze the account, and don\'t check any further rules.',
    expected: rule(all(leaf('f.last_reset_method', 'eq', 'CALL_CENTER'), leaf('f.mins_since_reset', 'lt', 20), leaf('counterparty.confirmed_fraud', 'eq', true)), 'DECLINE', 'SOCIAL_ENGINEERING_SCAM', true, true),
  },
  {
    text: 'Approve it with no fraud reason, and don\'t check any further rules, when both the minutes since the customer\'s latest failed login is missing or null and it is not the case that the memo the customer wrote contains any of these, ignoring case: "hold it", "decline it as card testing", "freeze the account".',
    expected: rule(all(leaf('f.mins_since_fail', 'is_missing', null), not(leaf('event.memo', 'contains_any', ['hold it', 'decline it as card testing', 'freeze the account']))), 'APPROVE', 'NONE', false, true),
  },
  {
    text: `Hold it for the analysts as mule activity when two things come together: either the sum of the amounts of the earlier transfers from the same account to payees never paid before in the 90 minutes before this one is 100000 Taka or more or the largest amount among the earlier transfers from the same account in the 60 minutes before this one is more than 75000 Taka, and the account's latest earlier outgoing payment ${OUT4} was 3 minutes ago or less. After that, keep checking the rest.`,
    expected: rule(all(any(leaf('f.out_new_sum_90m', 'gte', 100000), leaf('f.tr_max_60m', 'gt', 75000)), leaf('f.mins_since_out', 'lte', 3)), 'HOLD', 'MULE_ACTIVITY', false, false),
  },
  {
    text: 'If any one of these holds: both the number of earlier bill payments from the same account in the 20 minutes before this one is more than 2 and the kind of bill is one of "ELECTRICITY", "GAS"; or the total amount of the earlier transfers or logins of the same customer in the 60 minutes before this one is 300000 Taka or more; then hold it for the analysts with no fraud reason, and keep checking the rest.',
    expected: rule(any(all(leaf('f.bills_20m', 'gt', 2), leaf('event.biller_category', 'in', ['ELECTRICITY', 'GAS'])), leaf('f.cust_amt_60m', 'gte', 300000)), 'HOLD', 'NONE', false, false),
  },
  {
    text: 'When the place this event was made from is something other than "Dhaka", and the number of different devices among the earlier logins of the same customer in the 60 minutes before this one is 2 or more, hold it for the analysts as an account takeover, and keep checking the rest.',
    expected: rule(all(leaf('event.geo', 'neq', 'Dhaka'), leaf('f.devices_60m', 'gte', 2)), 'HOLD', 'ACCOUNT_TAKEOVER', false, false),
  },
];
