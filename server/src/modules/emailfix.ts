/**
 * Follow up of email addresses that do not work, until a person fixes them.
 *
 * - A mail server refused the address for good (a delivery failure report, or a refusal at the moment of sending): the patient's address is
 *   flagged (nothing more is sent to it, as before) and an item opens on the list "Email addresses to fix".
 * - A mail server reports a delay: the mail servers keep trying by themselves, so nothing is flagged. After DELAYS reports for the same address
 *   within DELAY_DAYS days the address goes on the list too, still without a flag.
 * - A person closes the item: corrects the address (and may send again the failed messages that still make sense), confirms that the address
 *   is right, or switches the patient to "no email". A trigger in the database closes the item whichever screen changed the patient.
 * Everything is written in the audit log. The list is behind the organisation wall like every clinic table.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { pool, tx } from '../db/db';
import { audit } from '../core/auth';
import { enqueueMessage } from './messaging';
import type { Bounce } from './inbox';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
type Who = { orgId: string; userId?: string; name?: string };
export const DELAYS = 3, DELAY_DAYS = 3;
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/;

/** Opens the item of a patient, or counts one more failure on the item already open. */
async function openItem(q: Q, orgId: string, patientId: string, address: string, kind: 'refused' | 'delays', reason: string) {
  const [old] = await q(`select id, kind from email_fix where patient_id = $1 and state = 'open'`, [patientId]);
  if (old) {
    await q(`update email_fix set failures = failures + 1, last_at = now(), reason = $2, kind = case when $3 = 'refused' then 'refused' else kind end, address = $4 where id = $1`, [old.id, reason.slice(0, 300), kind, address]);
    return old.id as string;
  }
  const [row] = await q(`insert into email_fix(org_id, patient_id, address, kind, reason) values ($1,$2,$3,$4,$5) returning id`, [orgId, patientId, address, kind, reason.slice(0, 300)]);
  await audit(q, { orgId }, 'create', 'email_fix', row.id, `${kind === 'refused' ? 'Email address refused by the mail server' : `${DELAYS} delay reports in ${DELAY_DAYS} days`}: ${address} (${reason.slice(0, 200)})`);
  return row.id as string;
}

/** Called by the inbox for every delivery failure report it stores. */
export async function afterBounce(q: Q, orgId: string, b: Bounce, inboundId: string) {
  await q(`update msg_inbound set bounce_kind = $2 where id = $1`, [inboundId, b.permanent ? 'permanent' : 'temporary']);
  for (const r of b.recipients) {
    const address = String(r.address ?? '').toLowerCase(); if (!address) continue;
    const reason = [r.status, r.diagnostic].filter(Boolean).join(' ') || b.reason;
    const patients = await q(`select id from patients where deleted_at is null and lower(email) = $1`, [address]);
    if (b.permanent) { for (const p of patients) await openItem(q, orgId, p.id, address, 'refused', reason); continue; }
    // A delay: the mail servers keep trying. Only a run of delays for the same address puts it on the list.
    const [n] = await q(`select count(*)::int as n from msg_inbound where kind = 'bounce' and bounce_kind = 'temporary' and lower(to_addr) = $1 and received_at > now() - make_interval(days => $2)`, [address, DELAY_DAYS]);
    if (n.n >= DELAYS) for (const p of patients) await openItem(q, orgId, p.id, address, 'delays', reason);
  }
}

/** A refusal at the moment of sending ("user unknown", "address refused"): the same as a delivery failure report that refuses the address. */
const REFUSED_NOW = /(address refused|\b5\.1\.[0-9]\b|\b55[0-3]\b[^\n]{0,80}(user|mailbox|recipient|address|unknown|not exist|no such))/i;
export async function scanRefusals(orgId?: string) {
  const orgs: string[] = orgId ? [orgId] : (await pool.query('select org_id from msg_hooks')).rows.map((r) => r.org_id);
  let found = 0;
  for (const o of orgs) {
    found += await tx({ orgId: o }, async (q) => {
      const rows = await q(`select x.id, x.patient_id, lower(x.to_addr) as to_addr, x.reason from msg_outbox x where x.channel = 'email' and x.state = 'failed' and x.patient_id is not null and x.updated_at > now() - interval '7 days'
        and not exists (select 1 from email_fix_events e where e.outbox_id = x.id) order by x.updated_at limit 200`);
      let k = 0;
      for (const r of rows) {
        await q(`insert into email_fix_events(org_id, outbox_id, seen_at) values ($1,$2, now()) on conflict (outbox_id) do update set seen_at = coalesce(email_fix_events.seen_at, now())`, [o, r.id]);
        if (!REFUSED_NOW.test(String(r.reason ?? ''))) continue;
        const [p] = await q(`update patients set email_bad = true, email_bad_reason = $3, updated_at = now() where id = $1 and lower(email) = $2 and deleted_at is null and not email_bad returning id`, [r.patient_id, r.to_addr, String(r.reason).slice(0, 300)]);
        if (p) await audit(q, { orgId: o }, 'update', 'patient', p.id, `Email address flagged as not deliverable: the mail server refused it when the message was sent (${String(r.reason).slice(0, 300)})`);
        const [still] = await q(`select 1 from patients where id = $1 and lower(email) = $2 and deleted_at is null`, [r.patient_id, r.to_addr]);
        if (still) { await openItem(q, o, r.patient_id, r.to_addr, 'refused', String(r.reason ?? '')); k++; }
      }
      return k;
    });
  }
  return found;
}

// ---------- the list and its actions

export async function listFixes(q: Q, state: 'open' | 'closed' | 'all' = 'open', branchSql = '', params: any[] = []) {
  const where = state === 'open' ? `f.state = 'open'` : state === 'closed' ? `f.state <> 'open'` : 'true';
  return q(`select f.id, f.patient_id, f.address, f.kind, f.reason, f.failures, f.first_at, f.last_at, f.state, f.assigned_to, f.closed_at, f.new_address,
      pe.full_name as name, pe.phone, p.email as email_now, p.email_bad, p.no_email, u.name as assigned_name, cu.name as closed_by_name,
      (select count(*)::int from msg_outbox o where o.patient_id = f.patient_id and o.channel = 'email' and o.state = 'failed' and lower(o.to_addr) = lower(f.address)) as failed_messages
    from email_fix f join patients p on p.id = f.patient_id join persons pe on pe.id = p.person_id left join users u on u.id = f.assigned_to left join users cu on cu.id = f.closed_by
    where ${where}${branchSql} order by f.state = 'open' desc, f.last_at desc limit 300`, params);
}
export async function itemOf(q: Q, id: string) {
  const [f] = await q(`select f.*, p.branch_id, p.email as email_now from email_fix f join patients p on p.id = f.patient_id where f.id = $1`, [id]);
  if (!f) throw new NotFoundException('This item is not on the list'); return f;
}

/**
 * Which failed messages to the old address may be sent again after a correction. A reminder for an appointment that is already over, cancelled
 * or finished is not sent again. A portal code is never sent again: codes expire, so a new code is made from the patient's portal account.
 */
export async function resendable(q: Q, f: any) {
  const rows = await q(`select o.id, o.purpose, o.subject, o.body, o.created_at, o.reason, o.ref_id, a.starts_at, a.status as appt_status,
      (select resent_at from email_fix_events e where e.outbox_id = o.id) as resent_at
    from msg_outbox o left join appointments a on a.id = o.ref_id and o.purpose = 'reminder'
    where o.patient_id = $1 and o.channel = 'email' and o.state = 'failed' and lower(o.to_addr) = lower($2) order by o.created_at desc limit 50`, [f.patient_id, f.address]);
  const now = Date.now(), days = (d: any) => (now - new Date(d).getTime()) / 86400000;
  return rows.map((r: any) => {
    let why: string | null = null;
    if (r.resent_at) why = 'Already sent again';
    else if (r.purpose === 'portal') why = 'A portal code is never sent again: codes expire. Make a new code from the patient\'s portal account';
    else if (r.purpose === 'test') why = 'A test message is not sent again';
    else if (r.purpose === 'reminder') why = !r.starts_at ? 'The appointment of this reminder is not found' : new Date(r.starts_at).getTime() <= now ? 'The appointment is already over' : ['canceled', 'no_show', 'completed'].includes(r.appt_status) ? 'The appointment was cancelled or finished' : null;
    else if (r.purpose === 'campaign' && days(r.created_at) > 7) why = 'A campaign message older than 7 days is not sent again';
    else if (r.purpose === 'plan_link' && days(r.created_at) > 14) why = 'The plan link in this message has expired (14 days)';
    return { id: r.id, purpose: r.purpose, subject: r.subject, body: String(r.body ?? '').slice(0, 300), created_at: r.created_at, reason: r.reason, can_resend: !why, why_not: why };
  });
}

export async function correctAddress(q: Q, a: Who, f: any, email: string, resend: string[]) {
  const to = String(email ?? '').trim().toLowerCase();
  if (!EMAIL.test(to)) throw new BadRequestException('Write a valid email address');
  if (to === String(f.address).toLowerCase()) throw new BadRequestException('This is the same address that came back. Write the corrected one, or confirm that this one is right');
  const allowed = new Map((await resendable(q, f)).map((r: any) => [r.id, r]));
  await q(`update patients set email = $2, updated_at = now() where id = $1`, [f.patient_id, to]);   // the triggers clear the flag and close the item
  await q(`update email_fix set closed_by = $2, new_address = $3 where id = $1`, [f.id, a.userId ?? null, to]);
  const sent: string[] = [], skipped: { id: string; why: string }[] = [];
  for (const id of [...new Set(resend ?? [])]) {
    const r: any = allowed.get(id); if (!r || !r.can_resend) { skipped.push({ id, why: r?.why_not ?? 'Not a failed message of this address' }); continue; }
    const [o] = await q(`select subject, body, purpose, ref_id from msg_outbox where id = $1`, [id]);
    try {
      const row = await enqueueMessage(q, { orgId: a.orgId, userId: a.userId ?? null }, { patient_id: f.patient_id, channel: 'email', to, subject: o.subject ?? undefined, text: o.body, purpose: o.purpose, ref: o.ref_id ?? undefined });
      await q(`insert into email_fix_events(org_id, outbox_id, resent_at, new_outbox_id, fix_id) values ($1,$2, now(), $3, $4) on conflict (outbox_id) do update set resent_at = now(), new_outbox_id = excluded.new_outbox_id, fix_id = excluded.fix_id`, [a.orgId, id, row.id, f.id]);
      sent.push(row.id);
    } catch (e: any) { skipped.push({ id, why: String(e?.response?.message ?? e?.message ?? e) }); }
  }
  await audit(q, a, 'update', 'email_fix', f.id, `Email address corrected from ${f.address} to ${to}; ${sent.length} failed message(s) put in the outbox again${skipped.length ? `, ${skipped.length} not sent again` : ''}`);
  return { state: 'corrected', email: to, resent: sent.length, skipped };
}
export async function confirmAddress(q: Q, a: Who, f: any) {
  if (String(f.email_now ?? '').toLowerCase() !== String(f.address).toLowerCase()) throw new BadRequestException('The address in the patient file has changed since: open the patient file');
  await q(`update patients set email_bad = false, email_bad_reason = null, updated_at = now() where id = $1`, [f.patient_id]);
  await q(`update email_fix set state = 'confirmed', closed_at = coalesce(closed_at, now()), closed_by = $2 where id = $1`, [f.id, a.userId ?? null]);
  await audit(q, a, 'update', 'email_fix', f.id, `Email address ${f.address} confirmed as right by the person who checked it with the patient; sending to it is allowed again. The last failure was: ${String(f.reason ?? '').slice(0, 200)}`);
  return { state: 'confirmed' };
}
export async function noEmail(q: Q, a: Who, f: any) {
  await q(`update patients set no_email = true, updated_at = now() where id = $1`, [f.patient_id]);
  await q(`update email_fix set state = 'no_email', closed_at = coalesce(closed_at, now()), closed_by = $2 where id = $1`, [f.id, a.userId ?? null]);
  await audit(q, a, 'update', 'email_fix', f.id, `Patient switched to "no email" after the address ${f.address} failed`);
  return { state: 'no_email' };
}
export async function assignFix(q: Q, a: Who, f: any, userId: string | null) {
  if (userId) { const [m] = await q('select 1 from memberships where user_id = $1 and org_id = $2 and deleted_at is null', [userId, a.orgId]); if (!m) throw new BadRequestException('This person is not a user of this clinic'); }
  await q(`update email_fix set assigned_to = $2 where id = $1`, [f.id, userId]);
  await audit(q, a, 'update', 'email_fix', f.id, userId ? 'given to a person to fix' : 'given to nobody');
  return { assigned_to: userId };
}
