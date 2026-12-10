// The keyword table of the Night Watch rule language (Rule Language PDF, section 2), as data.
// Everything a rule may read is listed here. Anything else counts as "missing".

export const MONEY_IN = ['SALARY_CREDIT', 'REMITTANCE_IN'];
export const MONEY_OUT = ['TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY'];
export const EVENT_TYPES = [
  'SESSION_START', 'SESSION_END', 'RULES_UPDATE', 'LOGIN', 'DEVICE_CHANGE', 'SIM_SWAP',
  'PASSWORD_RESET', 'BENEFICIARY_ADD', 'ANALYST_VERDICT', ...MONEY_IN, ...MONEY_OUT,
];

// Event fields a rule may read as event.<path>. A path not listed here is missing, even if the
// event happens to carry such a field.
export const EVENT_FIELDS = new Set([
  'event.type', 'event.amount', 'event.account_id',
  'event.customer.id', 'event.customer.segment', 'event.customer.age_band',
  'event.customer.account_age_days', 'event.customer.last_active_days',
  'event.customer.avg_monthly_out', 'event.customer.home_geo',
  'event.geo', 'event.device_id', 'event.rail', 'event.memo',
  'event.counterparty.account_id', 'event.counterparty.bank', 'event.counterparty.name',
  'event.counterparty.first_seen',
  'event.agent_id', 'event.card_id',
  'event.merchant.id', 'event.merchant.category', 'event.merchant.country',
  'event.entry_mode', 'event.biller_category', 'event.source', 'event.source_country',
  'event.success', 'event.old_device_id', 'event.new_device_id', 'event.method',
  'event.beneficiary.account_id', 'event.beneficiary.bank', 'event.beneficiary.name',
  'event.ref_seq', 'event.verdict',
]);

export const BUILTIN_FACTS = new Set([
  'account.balance', 'txn.hour', 'txn.geo_is_home', 'txn.amount_pct_of_monthly_avg',
  'counterparty.is_new', 'counterparty.first_seen_days', 'counterparty.confirmed_fraud',
  'counterparty.mins_since_beneficiary_add',
]);

// Filters used by features. Each takes a past (or the current) event.
const failed = (e) => e.success === false;
const succeeded = (e) => e.success === true;
const isNum = (v) => typeof v === 'number';

// One row per feature:
//   agg    count | distinct | sum | max | last | since
//   of     the field aggregated (distinct, sum, max, last)
//   types  event types that count
//   key    field that must equal the current event's value
//   filter optional extra condition on the counted event
//   win    window in minutes ([t - win, t], both ends included); null = whole night
//   inc    true when the current event also counts if it qualifies
// Empty value: count, distinct and sum give 0; max, last and since give "missing".
const F = {};
const def = (name, row) => { F[name] = { name, inc: false, win: null, filter: null, ...row }; };

def('f.agents_90m', { agg: 'distinct', of: 'agent_id', types: ['MFS_CASHOUT'], key: 'account_id', win: 90, inc: true });
def('f.bills_20m', { agg: 'count', types: ['BILL_PAY'], key: 'account_id', win: 20 });
def('f.card_30m', { agg: 'count', types: ['CARD_TXN'], key: 'card_id', win: 30 });
def('f.card_cnt_5m', { agg: 'count', types: ['CARD_TXN'], key: 'card_id', win: 5 });
def('f.card_count_10m', { agg: 'count', types: ['CARD_TXN'], key: 'card_id', win: 10 });
def('f.card_max_120m', { agg: 'max', of: 'amount', types: ['CARD_TXN'], key: 'card_id', win: 120, inc: true });
def('f.card_max_30m', { agg: 'max', of: 'amount', types: ['CARD_TXN'], key: 'card_id', win: 30 });
def('f.card_txn_15m', { agg: 'count', types: ['CARD_TXN'], key: 'card_id', win: 15 });
def('f.cash_count_60m', { agg: 'count', types: ['MFS_CASHOUT'], key: 'customer.id', win: 60 });
def('f.cash_max_45m', { agg: 'max', of: 'amount', types: ['MFS_CASHOUT'], key: 'account_id', win: 45 });
def('f.cashouts_10m', { agg: 'count', types: ['MFS_CASHOUT'], key: 'account_id', win: 10 });
def('f.cp_senders_30m', { agg: 'distinct', of: 'account_id', types: ['TRANSFER'], key: 'counterparty.account_id', win: 30, inc: true });
def('f.cust_amt_60m', { agg: 'sum', of: 'amount', types: ['TRANSFER', 'LOGIN'], key: 'customer.id', win: 60 });
def('f.dev_big_60m', { agg: 'count', types: ['TRANSFER', 'MFS_CASHOUT'], key: 'device_id', win: 60, filter: (e) => isNum(e.amount) && e.amount >= 10000 });
def('f.dev_fail_30m', { agg: 'count', types: ['LOGIN'], key: 'device_id', win: 30, filter: failed });
def('f.dev_people_60m', { agg: 'distinct', of: 'customer.id', types: ['LOGIN', 'TRANSFER'], key: 'device_id', win: 60 });
def('f.devices_60m', { agg: 'distinct', of: 'device_id', types: ['LOGIN'], key: 'customer.id', win: 60 });
def('f.failed_25m', { agg: 'count', types: ['LOGIN'], key: 'customer.id', win: 25, filter: failed });
for (const n of [20, 30, 45, 60]) {
  def(`f.failed_logins_${n}m`, { agg: 'count', types: ['LOGIN'], key: 'customer.id', win: n, filter: failed });
}
def('f.last_memo', { agg: 'last', of: 'memo', types: ['TRANSFER'], key: 'account_id' });
def('f.last_out_memo', { agg: 'last', of: 'memo', types: ['TRANSFER', 'MFS_CASHOUT'], key: 'account_id' });
def('f.last_reset_method', { agg: 'last', of: 'method', types: ['PASSWORD_RESET'], key: 'customer.id' });
def('f.mins_since_device_change', { agg: 'since', types: ['DEVICE_CHANGE'], key: 'customer.id' });
def('f.mins_since_fail', { agg: 'since', types: ['LOGIN'], key: 'customer.id', filter: failed });
def('f.mins_since_login', { agg: 'since', types: ['LOGIN'], key: 'customer.id', filter: succeeded });
def('f.mins_since_out', { agg: 'since', types: MONEY_OUT, key: 'account_id' });
def('f.mins_since_reset', { agg: 'since', types: ['PASSWORD_RESET'], key: 'customer.id' });
def('f.mins_since_sim_swap', { agg: 'since', types: ['SIM_SWAP'], key: 'customer.id' });
def('f.new_device', { agg: 'last', of: 'new_device_id', types: ['DEVICE_CHANGE'], key: 'customer.id' });
def('f.out_cnt_60m', { agg: 'count', types: MONEY_OUT, key: 'account_id', win: 60 });
for (const n of [10, 15, 20, 25, 30]) {
  def(`f.out_count_${n}m`, { agg: 'count', types: MONEY_OUT, key: 'account_id', win: n });
}
def('f.out_new_sum_90m', {
  agg: 'sum', of: 'amount', types: ['TRANSFER'], key: 'account_id', win: 90,
  filter: (e) => e.counterparty == null || typeof e.counterparty !== 'object' || e.counterparty.first_seen == null,
});
def('f.out_sum_30m_inc', { agg: 'sum', of: 'amount', types: MONEY_OUT, key: 'account_id', win: 30, inc: true });
for (const n of [15, 30, 60, 90]) {
  def(`f.out_sum_${n}m`, { agg: 'sum', of: 'amount', types: MONEY_OUT, key: 'account_id', win: n });
}
def('f.payers_60m', { agg: 'distinct', of: 'account_id', types: ['TRANSFER'], key: 'counterparty.account_id', win: 60 });
def('f.senders_15m', { agg: 'distinct', of: 'account_id', types: ['TRANSFER'], key: 'counterparty.account_id', win: 15, inc: true });
def('f.senders_to_cp_60m', { agg: 'distinct', of: 'account_id', types: ['TRANSFER'], key: 'counterparty.account_id', win: 60, inc: true });
def('f.small_card_10m', { agg: 'count', types: ['CARD_TXN'], key: 'card_id', win: 10, filter: (e) => isNum(e.amount) && e.amount <= 100 });
def('f.tr_max_60m', { agg: 'max', of: 'amount', types: ['TRANSFER'], key: 'account_id', win: 60 });

export const FEATURES = F;

// Every fact keyword a rule can use.
export const KNOWN_FACTS = new Set([...EVENT_FIELDS, ...BUILTIN_FACTS, ...Object.keys(F)]);

// Feature keyword -> window minutes (null when the feature looks at the whole night).
export const FEATURE_WINDOWS = new Map(Object.values(F).map((f) => [f.name, f.win]));

export const DECISIONS = ['APPROVE', 'HOLD', 'DECLINE'];
export const REASONS = [
  'ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING',
  'DORMANT_REACTIVATION', 'NONE',
];
