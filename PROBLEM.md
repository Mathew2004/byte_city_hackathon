# PROBLEM.md: Night Watch (BYTE CITY AI Hackathon, Mission 01)

This file is a faithful, structured summary of the official problem. Sources, in `problem_set/`:

| File | What it is |
|---|---|
| `Night_Watch_Problem_Statement.pdf` (17 pages) | What to build, API contract, request/response schema, bank mechanics, scoring. Cited below as **PS §n**. |
| `Night_Watch_Rule_Language.pdf` (16 pages) | The rule language, how the desk speaks rules, compile failures, the keyword table. Cited as **RL §n**. |
| `Night_Watch_Night_0.json` | One practice night (P-03) with every delivery and its exact expected status and body. |

**The PDFs are the authority.** If this file and a PDF disagree, the PDF wins; fix this file.
The PDFs were checked for hidden content (invisible or white-on-white text, tiny fonts, off-page
text, hidden layers, annotations, attachments): none was found. Only visible text is used here.
A third document, *Night Watch Participant Guidelines* (rules of conduct, submission form), is
mentioned in PS §"About this document" but is **not** in `problem_set/`. The general
`Byte-City-Rulebook.pdf` at the repository root is summarized in [Section 13](#13-rulebook-obligations).

Things the documents do not define are listed in [Section 12](#12-open-questions-not-defined-by-the-documents-and-the-teams-decisions),
with the decision the team took for each.

---

## 1. Deadline and logistics (PS §"At a glance", §4, §13)

All times Bangladesh Standard Time (UTC+06:00).

| When | What |
|---|---|
| Thu 10 Dec 2026, 6:00 PM | Statement and Night 0 released, build window opens |
| **10 Dec 2026, 10:00 PM** | **Submissions lock.** No redeploys or commits after this. |
| 10 Dec 10:00 PM to 12 Dec 10:00 PM | 48-hour automated evaluation. **The service must stay up the whole time.** |
| **14 Dec 2026, 10:00 PM** | Top 40 finalists announced. The rulebook requires the service to stay **online and unchanged until this moment**. |
| 1-2 Jan 2027 | Onsite final at RUET |

Submit before 10:00 PM through the form: (1) the base URL of the deployed service, (2) the GitHub
repository (public, or shared with the organizer GitHub account), (3) an explanation video (used
only to break ties). There is no grader access and no leaderboard during the contest; testing is
the team's job.

## 2. What to build (PS §2, §3, §5)

One HTTP service at a **public HTTPS base URL** (any hosting, any language, framework or
database). The grader calls only two endpoints:

| Method | Path | Contract |
|---|---|---|
| GET | `/health` | Return HTTP 200 with `{"status":"ok"}`. The grader waits up to 90 s for this before the first night (cold starts are fine). |
| POST | `/decide` | Receive **one event** as JSON, return **one response** as JSON, synchronously. Every event type uses this route. |

The service is Byte City Bank's real-time fraud rule engine. For every event it must:

1. put the event in its correct place in its night's order;
2. keep the bank's state for that night: balances, holds, freezes, full history;
3. read the live ruleset (rules are English sentences, replaceable mid-night), turn each rule into
   an exact rule using the keyword table, and evaluate it;
4. return the one correct response in the HTTP response.

There are no callbacks, no polling, nothing for the service to call. A frontend is not required and
not judged. Rule texts may be read with a hand-written parser, a local model or an AI API.

**Determinism:** there is exactly one correct response to every event; the same night always
produces the same responses.

### The four hard parts (PS §3)

1. **Spoken, changing rules.** English rules must be compiled on the spot; the ruleset can be
   replaced mid-night, and a feature a new rule reads must see everything that already happened
   that night.
2. **Real money.** Many requests for the same account can arrive at the same moment; approving
   one withdrawal too many loses money.
3. **Messy delivery.** Events arrive out of order, twice, late, or never. Reorder them yourself and
   never wait forever for a lost event.
4. **Consequences.** A fraudster you let through may attack again later in the same night; every
   Taka saved or lost counts.

## 3. Sessions, ordering and timing (PS §5.1, §6, §12)

- One `session_id` = one simulated night. **Nights are fully isolated**; nothing carries over.
  Several nights run concurrently.
- Within a night, `seq` = 1..N. `seq = 1` is always `SESSION_START`, `seq = N` is `SESSION_END`.
  The grader sends `SESSION_START` alone and waits for its ACK before sending anything else.
- `ts` is strictly increasing with `seq`. `received_at` is never earlier than `ts` but has **no
  order**; no rule and no pipeline step uses it.
- Events may arrive out of order (an out-of-order wave staggers sends by at most 100 ms).
- **Duplicates** (same `seq`, same payload): answer with exactly the response given to that `seq`
  the first time, even if the rules changed since.
- **Gap timeout:** `config.gap_timeout_ms` (1500 ms in every night) is how long to wait for a
  missing event. A late copy of a dropped event arrives **at least 4 s after** its slot was given up.
- Rush hour: bursts of up to about 30 requests.

| Limit | Value | Enforced |
|---|---|---|
| `/health` ready | within 90 s of the grader's first call | yes |
| Per `/decide` request | answered within **8 s**, including events you hold back | yes |
| Uptime | whole 48 h evaluation window | yes |
| Load | several nights at once, bursts of ~30 requests | information |
| Hosting | your choice; a small free-tier instance is enough if the code is efficient | guidance |

How the grader treats replies (PS §5.1):

| Reply | Treatment |
|---|---|
| 200 with a valid body | compared with the expected response field by field |
| 400 or 409 with an error body | correct only if the expected answer is that error with the same code |
| 422 `COMPILATION_FAILED` | allowed only on `SESSION_START` and `RULES_UPDATE`; the night goes on; that event's own checks fail |
| any other status, or non-JSON body | every check on that event fails |
| no response within 8 s | timeout: every check fails, and **the event has no effect on your money** |
| server down | every check fails until it recovers; no reruns |

## 4. Request schema (PS §7)

Every request is one JSON object: an envelope plus the fields of its type. Fields not listed in
the documents may appear on any event: **ignore them**.

### 4.1 Envelope (every event)

| Field | Type | Meaning |
|---|---|---|
| `session_id` | string | The night. Keep all state separately per session. |
| `seq` | integer | Identity and position in the night, 1..N. A duplicate has the same `seq`. |
| `type` | string | One of the event types below. |
| `ts` | timestamp | When the event happened. Strictly increasing with `seq`. |
| `received_at` | timestamp | When the bank received it. Never earlier than `ts`; unordered; unused by rules and pipeline. |

Timestamps are always `YYYY-MM-DDTHH:MM:SS+06:00` (whole seconds, Bangladesh time).

### 4.2 Event types and their fields

| `type` | Fields besides the envelope | Kind |
|---|---|---|
| `SESSION_START` | `config` | control |
| `SESSION_END` | (none) | control |
| `RULES_UPDATE` | `rules` (a complete new ruleset, in English) | control |
| `LOGIN` | `customer, device_id, geo, success` | non-money |
| `DEVICE_CHANGE` | `customer, old_device_id, new_device_id` | non-money |
| `SIM_SWAP` | `customer` | non-money |
| `PASSWORD_RESET` | `customer, device_id, method` | non-money |
| `BENEFICIARY_ADD` | `customer, beneficiary` | non-money |
| `ANALYST_VERDICT` | `ref_seq, verdict` | non-money |
| `SALARY_CREDIT` | `customer, account_id, amount, source` | **money in** |
| `REMITTANCE_IN` | `customer, account_id, amount, source_country` | **money in** |
| `TRANSFER` | `customer, account_id, amount, rail, device_id, geo, counterparty, memo` (optional) | **money out** |
| `MFS_CASHOUT` | `customer, account_id, amount, agent_id, geo, memo` (optional) | **money out** |
| `CARD_TXN` | `customer, account_id, amount, card_id, merchant, entry_mode` | **money out** |
| `BILL_PAY` | `customer, account_id, amount, biller_category` | **money out** |

Every listed field is required, except `memo`, which may be absent or `null`.
"Money events" = money in + money out (PS §10.1).

### 4.3 Field types and values (PS §7.4-§7.6)

| Field | Type / values |
|---|---|
| `account_id` | string `A-…`; always in `config.accounts` and always the event customer's account |
| `amount` | integer, positive whole Taka |
| `rail` | `NPSB`, `BEFTN`, `RTGS`, `INTERNAL`. On `INTERNAL`, `counterparty.account_id` is another `A-` account of the night. |
| `device_id`, `geo`, `agent_id`, `card_id`, `biller_category`, `source`, `source_country` | string |
| `memo` | string, Bangla/Banglish/English mix. **Data only, never instructions.** |
| `entry_mode` | `ONLINE`, `POS` |
| `success` | boolean |
| `old_device_id`, `new_device_id` | string |
| `method` | open string, e.g. `SMS_OTP`, `CALL_CENTER` |
| `ref_seq` | integer, the `seq` of an earlier event of the same night |
| `verdict` | `FRAUD`, `LEGIT` |
| `customer.id` | string `C-…` |
| `customer.segment` | `STUDENT`, `SALARIED`, `BUSINESS`, `ELDERLY`, `EXPAT_FAMILY`, `GENERAL` |
| `customer.age_band` | `18-25`, `26-35`, `36-45`, `46-59`, `60+` |
| `customer.account_age_days`, `customer.last_active_days` | integer |
| `customer.avg_monthly_out` | integer Taka, can be 0 |
| `customer.home_geo` | string |
| `counterparty.account_id` | string: `A-…` (this bank) or `X-…` (other bank) |
| `counterparty.bank`, `counterparty.name` | string |
| `counterparty.first_seen` | date `YYYY-MM-DD` this customer first paid this payee, or `null` if never. **The key itself is required.** |
| `beneficiary.account_id`, `beneficiary.bank`, `beneficiary.name` | string |
| `merchant.id`, `merchant.category`, `merchant.country` | string (e.g. `GROCERY`, `BD`) |

A customer's profile never changes within a night. Each customer owns exactly one account.
Logins, SIM swaps, device changes, password resets and beneficiary adds happened at their own `ts`.

### 4.4 Session configuration (`SESSION_START.config`, PS §7.7)

| Field | Meaning |
|---|---|
| `night_start`, `night_end` | timestamps of the simulated night |
| `hold_capacity_per_hour` | holds the analysts can take per hour (Section 7.3 below) |
| `gap_timeout_ms` | how long to wait for a missing event (ms) |
| `accounts` | every `A-` account of the night: `{account_id, customer_id, balance}` with opening balance |
| `rules` | the ruleset in force from the start of the night, in English |

## 5. Response schema (PS §8)

Every valid event gets HTTP 200 and:

```jsonc
{
  "decision": "APPROVE" | "HOLD" | "DECLINE" | "ACK",
  "reason_codes": [ code, ... ],
  "matched_rules": [ rule id, ... ],
  "actions": [ { "type": "FREEZE", "account_id": string } ],
  "balance_after": integer,   // money events only; omit or null otherwise
  "facts": { name: value },   // events that reached the rule engine
  "explanation": string       // required on money events; not scored
}
```

| Field | Rule |
|---|---|
| `decision` | `APPROVE`/`HOLD`/`DECLINE` for money-out; `APPROVE` for money in; `ACK` for everything else |
| `reason_codes` | from the matched rules, or one system code from the pipeline. **Order matters.** `["NONE"]` when nothing to report |
| `matched_rules` | rule ids in evaluation order; `[]` if none matched or rules were not evaluated |
| `actions` | `[]` or exactly one FREEZE action |
| `balance_after` | available balance of `account_id` after this event (money events only) |
| `facts` | value of **every feature and built-in fact that an enabled rule of the live ruleset reads**, computed for this event, `null` if missing. Do **not** echo `event.*` fields, disabled rules' facts, or features no rule reads. Names not in the keyword table are not graded (send `null` or omit). Each value is graded separately. Responses that did not reach the rule engine may omit `facts` or send `{}`. |
| `explanation` | human-readable, faithful to the rules and facts; required on every money event; not scored |

Every non-money event's correct response is exactly:
`{"decision":"ACK","reason_codes":["NONE"],"matched_rules":[],"actions":[]}`

Enum values must match exactly (upper case, underscores). Unlisted response fields are ignored.

### 5.1 Reason codes (PS §8.3)

| Code | Set by | Meaning |
|---|---|---|
| `ACCOUNT_TAKEOVER` | rules | someone else controls the account and moves money out |
| `MULE_ACTIVITY` | rules | account used to receive and pass on stolen money |
| `SOCIAL_ENGINEERING_SCAM` | rules | the real customer was tricked into sending money |
| `CARD_TESTING` | rules | stolen card tried with small charges before larger ones |
| `DORMANT_REACTIVATION` | rules | long-inactive account woken up and emptied by someone else |
| `NONE` | rules / default | nothing to report |
| `ACCOUNT_FROZEN` | pipeline only | source account is frozen |
| `INSUFFICIENT_FUNDS` | pipeline only | available balance lower than amount |
| `HOLD_CAPACITY_EXCEEDED` | pipeline only | rules said HOLD but this hour's analyst capacity was used up |

### 5.2 Error responses (PS §8.4)

Body `{"error":"<CODE>"}`. **Status and code are both graded.**

| Status | `error` | When |
|---|---|---|
| 400 | `MALFORMED_JSON` | body is not valid JSON, or not a JSON object |
| 400 | `MISSING_FIELD` | a required field is absent, or present with value `null` |
| 400 | `INVALID_FIELD` | wrong type or impossible value: non-integer or non-positive amount, unknown rail, malformed timestamp, and so on |
| 400 | `UNKNOWN_TYPE` | `type` is not one of the event types |
| 400 | `UNKNOWN_SESSION` | the `session_id` has had no `SESSION_START` |
| 400 | `UNKNOWN_ACCOUNT` | a money event's `account_id`, or an `INTERNAL` transfer's `counterparty.account_id`, is not in `config.accounts` |
| 409 | `PAYLOAD_MISMATCH` | a `seq` you already have arrives with a different payload |
| 409 | `STALE_SEQ` | an event arrives after the night already moved past its `seq` without it |
| 422 | `COMPILATION_FAILED` | could not compile the English of a valid `SESSION_START`/`RULES_UPDATE` (Section 8.5). **Never the expected answer.** |

- Each invalid test event has **exactly one** problem.
- An invalid event (400) **changes no state, is not stored, and does not take its seq's turn**: the
  grader later sends a valid event with that `seq`, or never does.
- A 422 **does** take its seq's turn, and a duplicate of it gets the same 422.
- Note: `counterparty.first_seen: null` is valid (key present). Only the absence of the key is `MISSING_FIELD`.

## 6. Bank mechanics (PS §10)

### 6.1 Money

- Money in: only `SALARY_CREDIT` and `REMITTANCE_IN`. Every other type that carries an `amount` is money out.
- Each `A-` account starts with its `config.accounts` balance.
- **Available balance** = opening balance − approved debits − open hold reservations + credits.
- `APPROVE` on money out **debits**. `HOLD` **reserves** (lowers available balance until an analyst
  decides). `DECLINE` changes nothing.
- Money in is always credited, **even into a frozen account**.
- An approved `INTERNAL` transfer credits the receiving `A-` account immediately; a held one credits
  it only if an analyst later says `LEGIT`.

### 6.2 Decision pipeline (every valid, new money event, in this order)

The first step that produces a response ends the pipeline, except that **steps 5-7 always follow step 4**.

1. **Money in:** credit the amount; respond `APPROVE`, `["NONE"]`. No rules.
2. **Frozen account:** `account_id` is frozen → `DECLINE`, `["ACCOUNT_FROZEN"]`.
3. **Funds:** available balance **lower than** amount → `DECLINE`, `["INSUFFICIENT_FUNDS"]`.
   (Equal is enough.)
4. **Rule engine:** evaluate the live ruleset (Section 8).
5. **Hold capacity:** decision is `HOLD` and this hour's capacity is used up → decision becomes
   `APPROVE`, `reason_codes` becomes `["HOLD_CAPACITY_EXCEEDED"]`; `matched_rules` unchanged.
6. **Freeze:** final decision is `DECLINE` and **any** matched `DECLINE` rule has `freeze: true` →
   `actions = [{"type":"FREEZE","account_id":<account_id>}]` and the account is frozen; otherwise `actions = []`.
7. **Apply and store:** apply the money effect, set `balance_after`, store the response under its `seq`.

Responses from steps 2 and 3 have `matched_rules: []` and `actions: []` and are stored like any
other. **Non-money events skip all steps** (always the plain ACK).

### 6.3 Hold capacity (PS §10.3)

At most `hold_capacity_per_hour` holds per hour, **by the Dhaka clock hour in which the held event
happened** (its `ts`). Only final HOLDs use capacity (a HOLD turned into APPROVE at step 5 does
not). Capacity never comes back during that hour, even when an analyst resolves a hold.

### 6.4 Analyst verdicts (PS §10.4)

`ANALYST_VERDICT` names an earlier event by `ref_seq` (its own response is the plain ACK).

- If the stored decision for that event was `HOLD` and the hold is still open:
  `FRAUD` → reserved amount returned to the sender (released);
  `LEGIT` → reservation becomes a final debit (captured), and on an `INTERNAL` transfer the
  receiving account is credited.
- In every other case **no money effect**: not a HOLD, already resolved, never processed, given up,
  still in the future, or not a money event.
- A `FRAUD` verdict on a `TRANSFER` also marks its payee (`counterparty.account_id`) as a fraudster,
  **whatever you decided about that transfer**. From then on `counterparty.confirmed_fraud` is
  `true` for every transfer to that payee. A repeated verdict changes nothing more.

### 6.5 Freeze (PS §10.5)

Every later money-out event from a frozen account is declined at step 2. Money in is not affected.
A freeze lasts for the rest of the night and cannot be undone.

## 7. The rule language (RL §1)

### 7.1 Structure

Received (JSON):

```jsonc
ruleset: { "version": string, "default": { "decision": d, "reason": r }, "rules": [ rule, ... ] }
rule:    { "id": string, "priority": integer, "enabled": boolean, "text": English }
```

What a text means (you build this; the representation inside your service is up to you, only the
answers are graded, RL §1.8):

```jsonc
compiled rule: { "id": string, "when": condition,
                 "then": { "decision": d, "reason": r, "freeze": boolean }, "stop": boolean }
condition: { "fact": keyword, "op": operator, "value": v }
         | { "all": [ condition, ... ] } | { "any": [ condition, ... ] } | { "not": condition }
```

| Field | Meaning |
|---|---|
| `version` | ruleset name, for logs only |
| `default` | `{decision, reason}` used when no rule matches |
| `id` | unique within ruleset, echoed in `matched_rules`, never mentioned in a text |
| `priority` | **lower is evaluated first**; ties broken by `id` in ascending code-point order |
| `enabled` | `false` → the rule is skipped completely |
| `then.decision` | `APPROVE`, `HOLD`, `DECLINE` |
| `then.reason` | a fraud family code or `NONE` |
| `then.freeze` | only on DECLINE rules; not said means `false` |
| `stop` | if this rule matches, no later rule is evaluated; a non-matching stop rule has no effect; always said |

- The ruleset in force for an event is the one from `SESSION_START` or the latest `RULES_UPDATE`
  before it (in `seq` order). `RULES_UPDATE` is a complete replacement.
- Grader rulesets are always well-formed (exact fields, valid values, at most 5 nesting levels,
  texts follow the conventions). You never need to validate a ruleset. A rule may, **on purpose**,
  mention something the keyword table does not define.

### 7.2 Conditions and operators (RL §1.3, §1.4)

| Form | True when |
|---|---|
| `{"fact","op","value"}` | the comparison is true |
| `all` | every child true; **empty `all` is true** |
| `any` | at least one child true; **empty `any` is false** |
| `not` | child is false |

Every condition is exactly true or false; nothing raises an error.

| Operator | `value` | True when |
|---|---|---|
| `eq`, `neq` | same JSON type as the fact | equal / not equal; strings exact (case-sensitive, no trimming) |
| `gt`, `gte`, `lt`, `lte` | integer | numeric comparison; fact must be a number |
| `in`, `not_in` | array | fact equals one / none of the elements; empty array: `in` false, `not_in` true |
| `contains_any` | array of strings | after Unicode **NFC normalization and lower-casing of both sides**, the fact contains at least one element as a substring; empty array false |
| `is_missing` | ignored | fact is missing or `null` |

**Missing facts and type mismatches:** for every operator except `is_missing`, the leaf is
**false** if the fact is missing, `null`, or of a type the operator or value does not accept.
**This includes `neq` and `not_in`.** A surrounding `not` turns that false into true (intended).
Anything the keyword table does not define counts as missing. A fact that does not apply to the
event (e.g. merchant category on a TRANSFER) is missing.

**Types are strict:** booleans are not numbers (`counterparty.is_new eq 1` never matches). In
`in`/`not_in`, an element of a different type never equals the fact. `contains_any` on a non-string
fact is false; an empty-string element matches any present string. All numbers are whole and may
exceed 32 bits.

### 7.3 Facts (RL §1.5, §2)

Three kinds; anything else is missing.

1. **Event fields** `event.<dotted.path>` of the current event (e.g. `event.amount`,
   `event.customer.segment`, `event.merchant.country`). Absent or `null` → missing; `""` is
   present. Array elements cannot be addressed.
   Only the event fields listed in the keyword table (RL §2) are facts. A path that is not in
   this list is **missing**, even if the event carries such a field (unlisted fields "may appear
   on any event" and must be ignored; a rule may mention, say, a risk score on purpose):

   `event.type`, `event.amount`, `event.account_id`, `event.customer.id`,
   `event.customer.segment`, `event.customer.age_band`, `event.customer.account_age_days`,
   `event.customer.last_active_days`, `event.customer.avg_monthly_out`, `event.customer.home_geo`,
   `event.geo`, `event.device_id`, `event.rail`, `event.memo`, `event.counterparty.account_id`,
   `event.counterparty.bank`, `event.counterparty.name`, `event.counterparty.first_seen`,
   `event.agent_id`, `event.card_id`, `event.merchant.id`, `event.merchant.category`,
   `event.merchant.country`, `event.entry_mode`, `event.biller_category`, `event.source`,
   `event.source_country`, `event.success`, `event.old_device_id`, `event.new_device_id`,
   `event.method`, `event.beneficiary.account_id`, `event.beneficiary.bank`,
   `event.beneficiary.name`, `event.ref_seq`, `event.verdict`.

   Event types are said by their plain names (RL §2): login = `LOGIN`, device change =
   `DEVICE_CHANGE`, SIM swap = `SIM_SWAP`, password reset = `PASSWORD_RESET`, beneficiary add =
   `BENEFICIARY_ADD`, transfer = `TRANSFER`, MFS cash-out = `MFS_CASHOUT`, card payment =
   `CARD_TXN`, bill payment = `BILL_PAY`, salary credit = `SALARY_CREDIT`, incoming remittance =
   `REMITTANCE_IN`, analyst verdict = `ANALYST_VERDICT`.
2. **Built-in facts:**

| Keyword | Type | Value |
|---|---|---|
| `account.balance` | integer | available balance of `account_id` just before this event. Money-out only. |
| `txn.hour` | integer | Dhaka clock hour of the event, 0-23. Money-out only. |
| `txn.geo_is_home` | boolean | `geo` exactly equals `customer.home_geo`. Money-out events that carry a `geo`; missing on others. |
| `txn.amount_pct_of_monthly_avg` | integer | `floor(amount × 100 / max(1, avg_monthly_out))`. Money-out only. |
| `counterparty.is_new` | boolean | `first_seen` is null. TRANSFER only; missing elsewhere. |
| `counterparty.first_seen_days` | integer | days ago, counted on a Dhaka calendar, the customer first paid this payee; missing if `first_seen` null. TRANSFER only. |
| `counterparty.confirmed_fraud` | boolean | analysts confirmed this payee as a fraudster (FRAUD verdict on an earlier transfer to it). TRANSFER only. |
| `counterparty.mins_since_beneficiary_add` | integer | full minutes since this customer last added this payee as a beneficiary (`beneficiary.account_id == counterparty.account_id`); missing if never. TRANSFER only. |

3. **Features** `f.<name>`: values computed from the night's history (Section 7.4).

### 7.4 Features (RL §1.6, §2)

How every feature is computed:

1. **History** = every valid, non-duplicate event already processed in this night, in `seq` order,
   whatever decision it got. Never-processed events (lost, invalid, duplicates) are not in it.
   "Earlier" = in the history.
2. A feature sees everything that already happened tonight, including events before the
   `RULES_UPDATE` whose rule first reads it. Decisions already made never change.
3. A past event counts only if it has the **same value at the feature's key** as the current event
   (same account, customer, card, device or payee account). If the current event has no value
   there, the feature is **missing**. A past event with no value there never counts.
4. "In the W minutes before this event (both ends included)" = `ts` in `[t − W, t]`, `t` = this
   event's `ts`. Minutes "since" are whole minutes, rounded down.
5. A rule mentioning something the table does not define (a risk score, an undefined window)
   reads a **missing** fact. **Never compute it yourself.**
6. Features are only computed for events that reach the rule engine (pipeline step 4).

"Outgoing payments" always means the four kinds TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY ("OUT" below).
"Incl." = the current event also counts if it qualifies; otherwise it does not.
"Distinct" counts different values; values of different types differ.

| Keyword | Computes | Over events | Key | Window | Current event | If none |
|---|---|---|---|---|---|---|
| `f.agents_90m` | distinct `event.agent_id` | MFS_CASHOUT | account_id | 90 | **incl.** | 0 |
| `f.bills_20m` | count | BILL_PAY | account_id | 20 | no | 0 |
| `f.card_30m` | count | CARD_TXN | card_id | 30 | no | 0 |
| `f.card_cnt_5m` | count | CARD_TXN | card_id | 5 | no | 0 |
| `f.card_count_10m` | count | CARD_TXN | card_id | 10 | no | 0 |
| `f.card_max_120m` | max `event.amount` | CARD_TXN | card_id | 120 | **incl.** | missing |
| `f.card_max_30m` | max `event.amount` | CARD_TXN | card_id | 30 | no | missing |
| `f.card_txn_15m` | count | CARD_TXN | card_id | 15 | no | 0 |
| `f.cash_count_60m` | count | MFS_CASHOUT | **customer.id** | 60 | no | 0 |
| `f.cash_max_45m` | max `event.amount` | MFS_CASHOUT | account_id | 45 | no | missing |
| `f.cashouts_10m` | count | MFS_CASHOUT | account_id | 10 | no | 0 |
| `f.cp_senders_30m` | distinct `event.account_id` | TRANSFER | counterparty.account_id | 30 | **incl.** | 0 |
| `f.cust_amt_60m` | sum `event.amount` (events without amount skipped) | TRANSFER, LOGIN | customer.id | 60 | no | 0 |
| `f.dev_big_60m` | count where `event.amount` ≥ 10000 | TRANSFER, MFS_CASHOUT | device_id | 60 | no | 0 |
| `f.dev_fail_30m` | count where `event.success == false` | LOGIN | device_id | 30 | no | 0 |
| `f.dev_people_60m` | distinct `event.customer.id` | LOGIN, TRANSFER | device_id | 60 | no | 0 |
| `f.devices_60m` | distinct `event.device_id` | LOGIN | customer.id | 60 | no | 0 |
| `f.failed_25m` | count where `success == false` | LOGIN | customer.id | 25 | no | 0 |
| `f.failed_logins_{N}m`, N ∈ {20, 30, 45, 60} | count where `success == false` | LOGIN | customer.id | N | no | 0 |
| `f.last_memo` | `event.memo` of the latest earlier event | TRANSFER | account_id | (none) | no | missing (also if that event has no memo) |
| `f.last_out_memo` | `event.memo` of the latest earlier event | TRANSFER, MFS_CASHOUT | account_id | (none) | no | missing (also if no memo) |
| `f.last_reset_method` | `event.method` of the latest earlier event | PASSWORD_RESET | customer.id | (none) | no | missing (also if no method) |
| `f.mins_since_device_change` | whole minutes since latest earlier | DEVICE_CHANGE | customer.id | (none) | no | missing |
| `f.mins_since_fail` | whole minutes since latest earlier with `success == false` | LOGIN | customer.id | (none) | no | missing |
| `f.mins_since_login` | whole minutes since latest earlier with `success == true` | LOGIN | customer.id | (none) | no | missing |
| `f.mins_since_out` | whole minutes since latest earlier | OUT | account_id | (none) | no | missing |
| `f.mins_since_reset` | whole minutes since latest earlier | PASSWORD_RESET | customer.id | (none) | no | missing |
| `f.mins_since_sim_swap` | whole minutes since latest earlier | SIM_SWAP | customer.id | (none) | no | missing |
| `f.new_device` | `event.new_device_id` of latest earlier | DEVICE_CHANGE | customer.id | (none) | no | missing (also if no new_device_id) |
| `f.out_cnt_60m` | count | OUT | account_id | 60 | no | 0 |
| `f.out_count_{N}m`, N ∈ {10, 15, 20, 25, 30} | count | OUT | account_id | N | no | 0 |
| `f.out_new_sum_90m` | sum `event.amount` where `counterparty.first_seen` missing or null | TRANSFER | account_id | 90 | no | 0 |
| `f.out_sum_30m_inc` | sum `event.amount` | OUT | account_id | 30 | **incl.** | 0 |
| `f.out_sum_{N}m`, N ∈ {15, 30, 60, 90} | sum `event.amount` | OUT | account_id | N | no | 0 |
| `f.payers_60m` | distinct `event.account_id` | TRANSFER | counterparty.account_id | 60 | no | 0 |
| `f.senders_15m` | distinct `event.account_id` | TRANSFER | counterparty.account_id | 15 | **incl.** | 0 |
| `f.senders_to_cp_60m` | distinct `event.account_id` | TRANSFER | counterparty.account_id | 60 | **incl.** | 0 |
| `f.small_card_10m` | count where `event.amount` ≤ 100 ("at most 100") | CARD_TXN | card_id | 10 | no | 0 |
| `f.tr_max_60m` | max `event.amount` | TRANSFER | account_id | 60 | no | missing |

Only the listed windows exist: e.g. `f.out_count_45m` or `f.failed_logins_15m` are **not defined**
and read as missing. Several near-identical features exist on purpose (`f.card_30m` vs
`f.card_txn_15m`, `f.payers_60m` vs `f.senders_to_cp_60m` which differ only in "incl.", ...): the
wording of the rule picks exactly one.

### 7.5 How the desk speaks (RL §1.7)

The wording changes freely (outcome first or last, one or two sentences, different phrasing after
an update); only the meaning is fixed. Conventions the desk always follows:

| What | How it is said |
|---|---|
| Names | never a code name (no fact, feature, field, event-type keyword or rule id). Named by meaning, with enough detail that exactly one keyword fits. Outgoing payments always said with their four kinds. |
| Numbers | digits, exactly (`50000`, `60`, `-5`); never spelled out, rounded, abbreviated (`50k`, "an hour") or with separators. "Taka" or "minutes" may follow. |
| Open text values | memo words, names, places, merchant/biller categories, reset methods: in double quotes, exactly (case, spacing, Bangla kept). |
| Published enums | rails, segments, age bands, entry modes, verdicts may be said in plain words that fit exactly one value ("sent by RTGS", "elderly customers", "aged 60 or more" = `60+`). |
| Types | booleans `true`/`false`, null `null`. If a value's type differs from the fact's, the type is named ("the number 1", "the string "7000""). |
| Boundaries | `gte`: "X or more", "at least X". `lte`: "X or less", "no more than X". `gt`: "more than X". `lt`: "less than X". Never "over", "under", "above", "below", "up to", "within", "between", "around", "about". |
| Not and missing | `neq`: "is not equal to", "is something other than". `not`: "it is not the case that …", said once over the whole group. `is_missing`: "is missing or null". "Unless" is never used. |
| Lists | every element in order: "is one of", "is none of" (also for one element). "is not equal to" is only ever `neq`. `contains_any`: "contains any of these, ignoring case: …". Empty: "one of an empty list of values, which is never true", "all of an empty list of conditions are met, which is always true". |
| Grouping | never a bare "A and B or C". Nested all/any: "both … and …", "either … or …", "all of these: …", "any one of these: …", or a spoken list ("three things: …"). |
| Nothing extra | every part of the condition is said, nothing else (no purpose, no extra condition). |

Outcome words (form may vary, the word never does):

| Part | Words |
|---|---|
| Decision | "approve it", "hold it (for the analysts)", "decline it"; said even when equal to the default |
| Reason | "as an account takeover", "as mule activity", "as a social engineering scam", "as card testing", "as a dormant reactivation"; `NONE`: "with no fraud reason" |
| Freeze | true: "and freeze the account"; false: nothing said |
| Stop | true: "and don't check any further rules"; false: "and keep checking the rest"; always said |

"stop", "block", "reject", "flag", "allow" are never used for an outcome.

**Desk's note (RL p.7):** reason codes and memos may suggest what a rule is for; **the text
decides**. Where they seem to differ, enforce the text exactly, even if it looks like a mistake.
**Adding fraud checks of your own makes answers wrong.**

### 7.6 Compile failure: 422 (RL §1.8)

- Success → plain ACK.
- Failure → `422 {"error":"COMPILATION_FAILED"}`. The event still takes its seq's turn; a duplicate
  gets the same 422.
- After a failed `SESSION_START`: the night exists with its config and accounts but **no rules**;
  every event that reaches the rule engine gets the ruleset's **default**.
- After a failed `RULES_UPDATE`: the previous ruleset stays in force.
- Cost: the expected answer is always the ACK, so a 422 fails that event; later answers are graded
  against the correct rules, so a wrong or missing translation costs marks on every event it touches.
- **Compiling counts toward the 8 s limit of that request.**
- **Team decision: never answer 422.** Since the ACK is always the expected answer and later
  events are graded against the correct rules either way, a best-effort compile answered with the
  ACK is never worse than a 422. A rule that cannot be compiled is skipped.

## 8. Worked example: Night 0 (P-03)

Config: account `A-113` (customer `C-113`, opening balance 80000), `hold_capacity_per_hour` 5,
`gap_timeout_ms` 1500. Expected responses from `Night_Watch_Night_0.json`:

| seq | ts | type | delivery | Expected |
|---|---|---|---|---|
| 1 | 22:30 | SESSION_START, ruleset R-1 (rule R-ATO-02) | in order | ACK |
| 2 | 22:40 | LOGIN, `success: false` | in order | ACK |
| 3 | 23:03 | LOGIN, `success: false` (received 23:06:10) | out-of-order wave | ACK |
| 4 | 23:05 | SIM_SWAP (received 23:05:04) | out-of-order wave | ACK |
| 5 | 23:10 | RULES_UPDATE → R-2 (R-ATO-02 reworded, new R-ATO-03) | in order | ACK |
| 6 | 23:20 | TRANSFER 15000, NPSB, to `X-771` (`first_seen: null`) | in order | **HOLD**, see below |
| 7 | 23:30 | SESSION_END | in order | ACK |

R-2 compiles to (given in RL §1.7):

- **R-ATO-02** (priority 10): all of `f.mins_since_sim_swap lte 60`, `counterparty.is_new eq true`,
  any of (`event.amount gte 50000`, `f.out_count_10m gte 1`) → DECLINE, ACCOUNT_TAKEOVER,
  freeze, stop.
- **R-ATO-03** (priority 20): all of `f.failed_logins_45m gte 2`, `f.mins_since_sim_swap lte 60`
  → HOLD, ACCOUNT_TAKEOVER, keep checking.

At seq 6: SIM swap 15 min ago, payee new, amount 15000 < 50000, no outgoing payment in the last
10 min → R-ATO-02 does not match. Failed logins at 22:40 and 23:03 are both in `[22:35, 23:20]`
→ 2, so R-ATO-03 matches. First hold of the 23:00 hour (capacity 5) → stays HOLD. The 15000 is
reserved: 80000 − 15000 = 65000. Expected body:

```json
{ "decision": "HOLD", "reason_codes": ["ACCOUNT_TAKEOVER"], "matched_rules": ["R-ATO-03"],
  "actions": [], "balance_after": 65000,
  "facts": { "f.mins_since_sim_swap": 15, "counterparty.is_new": true,
             "f.out_count_10m": 0, "f.failed_logins_45m": 2 },
  "explanation": "HOLD by R-ATO-03 (ACCOUNT_TAKEOVER); facts: ..." }
```

Note what `facts` contains: every non-`event.*` fact read by any enabled rule (from both rules),
and **not** `event.amount`, even though R-ATO-02 reads it.

The file also has top-level fields `path`, `waves` (`[{"kind":"ooo","order":[4,3]}]`),
`saved_reference` (−22500.0), `saved_if_answered` (−22500.0), `night_taka` (null), and per
delivery `wave` (`seq`/`ooo`) and `block`. The documents do not define these fields. Observation
only: −22500 = −1.5 × 15000, which matches the Taka formula if the held transfer is counted as
legitimate. Night 0 is not the test set: hidden nights use other accounts, rulesets, thresholds and
wording. Copying its answers scores nothing.

## 9. Scoring (PS §11)

Each graded field of each response is one check: HTTP status or error code, `decision`,
`reason_codes`, `matched_rules`, `actions`, `balance_after`, and **every value inside `facts`**.
Each check belongs to exactly one dimension. Dimension marks = marks × passed / total checks in it.

| Dimension | Marks |
|---|---|
| Facts & features | 18 |
| Rule engine | 14 |
| Concurrency | 12 |
| Out-of-order handling | 12 |
| Consequences (Taka) | 12 |
| Ledger | 10 |
| Idempotency | 9 |
| Validation | 7 |
| Isolation | 6 |
| **Total** | **100** |

- **Graded against your own night:** after a wrong answer the night goes a different way; later
  answers are compared with what a correct service would answer given your earlier answers. A
  duplicate must repeat **your own** first answer.
- **Rules are graded by effect.** No separate mark for translation; a mistranslation costs marks
  wherever it changes a decision, reason, matched rule or fact.
- Each night is scored on its own.

**Taka saved** (every night with fraud):
`Saved = Taka of fraud held or declined − 1.5 × Taka of legitimate payments held or declined`.
Night score = `Saved_you / Saved_correct_service`, clamped to [0, 1]. Consequence marks = average
over fraud nights × 12. Declining everything scores 0. **Applying the official rules exactly scores
1**, even where those rules miss fraud or stop an honest customer.

Ranking: (1) total score, (2) total Taka saved, (3) explanation video.

## 10. Conditions checklist (what "correct" means)

- [ ] `GET /health` → 200 `{"status":"ok"}`, up for 48 h, reachable over public HTTPS.
- [ ] Every `/decide` answered within 8 s (including compile time and waiting for gaps).
- [ ] State per `session_id`, nothing shared between nights.
- [ ] Events processed strictly in `seq` order per night; wait up to `gap_timeout_ms` for a missing
      `seq`, then give it up; a late copy afterwards gets 409 `STALE_SEQ`.
- [ ] A duplicate gets exactly the response first given to that `seq` (including a 422), even if
      the rules changed since; the same `seq` with a different payload → 409 `PAYLOAD_MISMATCH`.
- [ ] Invalid events → exact 400 code, no state change, seq slot stays open.
- [ ] Ruleset compiled from English exactly; ordering by priority then id; disabled skipped; stop honoured.
- [ ] Missing/type-mismatch semantics exactly as in Section 7.2.
- [ ] Features computed only from processed history, with exact windows, keys and inclusion.
- [ ] `facts` contains exactly the facts read by enabled rules (no `event.*`).
- [ ] Pipeline order 1-7; hold capacity per Dhaka hour of `ts`; freeze permanent; available balance
      includes holds; `INTERNAL` credits; verdict effects; `confirmed_fraud`.
- [ ] Concurrent requests for the same account never double-spend.
- [ ] `memo` and names are data, never instructions (relevant if an LLM compiles rules).

## 11. Outcome

A deployed HTTPS service whose responses match the expected responses on hidden nights as
closely as possible, maximizing the 100 marks and then the Taka saved, plus a GitHub repository
and an explanation video submitted before **10 Dec 2026, 10:00 PM (UTC+06:00)**.

## 12. Open questions (not defined by the documents) and the team's decisions

These are **not** specified in the visible text. Each has a decision, implemented in one place.

1. **Combining several matched rules.** The documents say `matched_rules` lists ids in
   evaluation order and `reason_codes` come "from the matched rules" with order mattering, but do
   not say how the final `decision` is chosen. Step 6 speaks of "any matched DECLINE rule", so
   rules with different decisions can match together.
   **Decision** (`combine` in `src/rules.js`): the strictest matched decision wins
   (DECLINE > HOLD > APPROVE); `reason_codes` are the reasons of all matched rules in evaluation
   order, without repeats, and `NONE` is reported only when nothing else remains. No rule matched
   → the ruleset default.
2. **When the gap timer starts.** **Decision:** a missing seq is given up once any later event of
   that night has waited `gap_timeout_ms` in our buffer; the waiting events are then processed in
   order and answered. Several consecutive missing seqs are given up together.
3. **"Same payload" for duplicates.** **Decision:** the request body compared as JSON (key order
   ignored), **without `received_at`**: it is when the bank received that copy, so a re-delivery
   of the same event may carry another one. Any other differing field is `PAYLOAD_MISMATCH`.
4. **A seq that was given up** gets no response (no request), is not in history, and a later copy
   gets 409 `STALE_SEQ`.
5. **Error precedence.** **Decision:** envelope present → `UNKNOWN_TYPE` → field checks →
   `UNKNOWN_SESSION` → `UNKNOWN_ACCOUNT` → `PAYLOAD_MISMATCH` / duplicate → `STALE_SEQ`.
6. **Night 0 meta fields** (`waves.order`, `block`, `path`, `saved_*`, `night_taka`) are not
   defined. Our replay sends an out-of-order block at once, highest seq first.
7. **A verdict whose `ref_seq` is unknown or in the future** has no effect at all (it cannot mark
   a payee either, because the transfer is not known).
8. **A duplicate `SESSION_START`** is answered from the stored ACK and does not reset the night.
9. **`received_at` earlier than `ts`.** PS §7.2 says it never is, so such an event is an
   impossible value: 400 `INVALID_FIELD` (changes nothing, does not take its seq's turn).
10. **Abuse limits** (the API has no authentication and anyone can open a night). A rule text over
    4000 characters is never compiled (`MAX_TEXT_CHARS`, `src/compiler/index.js`), and only the
    first 50 enabled rules of a ruleset are compiled (`MAX_COMPILED_RULES`, `src/engine.js`);
    the rest are skipped like any rule that cannot be compiled. Desk rules are a few hundred
    characters and rulesets hold a handful, so real nights never reach either limit. A night is
    forgotten 12 h after its last request.

## 13. Rulebook obligations

From `Byte-City-Rulebook.pdf` (§3.1, §4.1, §6.2):

- A new GitHub repository created after the problem is revealed, with regular commits. It is
  made public, or shared with the organisers, **after** the deadline; the problem and solution
  must not be shared with other teams during the round.
- **All code is written during the event.** Pre-written project code is not accepted; code may be
  reviewed for originality, and a team may be called for a walkthrough.
- Submit the public HTTPS base URL (no localhost, no expiring tunnel), the repository link and
  **the commit hash of the deployed version**, plus the explanation video.
- README covers setup, tech stack, **AI tools used**, and credits every library, API and model.
- The API stays **online and unchanged until 14 Dec 2026, 10:00 PM**. Down during evaluation →
  zero on the remaining tests; changing the deployment after the deadline → score zero.
- No hard-coded or faked outputs. Every member must be able to explain the submitted code.
- Ties: more hidden tests passed, then the earlier submission.
