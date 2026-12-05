/**
 * The two gaps of the link between a clinic and a radiology centre (radlink.ts holds the rest).
 *
 * CANCELLING AFTER THE PATIENT ARRIVED
 *   Before arrival (received, booked): the clinic cancels at once (clinicCancel in radlink.ts, unchanged).
 *   From arrival until the pictures are delivered (checked in, pictures taken, report signed but not yet delivered): the clinic sends a cancellation
 *   REQUEST with a reason. Nothing is cancelled yet. The centre answers:
 *     accept: the referral is cancelled. The centre chooses what it charges: nothing, the full price, or an amount it types with a note.
 *             When the clinic pays by statement, that charge becomes the price of the cancelled referral and the next monthly statement bills it
 *             (a line "Cancellation charge"), so it is billed once. When the patient pays at the centre, the charge stays at the centre and no money fact
 *             crosses to the clinic: the clinic only reads that the request was accepted.
 *     refuse: with a reason; the work goes on and the clinic reads the reason.
 *   The clinic can withdraw a request the centre has not answered. One open request per referral (a unique index). While a request is open the referral
 *   does not move: no new status, no delivery, no cancel by the centre; signing a report delivers nothing until the request is answered.
 *   Once the pictures were delivered the request is refused: a corrected report or a credit note is the way.
 *
 * CREDIT NOTES ON A STATEMENT
 *   An issued statement is locked and is one bill in the clinic. A correction is a credit note: a negative statement linked to the original, with lines
 *   (each pointing to the line it corrects, never more than that line's price minus earlier credits) and a reason. It lowers the clinic's bill once.
 *   RULE FOR A CREDIT LARGER THAN WHAT IS STILL OWED: payments already made stay as they are (nothing is paid back through the system). The bill is lowered
 *   only down to what was already paid, and the rest is kept as a credit of this clinic at the centre. It is taken off the next statement issued to that
 *   clinic (carry_applied on that statement), and its bill is smaller by that much. The centre must choose this in so many words (rest = 'carry'),
 *   otherwise the credit note is refused with a sentence that gives the numbers.
 *
 * Only order and money facts cross between the two organisations: numbers, states, reasons, charges. Never a medical finding.
 * Every crossing that changes something writes an audit line in BOTH organisations.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { asOrg } from './lablink';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
type Who = { orgId: string; userId?: string | null; name?: string; branchOk?: (b: string) => boolean };

const log = (q: Q, orgId: string, userId: string | null | undefined, action: string, entity: string, id: string, summary: string) =>
  q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [orgId, userId ?? null, action, entity, id, summary]);
const orgName = async (q: Q, id: string) => (await q('select name from organisations where id = $1', [id]))[0]?.name ?? '';
const money = (n: any) => Math.round(Number(n || 0) * 100) / 100;
const isId = (x: any) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x ?? ''));
const clean = (s: any, max: number) => String(s ?? '').trim().slice(0, max);
/** One line of the request history kept on the clinic's referral. */
const event = (e: Record<string, any>) => JSON.stringify([{ at: new Date().toISOString(), ...e }]);
/** The centre's statuses in which the patient has arrived but the pictures are not delivered yet: the request applies. */
export const AFTER_ARRIVAL = ['checked_in', 'acquired', 'reported'];

/** Is a cancellation request of the clinic waiting for an answer on this referral? Run in the centre. */
export async function openRequest(q: Q, referralId: string) { return (await q(`select id from rad_cancel_requests where referral_id = $1 and state = 'open'`, [referralId]))[0] ?? null; }
export const WAITING = 'The clinic asked to cancel this referral. Answer the request first (Radiology centre, Referrals, cancellation requests).';

async function clinicOrder(q: Q, clinic: Who, orderId: string) {
  if (!isId(orderId)) throw new NotFoundException();
  const [o] = await q('select id, number, branch_id, state, payer, centre_org_id, centre_name, hub_referral_id, hub_referral_number, cancel_state from rad_orders where id = $1 and deleted_at is null', [orderId]);
  if (!o) throw new NotFoundException();
  if (clinic.branchOk && !clinic.branchOk(o.branch_id)) throw new BadRequestException('No access to this branch');
  return o;
}

// ------------------------------------------------------------------ the clinic asks, or takes the request back

export async function askCancel(q: Q, clinic: Who, orderId: string, reason: any) {
  const why = clean(reason, 500); if (why.length < 3) throw new BadRequestException('Write the reason. The centre will read it.');
  const o = await clinicOrder(q, clinic, orderId);
  if (o.state === 'cancelled') throw new BadRequestException('This referral was already cancelled');
  if (!o.hub_referral_id) throw new BadRequestException('This referral is not at a centre on the hub');
  const me = await orgName(q, clinic.orgId);
  const made = await asOrg(q, clinic.orgId, o.centre_org_id, async () => {
    const [r] = await q('select id, number, status, price, payer, pictures_delivered_at from rad_referrals where id = $1 and source_order_id = $2 and deleted_at is null for update', [o.hub_referral_id, o.id]);
    if (!r) throw new BadRequestException('The centre no longer has this referral');
    if (r.status === 'cancelled') throw new BadRequestException('This referral was already cancelled');
    if (r.pictures_delivered_at || r.status === 'delivered') throw new BadRequestException('The pictures were already delivered to the clinic, so this referral cannot be cancelled. Ask the centre for a corrected report or a credit note.');
    if (!AFTER_ARRIVAL.includes(r.status)) throw new BadRequestException('The patient has not arrived at the centre yet, so the referral can be cancelled at once. Use "Cancel this referral".');
    if (await openRequest(q, r.id)) throw new BadRequestException('A cancellation request for this referral is already waiting for the centre');
    const [x] = await q(`insert into rad_cancel_requests(org_id, referral_id, clinic_org_id, order_id, order_number, clinic_name, status_at_request, price_at_request, payer, reason, asked_by)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`, [o.centre_org_id, r.id, clinic.orgId, o.id, o.number, me, r.status, money(r.price), r.payer, why, clinic.name ?? null]);
    await log(q, o.centre_org_id, null, 'create', 'rad_cancel_request', x.id, `${me} asked to cancel referral ${r.number} (their referral ${o.number}) at status ${r.status}. Reason: ${why}`);
    return { number: r.number, status: r.status };
  });
  await q(`update rad_orders set cancel_state = 'asked', cancel_answer = null, cancel_charge = null, cancel_at = now(), cancel_log = cancel_log || $2::jsonb, updated_at = now() where id = $1`,
    [o.id, event({ event: 'asked', by: clinic.name ?? null, reason: why })]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'rad_order', o.id, `Cancellation of referral ${o.number} asked from ${o.centre_name} (their referral ${made.number}, status ${made.status}). Reason: ${why}`);
  return { ok: true, state: 'asked' };
}

export async function withdrawCancel(q: Q, clinic: Who, orderId: string) {
  const o = await clinicOrder(q, clinic, orderId);
  if (!o.hub_referral_id) throw new BadRequestException('This referral is not at a centre on the hub');
  const me = await orgName(q, clinic.orgId);
  const done = await asOrg(q, clinic.orgId, o.centre_org_id, async () => {
    const [r] = await q(`update rad_cancel_requests set state = 'withdrawn', answered_at = now(), answered_by = $3 where referral_id = $1 and clinic_org_id = $2 and state = 'open' returning id`, [o.hub_referral_id, clinic.orgId, clinic.name ?? null]);
    if (!r) return null;
    await log(q, o.centre_org_id, null, 'update', 'rad_cancel_request', r.id, `${me} withdrew the cancellation request for referral ${o.hub_referral_number} (their referral ${o.number}). The work goes on.`);
    return r;
  });
  if (!done) throw new BadRequestException('There is no cancellation request waiting for the centre on this referral. The centre may have answered it already.');
  await q(`update rad_orders set cancel_state = 'withdrawn', cancel_at = now(), cancel_log = cancel_log || $2::jsonb, updated_at = now() where id = $1`, [o.id, event({ event: 'withdrawn', by: clinic.name ?? null })]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'rad_order', o.id, `Cancellation request for referral ${o.number} withdrawn (${o.centre_name}). The referral goes on.`);
  return { ok: true, state: 'withdrawn' };
}

// ------------------------------------------------------------------ the centre answers

const REQ_SQL = `select x.id, x.referral_id, r.number as referral_number, r.status, r.image_type, pe.full_name as patient, x.clinic_name, x.order_number, x.status_at_request, x.price_at_request, x.payer, x.reason, x.asked_at, x.asked_by,
  x.state, x.answered_at, x.answered_by, x.answer_reason, x.charge_kind, x.charge, x.charge_note
  from rad_cancel_requests x join rad_referrals r on r.id = x.referral_id join patients p on p.id = r.patient_id join persons pe on pe.id = p.person_id`;
/** Centre side: the requests waiting for an answer first, then the answered ones (the history). With referral, only that referral's. */
export async function cancelRequests(q: Q, referralId?: string) {
  if (referralId !== undefined && !isId(referralId)) throw new NotFoundException();
  const rows = referralId ? await q(`${REQ_SQL} where x.referral_id = $1 order by x.asked_at desc`, [referralId]) : await q(`${REQ_SQL} order by (x.state = 'open') desc, x.asked_at desc limit 300`);
  return { open: rows.filter((r) => r.state === 'open').length, rows };
}
async function requestForAnswer(q: Q, centre: Who, id: string) {
  if (!isId(id)) throw new NotFoundException();
  const [x] = await q('select * from rad_cancel_requests where id = $1 for update', [id]); if (!x) throw new NotFoundException();
  if (x.state !== 'open') throw new BadRequestException('This cancellation request was already answered or withdrawn');
  const [r] = await q('select id, number, status, price, payer, branch_id, statement_id, pictures_delivered_at from rad_referrals where id = $1 and deleted_at is null for update', [x.referral_id]); if (!r) throw new NotFoundException();
  if (centre.branchOk && !centre.branchOk(r.branch_id)) throw new BadRequestException('No access to this branch');
  return { x, r };
}

export async function refuseCancel(q: Q, centre: Who, id: string, reason: any) {
  const why = clean(reason, 500); if (why.length < 3) throw new BadRequestException('Write the reason of the refusal. The clinic will read it.');
  const { x, r } = await requestForAnswer(q, centre, id), me = await orgName(q, centre.orgId);
  await q(`update rad_cancel_requests set state = 'refused', answered_at = now(), answered_by = $2, answer_reason = $3 where id = $1`, [x.id, centre.name ?? null, why]);
  await log(q, centre.orgId, centre.userId, 'update', 'rad_cancel_request', x.id, `Cancellation of referral ${r.number} refused (${x.clinic_name}, their referral ${x.order_number}). Reason: ${why}`);
  await asOrg(q, centre.orgId, x.clinic_org_id, async () => {
    const [o] = await q(`update rad_orders set cancel_state = 'refused', cancel_answer = $3, cancel_at = now(), cancel_log = cancel_log || $4::jsonb, updated_at = now() where id = $1 and hub_referral_id = $2 returning id`,
      [x.order_id, r.id, why, event({ event: 'refused', by: me, reason: why })]);
    if (o) await log(q, x.clinic_org_id, null, 'update', 'rad_order', o.id, `${me} refused the cancellation of referral ${x.order_number}. The work goes on. Reason: ${why}`);
  });
  return { ok: true, state: 'refused' };
}

export async function acceptCancel(q: Q, centre: Who, id: string, b: any) {
  const kind = String(b?.charge ?? ''), note = clean(b?.note, 500);
  if (!['none', 'full', 'amount'].includes(kind)) throw new BadRequestException('Choose what the centre charges: nothing, the full price, or an amount');
  const { x, r } = await requestForAnswer(q, centre, id);
  if (r.status === 'cancelled') throw new BadRequestException('This referral was already cancelled');
  if (r.pictures_delivered_at) throw new BadRequestException('The pictures were already delivered to the clinic, so this referral cannot be cancelled');
  if (r.statement_id) throw new BadRequestException('This referral is on a statement. Correct the statement with a credit note.');
  const price = money(r.price); let charge = 0;
  if (kind === 'full') { if (!(price > 0)) throw new BadRequestException('This referral has no price, so there is no full price to charge. Choose nothing, or type an amount.'); charge = price; }
  if (kind === 'amount') {
    charge = money(b?.amount);
    if (!(charge > 0)) throw new BadRequestException('The amount charged must be above zero. To charge nothing, choose nothing.');
    if (price > 0 && charge > price) throw new BadRequestException(`The amount charged cannot be above the price of the referral (${price})`);
    if (!note) throw new BadRequestException('Write a note that explains the amount charged. The clinic will read it.');
  }
  const me = await orgName(q, centre.orgId), clinicPays = r.payer === 'clinic';
  // the charge becomes the price of the cancelled referral: a statement bills it when the clinic pays; the centre collects it when the patient pays
  await q(`update rad_referrals set status = 'cancelled', cancel_reason = $2, cancel_charge = $3, cancelled_at = now(), price = $3, updated_at = now() where id = $1`, [r.id, `Cancelled at the clinic's request: ${x.reason}`, charge]);
  await q(`update rad_cancel_requests set state = 'accepted', answered_at = now(), answered_by = $2, charge_kind = $3, charge = $4, charge_note = $5 where id = $1`, [x.id, centre.name ?? null, kind, charge, note || null]);
  const words = charge > 0 ? `charge ${charge}${kind === 'full' ? ' (the full price)' : ''}${note ? `. Note: ${note}` : ''}${clinicPays ? ', billed on the next statement' : ', paid by the patient at the centre'}` : 'no charge';
  await log(q, centre.orgId, centre.userId, 'update', 'referral', r.id, `Cancellation accepted for ${x.clinic_name} (their referral ${x.order_number}) at status ${r.status}: ${words}. Clinic's reason: ${x.reason}`);
  // what the clinic reads: the answer, and the charge only when the clinic itself pays
  const told = clinicPays ? charge : null, toldWords = clinicPays ? (charge > 0 ? `charge ${charge}, billed on the next statement` : 'no charge') : 'any charge is settled by the patient at the centre';
  await asOrg(q, centre.orgId, x.clinic_org_id, async () => {
    const [o] = await q(`update rad_orders set state = 'cancelled', state_at = now(), cancel_reason = $3, cancelled_by = 'the clinic', cancel_state = 'accepted', cancel_answer = $4, cancel_charge = $5,
        price = case when payer = 'clinic' then $5 else price end, cancel_at = now(), cancel_log = cancel_log || $6::jsonb, updated_at = now() where id = $1 and hub_referral_id = $2 returning id`,
      [x.order_id, r.id, x.reason, clinicPays ? note || null : null, told, event({ event: 'accepted', by: me, charge: told, charge_kind: clinicPays ? kind : null, note: clinicPays ? note || null : null })]);
    if (o) await log(q, x.clinic_org_id, null, 'update', 'rad_order', o.id, `${me} accepted the cancellation of referral ${x.order_number}: ${toldWords}.`);
  });
  return { ok: true, state: 'accepted', charge };
}

// ------------------------------------------------------------------ credit notes

/** The original statement with each line's price, what earlier credit notes took off it, and the clinic's bill. Run in the centre. */
async function original(q: Q, id: string, lock = false) {
  if (!isId(id)) throw new NotFoundException();
  const [s] = await q(`select * from rad_statements where id = $1 and deleted_at is null${lock ? ' for update' : ''}`, [id]); if (!s) throw new NotFoundException();
  const lines = await q(`select l.id, l.referral_number, l.order_number, l.image_type, l.delivered_on, l.price, l.note,
    coalesce((select -sum(c.price) from rad_statement_lines c join rad_statements cs on cs.id = c.statement_id and cs.deleted_at is null where c.credit_line_of = l.id), 0) as credited
    from rad_statement_lines l where l.statement_id = $1 order by l.delivered_on, l.referral_number`, [id]);
  return { s, lines };
}

/**
 * A credit note on an issued statement. b.lines = [{ line_id, amount }], b.reason, and b.rest = 'carry' when the credit is larger than what the clinic
 * still owes on the bill (the rest waits for the next statement). Lowers the clinic's bill once, writes in both organisations.
 */
export async function creditNote(q: Q, centre: Who, id: string, b: any) {
  const why = clean(b?.reason, 500); if (why.length < 3) throw new BadRequestException('Write the reason of the credit note. The clinic will read it.');
  const { s, lines } = await original(q, id, true);
  if (s.kind !== 'statement' || s.status !== 'issued') throw new BadRequestException('A credit note is made on an issued statement');
  const asked: { line_id: string; amount: number }[] = Array.isArray(b?.lines) ? b.lines.map((x: any) => ({ line_id: String(x?.line_id ?? ''), amount: money(x?.amount) })).filter((x: any) => x.amount !== 0) : [];
  if (!asked.length) throw new BadRequestException('Choose at least one line and the amount to credit on it');
  const seen = new Set<string>(), out: { line: any; amount: number }[] = [];
  for (const a of asked) {
    const line = lines.find((l) => l.id === a.line_id); if (!line) throw new BadRequestException('A line of the credit note is not a line of this statement');
    if (seen.has(line.id)) throw new BadRequestException('A line can appear once on a credit note'); seen.add(line.id);
    if (!(a.amount > 0)) throw new BadRequestException('The amount to credit on a line must be above zero');
    const left = money(Number(line.price) - Number(line.credited)); if (a.amount > left) throw new BadRequestException(`Only ${left} is left to credit on the line of referral ${line.referral_number}`);
    out.push({ line, amount: a.amount });
  }
  const n = money(out.reduce((t, x) => t + x.amount, 0));
  // the clinic's bill: how much of the credit can lower it (down to what was already paid), and the rest
  const bill = await asOrg(q, centre.orgId, s.clinic_org_id, async () => (await q('select id, amount, paid from expenses where id = $1 and rad_statement_id = $2 and deleted_at is null for update', [s.clinic_expense_id, s.id]))[0]);
  if (!bill) throw new BadRequestException('The clinic no longer has the bill of this statement');
  const owed = money(Number(bill.amount) - Number(bill.paid)), lower = Math.min(n, owed), carried = money(n - lower);
  if (carried > 0 && b?.rest !== 'carry') throw new BadRequestException(`This credit note (${n}) is larger than what the clinic still owes on statement ${s.number} (${owed}). Payments already made stay. Choose to keep the rest (${carried}) as a credit for the next statement to this clinic.`);
  await q('select pg_advisory_xact_lock(hashtext($1))', [`rad_statements:${centre.orgId}`]);
  const [cn] = await q(`insert into rad_statements(org_id, number, kind, credit_of, clinic_org_id, clinic_name, month, status, issued_on, issued_by, total, reason, carried, clinic_expense_id, created_by)
    values ($1,(select coalesce(max(number), 0) + 1 from rad_statements),'credit',$2,$3,$4,$5,'issued',current_date,$6,$7,$8,$9,$10,$11) returning id, number`,
    [centre.orgId, s.id, s.clinic_org_id, s.clinic_name, s.month, centre.name ?? null, -n, why, carried, s.clinic_expense_id, centre.userId ?? null]);
  for (const x of out) await q(`insert into rad_statement_lines(org_id, statement_id, referral_number, order_number, image_type, delivered_on, price, credit_line_of, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [centre.orgId, cn.id, x.line.referral_number, x.line.order_number, x.line.image_type, x.line.delivered_on, -x.amount, x.line.id, why]);
  const me = await orgName(q, centre.orgId);
  await asOrg(q, centre.orgId, s.clinic_org_id, async () => {
    if (lower > 0) await q('update expenses set amount = amount - $2, updated_at = now() where id = $1', [bill.id, lower]);
    await log(q, s.clinic_org_id, null, 'update', 'expense', bill.id, `Credit note ${cn.number} from ${me} on radiology statement ${s.number}: ${n}. The bill went down by ${lower}${carried > 0 ? `; ${carried} is kept as credit for the next statement` : ''}. Reason: ${why}`);
  });
  await log(q, centre.orgId, centre.userId, 'create', 'rad_statement', cn.id, `Credit note ${cn.number} on statement ${s.number} for ${s.clinic_name}: ${n}${carried > 0 ? ` (${lower} off the bill, ${carried} kept for the next statement)` : ''}. Reason: ${why}`);
  return { id: cn.id, number: cn.number, total: -n, lowered: lower, carried };
}

/** Credit of this clinic at the centre that waits for the next statement: kept by credit notes minus what issued statements already took. Run in the centre. */
export async function creditWaiting(q: Q, clinicOrg: string) {
  const [{ n }] = await q(`select coalesce(sum(carried) filter (where kind = 'credit'), 0) - coalesce(sum(carry_applied) filter (where kind = 'statement' and status = 'issued'), 0) as n
    from rad_statements where clinic_org_id = $1 and deleted_at is null`, [clinicOrg]);
  return money(n);
}

/** Centre side: per linked clinic, what was billed, credited and paid, what is still owed, and credit waiting for the next statement. */
export async function clinicBalances(q: Q, centreOrg: string) {
  const rows = await q(`select l.id as link_id, l.clinic_name, l.clinic_org_id, l.unlinked_at,
      coalesce((select sum(s.total) from rad_statements s where s.clinic_org_id = l.clinic_org_id and s.kind = 'statement' and s.status = 'issued' and s.deleted_at is null), 0) as billed,
      coalesce((select -sum(s.total) from rad_statements s where s.clinic_org_id = l.clinic_org_id and s.kind = 'credit' and s.deleted_at is null), 0) as credited,
      coalesce((select sum(s.carry_applied) from rad_statements s where s.clinic_org_id = l.clinic_org_id and s.kind = 'statement' and s.status = 'issued' and s.deleted_at is null), 0) as carry_used,
      coalesce((select sum(s.paid) from rad_statements s where s.clinic_org_id = l.clinic_org_id and s.kind = 'statement' and s.status = 'issued' and s.deleted_at is null), 0) as paid,
      coalesce((select sum(s.carried) from rad_statements s where s.clinic_org_id = l.clinic_org_id and s.kind = 'credit' and s.deleted_at is null), 0) as carried
    from rad_links l where l.centre_org_id = $1 order by l.unlinked_at nulls first, l.created_at desc`, [centreOrg]);
  // one row per clinic (a clinic that linked twice shows once)
  const byClinic = new Map<string, any>();
  for (const r of rows) if (!byClinic.has(r.clinic_org_id)) byClinic.set(r.clinic_org_id, r);
  return [...byClinic.values()].map((r) => {
    const billed = money(r.billed), credited = money(r.credited), paid = money(r.paid), waiting = money(Number(r.carried) - Number(r.carry_used));
    // owed: billed, minus credit notes and credit taken off bills, minus payments; credit still waiting is not owed money, it is shown on its own
    const owed = money(billed - credited - Number(r.carry_used) + Number(r.carried) - paid);
    return { link_id: r.link_id, clinic_name: r.clinic_name, ended: !!r.unlinked_at, billed, credited, paid, owed, credit_waiting: waiting };
  });
}
