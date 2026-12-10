// Blind test corpus for the rule compiler.
// Written only from problem_set/Night_Watch_Rule_Language.pdf (RL §1.1-1.7, keyword table §2)
// and problem_set/Night_Watch_Night_0.json. Not derived from src/ or other tests.
// Facts the keyword table does not define are written `undefined.<name>` (they read as missing).

const L = (fact, op, value) => ({ fact, op, value });
const M = (fact) => ({ fact, op: 'is_missing', value: null });
const all = (...c) => ({ all: c });
const any = (...c) => ({ any: c });
const not = (c) => ({ not: c });
const out = (decision, reason, stop, freeze = false) => ({ then: { decision, reason, freeze }, stop });

const R = (text, when, o) => ({ text, expected: { when, ...o } });

const OUT4 = '(transfers, MFS cash-outs, card payments or bill payments)';

export const BLIND = [
  // 0
  R(`If the amount is 50000 Taka or more, hold it for the analysts as mule activity, and keep checking the rest.`,
    L('event.amount', 'gte', 50000),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 1
  R(`Decline it as card testing and freeze the account when the same card has already been used for at least 3 card payments in the 5 minutes before this one. Once that matches, don't check any further rules.`,
    L('f.card_cnt_5m', 'gte', 3),
    out('DECLINE', 'CARD_TESTING', true, true)),
  // 2
  R(`Hold it as card testing when both of these are true: the number of card payments with the same card in the 10 minutes before this one is more than 4, and the number of card payments of 100 Taka or less with the same card in the 10 minutes before this one is at least 2. Keep checking the rest.`,
    all(L('f.card_count_10m', 'gt', 4), L('f.small_card_10m', 'gte', 2)),
    out('HOLD', 'CARD_TESTING', false)),
  // 3
  R(`If either the same card was used for 5 or more card payments in the 15 minutes before this one, or the same card was used for more than 8 card payments in the 30 minutes before this one, then decline it as card testing and don't check any further rules.`,
    any(L('f.card_txn_15m', 'gte', 5), L('f.card_30m', 'gt', 8)),
    out('DECLINE', 'CARD_TESTING', true)),
  // 4  TRAP: "is none of these" with one element -> not_in ["BD"]
  R(`Three things: the card was used online, the merchant's country is none of these: "BD", and the largest amount among the card payments with the same card in the 30 minutes before this one is less than 500. When all three hold, hold it for the analysts as card testing and keep checking the rest.`,
    all(L('event.entry_mode', 'eq', 'ONLINE'), L('event.merchant.country', 'not_in', ['BD']), L('f.card_max_30m', 'lt', 500)),
    out('HOLD', 'CARD_TESTING', false)),
  // 5
  R(`If the largest amount among the card payments with the same card in the 120 minutes before this one, counting this one too, is 20000 or more, and the card was used at a point of sale, decline it as card testing and keep checking the rest.`,
    all(L('f.card_max_120m', 'gte', 20000), L('event.entry_mode', 'eq', 'POS')),
    out('DECLINE', 'CARD_TESTING', false)),
  // 6
  R(`Hold it for the analysts as card testing, and keep checking the rest, when both the merchant category is one of these: "JEWELRY", "ELECTRONICS", "GIFT_CARDS"; and the hour a clock in Dhaka showed when it happened is 4 or less.`,
    all(L('event.merchant.category', 'in', ['JEWELRY', 'ELECTRONICS', 'GIFT_CARDS']), L('txn.hour', 'lte', 4)),
    out('HOLD', 'CARD_TESTING', false)),
  // 7
  R(`If the number of different accounts that sent transfers to the same payee account in the 60 minutes before this one, not counting this one, is at least 5, hold it for the analysts as mule activity and keep checking the rest.`,
    L('f.payers_60m', 'gte', 5),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 8
  R(`Decline it as mule activity and don't check any further rules if the number of different accounts that sent transfers to the same payee account in the 60 minutes before this one, counting this one too, is more than 6.`,
    L('f.senders_to_cp_60m', 'gt', 6),
    out('DECLINE', 'MULE_ACTIVITY', true)),
  // 9
  R(`If either the number of different accounts that sent transfers to the same payee account in the 15 minutes before this one, counting this one too, is 3 or more, or the number of different accounts that sent transfers to the same payee account in the 30 minutes before this one, counting this one too, is 5 or more, then hold it as mule activity and keep checking the rest.`,
    any(L('f.senders_15m', 'gte', 3), L('f.cp_senders_30m', 'gte', 5)),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 10
  R(`If the total amount of the outgoing payments ${OUT4} from the same account in the 30 minutes before this one, not counting this one, is more than 100000 Taka, decline it as an account takeover, freeze the account, and don't check any further rules.`,
    L('f.out_sum_30m', 'gt', 100000),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true, true)),
  // 11
  R(`Hold it for the analysts as a social engineering scam and keep checking the rest when both the total amount of the outgoing payments ${OUT4} from the same account in the 30 minutes before this one, counting this one too, is at least 75000 Taka, and the customer is elderly.`,
    all(L('f.out_sum_30m_inc', 'gte', 75000), L('event.customer.segment', 'eq', 'ELDERLY')),
    out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false)),
  // 12
  R(`Two things together: the total amount of the outgoing payments ${OUT4} from the same account in the 90 minutes before this one is more than 200000, and the amount as a percentage of the customer's average monthly outgoing amount is 300 or more. When both hold, decline it as an account takeover and keep checking the rest.`,
    all(L('f.out_sum_90m', 'gt', 200000), L('txn.amount_pct_of_monthly_avg', 'gte', 300)),
    out('DECLINE', 'ACCOUNT_TAKEOVER', false)),
  // 13
  R(`If the total amount of the outgoing payments ${OUT4} from the same account in the 15 minutes before this one is less than 5000, and the total amount of the outgoing payments ${OUT4} from the same account in the 60 minutes before this one is 40000 or more, approve it with no fraud reason and keep checking the rest.`,
    all(L('f.out_sum_15m', 'lt', 5000), L('f.out_sum_60m', 'gte', 40000)),
    out('APPROVE', 'NONE', false)),
  // 14
  R(`If the customer has failed to log in 3 or more times in the 25 minutes before this event, hold it for the analysts as an account takeover, and keep checking the rest.`,
    L('f.failed_25m', 'gte', 3),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 15
  R(`Either the customer failed to log in more than 2 times in the 20 minutes before this event, or the customer failed to log in at least 6 times in the 60 minutes before this event: in either case decline it as an account takeover, freeze the account and don't check any further rules.`,
    any(L('f.failed_logins_20m', 'gt', 2), L('f.failed_logins_60m', 'gte', 6)),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true, true)),
  // 16
  R(`If the number of failed logins on the same device in the 30 minutes before this event is 4 or more, and the number of times the customer failed to log in during the 30 minutes before this event is less than 2, hold it as an account takeover and keep checking the rest.`,
    all(L('f.dev_fail_30m', 'gte', 4), L('f.failed_logins_30m', 'lt', 2)),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 17
  R(`Hold it as mule activity and keep checking the rest when either the customer has made 4 or more MFS cash-outs in the 60 minutes before this one, or the same account has made more than 2 MFS cash-outs in the 10 minutes before this one.`,
    any(L('f.cash_count_60m', 'gte', 4), L('f.cashouts_10m', 'gt', 2)),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 18
  R(`Decline it as mule activity when all of these are true: the event is an MFS cash-out; the number of different MFS agents among the same account's MFS cash-outs in the 90 minutes before this one, counting this one too, is at least 3; and the largest MFS cash-out amount of the same account in the 45 minutes before this one is 25000 or more. Then don't check any further rules.`,
    all(L('event.type', 'eq', 'MFS_CASHOUT'), L('f.agents_90m', 'gte', 3), L('f.cash_max_45m', 'gte', 25000)),
    out('DECLINE', 'MULE_ACTIVITY', true)),
  // 19
  R(`If the same account has made more than 10 outgoing payments ${OUT4} in the 60 minutes before this one, hold it for the analysts as mule activity and keep checking the rest.`,
    L('f.out_cnt_60m', 'gt', 10),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 20
  R(`Approve it with no fraud reason and don't check any further rules if it is not the case that either the account made 3 or more outgoing payments ${OUT4} in the 15 minutes before this one or the account made 5 or more outgoing payments ${OUT4} in the 25 minutes before this one.`,
    not(any(L('f.out_count_15m', 'gte', 3), L('f.out_count_25m', 'gte', 5))),
    out('APPROVE', 'NONE', true)),
  // 21
  R(`Hold it for the analysts with no fraud reason, and keep checking the rest, when all of these are met: the event is a bill payment; the kind of bill is one of these: "ELECTRICITY", "GAS"; the same account has made at least 3 bill payments in the 20 minutes before this one; and the same account has made 6 or more outgoing payments ${OUT4} in the 30 minutes before this one.`,
    all(L('event.type', 'eq', 'BILL_PAY'), L('event.biller_category', 'in', ['ELECTRICITY', 'GAS']), L('f.bills_20m', 'gte', 3), L('f.out_count_30m', 'gte', 6)),
    out('HOLD', 'NONE', false)),
  // 22
  R(`If the customer's latest SIM swap was 30 minutes ago or less, it's a transfer to a payee this customer has never paid before, and this customer last added this payee as a beneficiary less than 10 minutes ago, decline it as an account takeover, freeze the account, and don't check any further rules.`,
    all(L('f.mins_since_sim_swap', 'lte', 30), L('counterparty.is_new', 'eq', true), L('counterparty.mins_since_beneficiary_add', 'lt', 10)),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true, true)),
  // 23
  R(`Hold it as an account takeover and keep checking the rest when both the customer's latest device change was less than 60 minutes ago and the new device of the customer's latest device change is "D-9f3a".`,
    all(L('f.mins_since_device_change', 'lt', 60), L('f.new_device', 'eq', 'D-9f3a')),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 24
  R(`If the customer's latest password reset was 15 minutes ago or less and the method of the customer's latest password reset is "CALL_CENTER", decline it as an account takeover and don't check any further rules.`,
    all(L('f.mins_since_reset', 'lte', 15), L('f.last_reset_method', 'eq', 'CALL_CENTER')),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true)),
  // 25
  R(`Approve it with no fraud reason and keep checking the rest when three things hold: the customer's latest successful login was 5 minutes ago or less, the customer's latest failed login was more than 120 minutes ago, and the latest outgoing payment (a transfer, MFS cash-out, card payment or bill payment) from the same account was at least 1440 minutes ago.`,
    all(L('f.mins_since_login', 'lte', 5), L('f.mins_since_fail', 'gt', 120), L('f.mins_since_out', 'gte', 1440)),
    out('APPROVE', 'NONE', false)),
  // 26
  R(`If the memo of the same account's latest earlier transfer contains any of these, ignoring case: "gift", "prize", hold it as a social engineering scam and keep checking the rest.`,
    L('f.last_memo', 'contains_any', ['gift', 'prize']),
    out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false)),
  // 27
  R(`Decline it as a social engineering scam and don't check any further rules when the memo of the same account's latest earlier transfer or MFS cash-out is "urgent".`,
    L('f.last_out_memo', 'eq', 'urgent'),
    out('DECLINE', 'SOCIAL_ENGINEERING_SCAM', true)),
  // 28  TRAP: outcome words inside quoted memo values
  R(`If the memo contains any of these, ignoring case: "please hold", "Decline Fee", "don't check any further rules", approve it with no fraud reason and keep checking the rest.`,
    L('event.memo', 'contains_any', ['please hold', 'Decline Fee', "don't check any further rules"]),
    out('APPROVE', 'NONE', false)),
  // 29  TRAP: Bangla and mixed-case contains_any values kept exactly
  R(`Hold it for the analysts as a social engineering scam and keep checking the rest when the memo contains any of these, ignoring case: "লটারি", "Bkash BONUS", "পুরস্কার".`,
    L('event.memo', 'contains_any', ['লটারি', 'Bkash BONUS', 'পুরস্কার']),
    out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false)),
  // 30
  R(`If either the same device was used by 3 or more different customers for logins or transfers in the 60 minutes before this one, or the customer logged in from more than 4 different devices in the 60 minutes before this one, hold it as an account takeover and keep checking the rest.`,
    any(L('f.dev_people_60m', 'gte', 3), L('f.devices_60m', 'gt', 4)),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 31
  R(`Decline it as mule activity and keep checking the rest when the same device has been used for at least 2 transfers or MFS cash-outs of 10000 Taka or more in the 60 minutes before this one.`,
    L('f.dev_big_60m', 'gte', 2),
    out('DECLINE', 'MULE_ACTIVITY', false)),
  // 32
  R(`Hold it as a social engineering scam and keep checking the rest when three things are all true: the sum of the amounts of the customer's transfers and logins in the 60 minutes before this one is more than 50000; the sum of the amounts of the same account's transfers to payees never paid before, in the 90 minutes before this one, is at least 40000; and the largest transfer amount from the same account in the 60 minutes before this one is less than 20000.`,
    all(L('f.cust_amt_60m', 'gt', 50000), L('f.out_new_sum_90m', 'gte', 40000), L('f.tr_max_60m', 'lt', 20000)),
    out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false)),
  // 33  nested 3 levels
  R(`If it is sent by RTGS and either the customer is aged 60 or more or both the customer is a student and the same account made at least 2 outgoing payments ${OUT4} in the 20 minutes before this one, then hold it for the analysts as a social engineering scam and keep checking the rest.`,
    all(L('event.rail', 'eq', 'RTGS'), any(L('event.customer.age_band', 'eq', '60+'), all(L('event.customer.segment', 'eq', 'STUDENT'), L('f.out_count_20m', 'gte', 2)))),
    out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false)),
  // 34  nested 5 levels (all > any > all > not > any)
  R(`Decline it as an account takeover, freeze the account and don't check any further rules when all of these are met: first, the customer's latest SIM swap was 120 minutes ago or less; second, any one of these: the amount is more than 30000, or both the rail is NPSB and it is not the case that either the payee's bank is "Pubali Bank" or the payee's name is "Self".`,
    all(L('f.mins_since_sim_swap', 'lte', 120), any(L('event.amount', 'gt', 30000), all(L('event.rail', 'eq', 'NPSB'), not(any(L('event.counterparty.bank', 'eq', 'Pubali Bank'), L('event.counterparty.name', 'eq', 'Self')))))),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true, true)),
  // 35
  R(`Hold it as mule activity and keep checking the rest when both the memo is missing or null and the rail is one of these: BEFTN, internal.`,
    all(M('event.memo'), L('event.rail', 'in', ['BEFTN', 'INTERNAL'])),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 36
  R(`If the customer was last active 180 days or more before tonight, the customer's account was opened at least 365 days ago, and the amount is more than 20000, hold it for the analysts as a dormant reactivation and keep checking the rest.`,
    all(L('event.customer.last_active_days', 'gte', 180), L('event.customer.account_age_days', 'gte', 365), L('event.amount', 'gt', 20000)),
    out('HOLD', 'DORMANT_REACTIVATION', false)),
  // 37
  R(`Decline it as a dormant reactivation and don't check any further rules when two things hold: whether this event's place is exactly the customer's usual city or district is false, and what the customer could still spend from the account just before this event is less than 1000.`,
    all(L('txn.geo_is_home', 'eq', false), L('account.balance', 'lt', 1000)),
    out('DECLINE', 'DORMANT_REACTIVATION', true)),
  // 38
  R(`If it's an incoming remittance, the customer is in the expat family segment, and the country the remittance came from is none of these: "AE", "SA", "QA", then hold it as mule activity and keep checking the rest.`,
    all(L('event.type', 'eq', 'REMITTANCE_IN'), L('event.customer.segment', 'eq', 'EXPAT_FAMILY'), L('event.source_country', 'not_in', ['AE', 'SA', 'QA'])),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 39
  R(`Hold it with no fraud reason and keep checking the rest when the event is a salary credit and whoever paid the salary is something other than "ACME Garments Ltd".`,
    all(L('event.type', 'eq', 'SALARY_CREDIT'), L('event.source', 'neq', 'ACME Garments Ltd')),
    out('HOLD', 'NONE', false)),
  // 40
  R(`Approve it with no fraud reason and keep checking the rest if it is an analyst verdict, the verdict is legit, and the seq of the earlier event the verdict is about is 100 or more.`,
    all(L('event.type', 'eq', 'ANALYST_VERDICT'), L('event.verdict', 'eq', 'LEGIT'), L('event.ref_seq', 'gte', 100)),
    out('APPROVE', 'NONE', false)),
  // 41
  R(`When it is a login, whether the login worked is false, and the place it was made from is one of these: "Dhaka", "Chattogram", hold it for the analysts as an account takeover and keep checking the rest.`,
    all(L('event.type', 'eq', 'LOGIN'), L('event.success', 'eq', false), L('event.geo', 'in', ['Dhaka', 'Chattogram'])),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 42
  R(`Hold it as an account takeover and keep checking the rest when the event is a device change, the device before the change is "D-0001", and the device after the change is something other than "D-0002".`,
    all(L('event.type', 'eq', 'DEVICE_CHANGE'), L('event.old_device_id', 'eq', 'D-0001'), L('event.new_device_id', 'neq', 'D-0002')),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 43
  R(`If it is a password reset, the method the password was reset by is "SMS_OTP", and the device used is missing or null, decline it as an account takeover and don't check any further rules.`,
    all(L('event.type', 'eq', 'PASSWORD_RESET'), L('event.method', 'eq', 'SMS_OTP'), M('event.device_id')),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true)),
  // 44
  R(`Hold it as mule activity and keep checking the rest when three things hold: it is a beneficiary add; the saved payee's bank is "Dutch-Bangla Bank"; and the saved payee's name contains any of these, ignoring case: "crypto", "FX".`,
    all(L('event.type', 'eq', 'BENEFICIARY_ADD'), L('event.beneficiary.bank', 'eq', 'Dutch-Bangla Bank'), L('event.beneficiary.name', 'contains_any', ['crypto', 'FX'])),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 45
  R(`Decline it as mule activity, freeze the account, and don't check any further rules when either the bank's analysts have confirmed this payee as a fraudster, or both the customer first paid this payee 2 days ago or less and the payee's account is one of these: "X-771", "X-772".`,
    any(L('counterparty.confirmed_fraud', 'eq', true), all(L('counterparty.first_seen_days', 'lte', 2), L('event.counterparty.account_id', 'in', ['X-771', 'X-772']))),
    out('DECLINE', 'MULE_ACTIVITY', true, true)),
  // 46
  R(`Decline it as card testing and don't check any further rules when the card used is "CARD-55" and the merchant is one of these: "M-900", "M-901".`,
    all(L('event.card_id', 'eq', 'CARD-55'), L('event.merchant.id', 'in', ['M-900', 'M-901'])),
    out('DECLINE', 'CARD_TESTING', true)),
  // 47  number above 32 bits
  R(`If the MFS agent who paid the cash out is "AG-17" and the amount is 5000000000 or more, hold it as mule activity and keep checking the rest.`,
    all(L('event.agent_id', 'eq', 'AG-17'), L('event.amount', 'gte', 5000000000)),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 48
  R(`Hold it for the analysts as an account takeover and don't check any further rules when the customer is "C-113", the customer's usual city or district is "Rajshahi", the customer's average monthly outgoing amount is less than 10000, and the customer's own account is something other than "A-113".`,
    all(L('event.customer.id', 'eq', 'C-113'), L('event.customer.home_geo', 'eq', 'Rajshahi'), L('event.customer.avg_monthly_out', 'lt', 10000), L('event.account_id', 'neq', 'A-113')),
    out('HOLD', 'ACCOUNT_TAKEOVER', true)),
  // 49
  R(`Approve it with no fraud reason and keep checking the rest when the hour a clock in Dhaka showed when it happened is more than 8, the amount is no more than 2000, and the date this customer first paid this payee is missing or null.`,
    all(L('txn.hour', 'gt', 8), L('event.amount', 'lte', 2000), M('event.counterparty.first_seen')),
    out('APPROVE', 'NONE', false)),
  // 50  negative number
  R(`Decline it with no fraud reason and keep checking the rest when what the customer could still spend from the account just before this event is -500 or less, the customer is in the 18-25 age band, and the customer is in the general segment.`,
    all(L('account.balance', 'lte', -500), L('event.customer.age_band', 'eq', '18-25'), L('event.customer.segment', 'eq', 'GENERAL')),
    out('DECLINE', 'NONE', false)),
  // 51  not over a spoken list, nested 4 levels
  R(`Hold it for the analysts as a dormant reactivation, and keep checking the rest, when it is not the case that any one of these is true: the customer is a business customer; the customer is salaried; or both the customer's account was opened less than 30 days ago and either the amount is less than 100 or the payee's bank is "Eastern Bank".`,
    not(any(L('event.customer.segment', 'eq', 'BUSINESS'), L('event.customer.segment', 'eq', 'SALARIED'), all(L('event.customer.account_age_days', 'lt', 30), any(L('event.amount', 'lt', 100), L('event.counterparty.bank', 'eq', 'Eastern Bank'))))),
    out('HOLD', 'DORMANT_REACTIVATION', false)),

  // ---------------- traps ----------------
  // 52  TRAP: risk score is not defined
  R(`If the customer's risk score is more than 80, decline it as an account takeover and don't check any further rules.`,
    L('undefined.risk_score', 'gt', 80),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true)),
  // 53  TRAP: failed logins over 15 minutes (only 20/25/30/45/60 exist)
  R(`If the customer has failed to log in 2 or more times in the 15 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.`,
    all(L('undefined.failed_logins_15m', 'gte', 2), L('f.mins_since_sim_swap', 'lte', 60)),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 54  TRAP: card payments keyed on the account (card features are keyed on card)
  R(`Hold it as card testing and keep checking the rest when the same account has made 3 or more card payments in the 10 minutes before this one.`,
    L('undefined.account_card_10m', 'gte', 3),
    out('HOLD', 'CARD_TESTING', false)),
  // 55  TRAP: senders over 15 minutes excluding current (only the including variant exists)
  R(`Hold it as mule activity and don't check any further rules when the number of different accounts that sent transfers to the same payee account in the 15 minutes before this one, not counting this one, is at least 2.`,
    L('undefined.senders_15m_excl', 'gte', 2),
    out('HOLD', 'MULE_ACTIVITY', true)),
  // 56  TRAP: bill payments including current (only the excluding variant exists)
  R(`Decline it with no fraud reason and keep checking the rest if the number of bill payments from the same account in the 20 minutes before this one, counting this one too, is more than 5.`,
    L('undefined.bills_20m_inc', 'gt', 5),
    out('DECLINE', 'NONE', false)),
  // 57  TRAP: agents excluding current (only the including variant exists)
  R(`If the number of different MFS agents among the same account's MFS cash-outs in the 90 minutes before this one, not counting this one, is 2 or more, hold it as mule activity and keep checking the rest.`,
    L('undefined.agents_90m_excl', 'gte', 2),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 58  TRAP: outgoing sum over 60 minutes including current (only 30m has an including variant)
  R(`Decline it as an account takeover and keep checking the rest when the total amount of the outgoing payments ${OUT4} from the same account in the 60 minutes before this one, counting this one too, is at least 90000.`,
    L('undefined.out_sum_60m_inc', 'gte', 90000),
    out('DECLINE', 'ACCOUNT_TAKEOVER', false)),
  // 59  TRAP: MFS cash-outs of the same account over 60 minutes (60m exists only keyed on customer)
  R(`Hold it as mule activity and keep checking the rest when the same account has made 3 or more MFS cash-outs in the 60 minutes before this one.`,
    L('undefined.account_cashouts_60m', 'gte', 3),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 60  TRAP: number on a boolean fact
  R(`Decline it as an account takeover and don't check any further rules when whether the payee is new equals the number 1.`,
    L('counterparty.is_new', 'eq', 1),
    out('DECLINE', 'ACCOUNT_TAKEOVER', true)),
  // 61  TRAP: string on a number fact
  R(`Hold it for the analysts as mule activity and keep checking the rest if the amount equals the string "7000".`,
    L('event.amount', 'eq', '7000'),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 62  TRAP: string on a boolean fact
  R(`Approve it with no fraud reason and don't check any further rules when it is a login and whether the login worked equals the string "true".`,
    all(L('event.type', 'eq', 'LOGIN'), L('event.success', 'eq', 'true')),
    out('APPROVE', 'NONE', true)),
  // 63  TRAP: empty "in" list
  R(`Hold it as mule activity and keep checking the rest when either the amount is more than 90000 or the rail is one of an empty list of values, which is never true.`,
    any(L('event.amount', 'gt', 90000), L('event.rail', 'in', [])),
    out('HOLD', 'MULE_ACTIVITY', false)),
  // 64  TRAP: empty all group
  R(`Approve it with no fraud reason and keep checking the rest when all of an empty list of conditions are met, which is always true.`,
    all(),
    out('APPROVE', 'NONE', false)),
  // 65  TRAP: empty any group under not
  R(`Decline it as card testing and don't check any further rules when both the card was used online and it is not the case that any one of an empty list of conditions is met, which is never true.`,
    all(L('event.entry_mode', 'eq', 'ONLINE'), not(any())),
    out('DECLINE', 'CARD_TESTING', true)),
  // 66  TRAP: empty not_in list
  R(`Hold it with no fraud reason and keep checking the rest when the merchant's country is none of an empty list of values, which is always true.`,
    L('event.merchant.country', 'not_in', []),
    out('HOLD', 'NONE', false)),
  // 67  TRAP: empty contains_any list
  R(`Decline it as a social engineering scam and keep checking the rest when the memo contains any of an empty list of values, ignoring case, which is never true.`,
    L('event.memo', 'contains_any', []),
    out('DECLINE', 'SOCIAL_ENGINEERING_SCAM', false)),
  // 68  TRAP: not over an undefined fact
  R(`Approve it with no fraud reason and keep checking the rest when it is not the case that the customer's credit score is 600 or more.`,
    not(L('undefined.credit_score', 'gte', 600)),
    out('APPROVE', 'NONE', false)),
  // 69  TRAP: failed logins of the same device over 60 minutes (device feature exists only for 30m)
  R(`Hold it as an account takeover and keep checking the rest when the number of failed logins on the same device in the 60 minutes before this event is 3 or more.`,
    L('undefined.dev_fail_60m', 'gte', 3),
    out('HOLD', 'ACCOUNT_TAKEOVER', false)),
  // 70  TRAP: largest card amount over 30 minutes including current (only the excluding variant exists)
  R(`Decline it as card testing and keep checking the rest when the largest amount among the card payments with the same card in the 30 minutes before this one, counting this one too, is more than 10000.`,
    L('undefined.card_max_30m_inc', 'gt', 10000),
    out('DECLINE', 'CARD_TESTING', false)),
];
