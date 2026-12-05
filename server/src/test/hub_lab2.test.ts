/**
 * Tests for the money side of the link between a clinic and a lab organisation: price list per clinic, invoices from the lab, the one billing rule
 * (an issued invoice replaces the per order bills, so nothing is billed twice), payments showing on the lab side, credit notes, the lock after issue,
 * and cancelling from the clinic before and after milling. Smile Point is the clinic, Delta Dental Lab (an organisation of type dental_lab) is the lab. The test owns its lab card, products and money box.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';

const CLINIC = 'it@smilepoint.test', LAB = 'it@deltalab.test', VIEWER = 'viewer@smilepoint.test';
const stamp = Date.now(), QC = { fit: true, shade: true, finish: true };
let app: any, base = '', clinicOrg = '', labOrg = '', patient: any, labAssoc: any, otherAssoc: any, linkId = '', box: any, p1: any, p2: any;
let orderA: any, orderB: any, caseA: any, caseB: any, invoice: any, bill = '';
const jar: Record<string, string> = {};
async function api(who: string, method: string, path: string, body?: any) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: jar[who] }, body: body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const asClinic = (fn: (q: any) => Promise<any[]>): Promise<any[]> => tx({ orgId: clinicOrg } as any, fn), asLab = (fn: (q: any) => Promise<any[]>): Promise<any[]> => tx({ orgId: labOrg } as any, fn);
const orderRow = async (id: string) => (await asClinic((q) => q('select * from lab_orders where id = $1', [id])))[0];
const caseOf = async (orderId: string) => (await asLab((q) => q('select c.*, p.name as product from lab_cases c left join lab_products p on p.id = c.product_id where c.source_order_id = $1 order by c.number desc limit 1', [orderId])))[0];
/** A new clinic order for the test's lab, sent to the lab on the hub. */
async function sendOrder(body: any) {
  const o = await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, ...body }); assert.equal(o.status, 201, o.txt);
  const s = await api(CLINIC, 'POST', `/api/lab-orders/${o.data.id}/send-to-hub`); assert.equal(s.status, 201, s.txt);
  return orderRow(o.data.id);
}
/** The clinic's own money numbers for this lab, read from the clinic's expense list (the same list the Finances screen shows). */
async function clinicTotals() {
  const r = await api(CLINIC, 'GET', `/api/r/expenses?f_associate=${labAssoc.id}&pageSize=100&analytics=1`); assert.equal(r.status, 200);
  return { bills: r.data.total as number, amount: Number(r.data.totals.amount), paid: Number(r.data.totals.paid), remaining: Number(r.data.totals.remaining), rows: r.data.rows as any[] };
}
const labInvoice = async (id = invoice.id) => (await api(LAB, 'GET', `/api/labprod/invoices/${id}`)).data;
const statement = async () => { const s = (await api(LAB, 'GET', '/api/labprod/stats')).data.clinics.find((c: any) => c.clinic_org_id === clinicOrg); return { invoiced: Number(s.invoiced), credited: Number(s.credited), paid: Number(s.paid), balance: Number(s.balance), not_invoiced: Number(s.not_invoiced) }; };

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  clinicOrg = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id; labOrg = (await pool.query("select id from organisations where name = 'Delta Dental Lab'")).rows[0].id;
  patient = (await asClinic((q) => q('select p.id, p.file_no, pe.full_name, pe.phone from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null order by p.file_no limit 1')))[0];
  labAssoc = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `Billing lab ${stamp}` })).data; otherAssoc = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `No hub lab ${stamp}` })).data;
  // another test file may replace the lab's link code while this one starts, so linking reads the code again when it is refused
  let linked = 0; for (let i = 0; i < 6 && linked !== 201; i++) { const code = (await api(LAB, 'GET', '/api/labprod/link')).data.code; linked = (await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status; }
  assert.equal(linked, 201, 'the test lab card is linked to the lab organisation');
  linkId = ((await tx({ orgId: clinicOrg } as any, (q) => q('select id from lab_links where associate_id = $1 and unlinked_at is null', [labAssoc.id]))) as any[])[0].id;   // link rows are behind the wall: read as a party
  box = (await api(CLINIC, 'POST', '/api/r/treasuries', { name: `Lab bills box ${stamp}`, kind: 'cash', opening: 5000 })).data;
  p1 = (await api(LAB, 'POST', '/api/r/lab-products', { name: `Zirconia crown ${stamp}`, price: 1000, days: 3 })).data; p2 = (await api(LAB, 'POST', '/api/r/lab-products', { name: `Night guard ${stamp}`, price: 800, days: 2 })).data;
});
after(async () => {
  await api(CLINIC, 'DELETE', `/api/associates/${labAssoc.id}/hub-link`); await api(CLINIC, 'DELETE', `/api/r/associates/${otherAssoc.id}`); await api(CLINIC, 'DELETE', `/api/r/treasuries/${box.id}`);
  await api(LAB, 'DELETE', `/api/r/lab-products/${p1.id}`); await api(LAB, 'DELETE', `/api/r/lab-products/${p2.id}`);
  await app.close(); await pool.end();
});

test('price list: the lab sets a price per linked clinic, the clinic reads only its own prices, nobody else sets them', async () => {
  let list = (await api(LAB, 'GET', `/api/labprod/prices?link=${linkId}`)).data; assert.match(list.clinic, /Smile/);
  assert.equal(list.products.find((p: any) => p.id === p1.id).clinic_price, null, 'no special price yet');
  assert.equal(Number((await api(CLINIC, 'GET', '/api/lab-price-lists')).data[labAssoc.id].find((p: any) => p.id === p1.id).price), 1000, 'the default is the product price');
  assert.equal((await api(LAB, 'POST', '/api/labprod/prices', { link_id: linkId, product_id: p1.id, price: -5 })).status, 400);
  assert.equal((await api(LAB, 'POST', '/api/labprod/prices', { link_id: linkId, product_id: p1.id, price: 900 })).status, 201);
  list = (await api(LAB, 'GET', `/api/labprod/prices?link=${linkId}`)).data; assert.equal(Number(list.products.find((p: any) => p.id === p1.id).clinic_price), 900); assert.equal(list.products.find((p: any) => p.id === p2.id).clinic_price, null);
  // a price the lab gave to ANOTHER client must never reach this clinic
  await asLab((q) => q('insert into lab_clinic_prices(org_id, clinic_org_id, product_id, price) values ($1,$1,$2,111.11) on conflict (org_id, clinic_org_id, product_id) do update set price = 111.11', [labOrg, p1.id]));
  const mine = await api(CLINIC, 'GET', '/api/lab-price-lists'); assert.equal(mine.status, 200);
  const rows = mine.data[labAssoc.id]; assert.equal(Number(rows.find((p: any) => p.id === p1.id).price), 900, 'this clinic gets its own price'); assert.equal(Number(rows.find((p: any) => p.id === p2.id).price), 800, 'and the product price where it has none');
  assert.ok(!mine.txt.includes('111.11'), 'the price of another client does not cross'); assert.equal(mine.data[otherAssoc.id], undefined, 'a lab that is not linked has no price list');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['days', 'id', 'name', 'name_ar', 'price'], 'the clinic gets products and its prices, nothing else');
  // only the lab of the link sets prices
  assert.equal((await api(VIEWER, 'POST', '/api/labprod/prices', { link_id: linkId, product_id: p1.id, price: 1 })).status, 403);
  assert.equal((await api(CLINIC, 'POST', '/api/labprod/prices', { link_id: linkId, product_id: p1.id, price: 1 })).status, 403, 'the clinic cannot set the lab prices, even with the link id');
  assert.equal((await api(CLINIC, 'GET', `/api/labprod/prices?link=${linkId}`)).status, 403);
  assert.equal((await asClinic((q) => q('select count(*)::int as n from lab_clinic_prices')))[0].n, 0, 'the wall: the clinic cannot read the lab price table directly');
  assert.ok((await asLab((q) => q(`select summary from audit_log where entity = 'lab_clinic_price' and entity_id = $1`, [p1.id]))).some((r: any) => /Smile.*900/.test(r.summary)));
});

test('order: a product chosen from the lab price list fills the item and the expected cost, and travels to the lab as product and price', async () => {
  const o = await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, lab_product_id: p1.id, teeth: [11] }); assert.equal(o.status, 201, o.txt);
  let row = await orderRow(o.data.id); assert.equal(row.item, `Zirconia crown ${stamp}`, 'the item came from the price list'); assert.equal(Number(row.cost), 900, 'the price the lab gave this clinic'); assert.equal(row.lab_product, `Zirconia crown ${stamp}`);
  assert.equal((await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, lab_product_id: randomUUID() })).status, 400, 'a product that is not on the list');
  assert.equal((await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: otherAssoc.id, lab_product_id: p1.id })).status, 400, 'a lab that is not linked has no price list');
  // changing the product changes the expected cost too
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${o.data.id}`, { lab_product_id: p2.id })).status, 200); row = await orderRow(o.data.id); assert.equal(Number(row.cost), 800); assert.equal(row.lab_product, `Night guard ${stamp}`);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.data.id}/send-to-hub`)).status, 201);
  const c = await caseOf(o.data.id); assert.equal(c.product_id, p2.id); assert.equal(Number(c.price), 800); assert.equal(c.patient_ref, `File ${patient.file_no} · order ${row.number}`);
  assert.ok(!JSON.stringify(c).includes(patient.full_name), 'the lab still never gets the patient name');
});

test('invoice: delivered cases become one invoice; issuing it replaces the per order bills, so the clinic totals do not move and nothing is billed twice', async () => {
  orderA = await sendOrder({ lab_product_id: p1.id, teeth: [11, 21] }); orderB = await sendOrder({ lab_product_id: p2.id, teeth: [36] });
  caseA = await caseOf(orderA.id); caseB = await caseOf(orderB.id);
  for (const c of [caseA, caseB]) assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${c.id}`, { stage: 'delivered', qc: QC })).status, 200);
  orderA = await orderRow(orderA.id); orderB = await orderRow(orderB.id); assert.ok(orderA.expense_id && orderB.expense_id, 'delivery made one bill per order, as before');
  // the clinic already paid part of one per order bill, to prove payments are carried over
  assert.equal((await api(CLINIC, 'POST', `/api/expenses/${orderA.expense_id}/pay`, { amount: 300, treasury_id: box.id })).status, 201);
  const before = await clinicTotals(); assert.deepEqual([before.bills, before.amount, before.paid, before.remaining], [2, 1700, 300, 1400]);
  const st0 = await statement(); assert.ok(st0.not_invoiced >= 1700, 'delivered work waits to be invoiced');

  const open = (await api(LAB, 'GET', `/api/labprod/invoiceable?link=${linkId}`)).data; assert.ok(open.some((c: any) => c.id === caseA.id) && open.some((c: any) => c.id === caseB.id));
  assert.ok(!JSON.stringify(open).includes(patient.full_name));
  assert.equal((await api(VIEWER, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [caseA.id] })).status, 403);
  assert.equal((await api(CLINIC, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [caseA.id] })).status, 403, 'the clinic cannot invoice itself');
  assert.equal((await api(LAB, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [] })).status, 400);
  const made = await api(LAB, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [caseA.id, caseB.id], note: 'December work' }); assert.equal(made.status, 201, made.txt); invoice = made.data; assert.equal(Number(invoice.total), 1700);
  assert.equal((await api(LAB, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [caseA.id] })).status, 400, 'a case on an invoice cannot go on a second one');
  await assert.rejects(asLab((q) => q('insert into lab_invoice_lines(org_id, invoice_id, case_id, price) values ($1,$2,$3,1)', [labOrg, invoice.id, caseA.id])), /duplicate|unique/i, 'the database itself refuses a second line for the same case');
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${caseA.id}`, { price: 950 })).status, 400, 'the price of an invoiced case is locked');
  // a draft changes nothing in the clinic and is not shown there
  assert.deepEqual(await clinicTotals().then((t) => [t.bills, t.amount, t.paid]), [2, 1700, 300]);
  assert.ok(!(await api(CLINIC, 'GET', '/api/lab-invoices')).data.some((i: any) => i.id === invoice.id), 'the clinic does not see a draft');

  let inv = await labInvoice(); assert.equal(inv.status, 'draft'); assert.match(inv.lab, /Delta/); assert.equal(inv.lines.length, 2);
  const la = inv.lines.find((l: any) => l.case_id === caseA.id); assert.equal(la.case_number, caseA.number); assert.equal(la.order_number, orderA.number); assert.equal(la.product, `Zirconia crown ${stamp}`); assert.deepEqual(la.teeth, [11, 21]); assert.equal(Number(la.price), 900);
  assert.equal((await api(VIEWER, 'POST', `/api/labprod/invoices/${invoice.id}/issue`)).status, 403);
  const issued = await api(LAB, 'POST', `/api/labprod/invoices/${invoice.id}/issue`); assert.equal(issued.status, 201, issued.txt); assert.equal(issued.data.replaced, 2);

  // THE RULE: one bill now stands for both orders, with the same totals as before and the earlier payment carried over
  const afterIssue = await clinicTotals(); assert.deepEqual([afterIssue.amount, afterIssue.paid, afterIssue.remaining], [before.amount, before.paid, before.remaining], 'the clinic totals did not move');
  assert.equal(afterIssue.bills, 1, 'two per order bills became one invoice bill'); bill = afterIssue.rows[0].id;
  assert.equal(afterIssue.rows[0].source, 'lab_invoice'); assert.equal(afterIssue.rows[0].lab_invoice_number, invoice.number); assert.match(afterIssue.rows[0].title, /Lab invoice \d+ from Delta/); assert.equal(afterIssue.rows[0].associate_id, labAssoc.id);
  const [a2, b2] = [await orderRow(orderA.id), await orderRow(orderB.id)]; assert.equal(a2.expense_id, bill); assert.equal(b2.expense_id, bill);
  const olds = await asClinic((q) => q('select deleted_at, merged_into from expenses where id = any($1::uuid[])', [[orderA.expense_id, orderB.expense_id]])); assert.ok(olds.every((e: any) => e.deleted_at && e.merged_into === bill), 'the per order bills are closed and point to the invoice bill');
  assert.equal((await asClinic((q) => q('select count(*)::int as n from expense_payments where expense_id = $1 and deleted_at is null', [bill])))[0].n, 1, 'the earlier payment sits on the invoice bill');
  // nothing can bring a second bill back for these orders
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${orderA.id}`, { status: 'delivered' })).status, 200);
  assert.equal((await api(CLINIC, 'POST', `/api/r/expenses/${orderA.expense_id}/restore`)).status, 400, 'a replaced bill cannot be restored');
  assert.deepEqual(await clinicTotals().then((t) => [t.bills, t.amount, t.paid]), [1, 1700, 300], 'still billed once after the clinic marks the order delivered');

  // the invoice as the clinic sees it: money and order facts only
  const seen = await api(CLINIC, 'GET', `/api/lab-invoices?associate=${labAssoc.id}`); const mine = seen.data.find((i: any) => i.id === invoice.id);
  assert.ok(mine); assert.equal(mine.expense_id, bill); assert.equal(Number(mine.total), 1700); assert.equal(Number(mine.paid), 300); assert.equal(mine.pay_status, 'part_paid'); assert.equal(mine.lines.length, 2); assert.match(mine.lab, /Delta/);
  for (const txt of [seen.txt, JSON.stringify(await labInvoice())]) assert.ok(!txt.includes(patient.full_name) && !(patient.phone && txt.includes(patient.phone)), 'no patient name or phone on an invoice, on either side');
  inv = await labInvoice(); assert.equal(inv.status, 'issued'); assert.equal(Number(inv.paid), 300); assert.equal(inv.pay_status, 'part_paid'); assert.equal(Number(inv.balance), 1400);
  // both organisations have an audit line of the crossing
  assert.ok((await asLab((q) => q(`select summary from audit_log where entity = 'lab_invoice' and entity_id = $1`, [invoice.id]))).some((r: any) => /issued to Smile/.test(r.summary)));
  assert.ok((await asClinic((q) => q(`select summary from audit_log where entity = 'expense' and entity_id = $1`, [bill]))).some((r: any) => /replaces 2 per order bills worth 1700/.test(r.summary)));
});

test('locked after issue: the invoice, its cases and the clinic bill cannot be changed or deleted', async () => {
  assert.equal((await api(LAB, 'POST', `/api/labprod/invoices/${invoice.id}/issue`)).status, 400, 'issued once');
  assert.equal((await api(LAB, 'DELETE', `/api/labprod/invoices/${invoice.id}`)).status, 400, 'an issued invoice is not deleted');
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${caseB.id}`, { price: 1 })).status, 400); assert.equal((await api(LAB, 'DELETE', `/api/r/lab-cases/${caseB.id}`)).status, 400);
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/expenses/${bill}`, { amount: 100 })).status, 400, 'the clinic cannot rewrite the lab bill'); assert.equal((await api(CLINIC, 'DELETE', `/api/r/expenses/${bill}`)).status, 400);
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/expenses/${bill}`, { note: 'Checked by accounts' })).status, 200, 'a note on the bill is still fine');
  const inv = await labInvoice(); assert.equal(Number(inv.total), 1700); assert.equal(inv.lines.length, 2);
  // a draft, on the other hand, can be deleted and frees its case
  const o = await sendOrder({ lab_product_id: p2.id }); const c = await caseOf(o.id); await api(LAB, 'PATCH', `/api/r/lab-cases/${c.id}`, { stage: 'delivered', qc: QC });
  const d = await api(LAB, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [c.id] }); assert.equal(d.status, 201);
  assert.equal((await api(LAB, 'DELETE', `/api/labprod/invoices/${d.data.id}`)).status, 200); assert.equal((await api(LAB, 'GET', `/api/labprod/invoices/${d.data.id}`)).status, 404);
  assert.ok((await api(LAB, 'GET', `/api/labprod/invoiceable?link=${linkId}`)).data.some((x: any) => x.id === c.id), 'the case can be invoiced again');
});

test('payment: what the clinic pays on the bill shows on the lab invoice and in the lab statement of that clinic', async () => {
  const st0 = await statement();
  assert.equal((await api(CLINIC, 'POST', `/api/expenses/${bill}/pay`, { amount: 5000, treasury_id: box.id })).status, 400, 'not more than what is left');
  const pay = await api(CLINIC, 'POST', `/api/expenses/${bill}/pay`, { amount: 400, treasury_id: box.id }); assert.equal(pay.status, 201, pay.txt);
  let inv = await labInvoice(); assert.equal(Number(inv.paid), 700); assert.equal(inv.pay_status, 'part_paid'); assert.equal(Number(inv.balance), 1000);
  let st = await statement(); assert.equal(st.paid - st0.paid, 400); assert.equal(st0.balance - st.balance, 400, 'the clinic owes the lab 400 less');
  const ca = await caseOf(orderA.id), cb = await caseOf(orderB.id); assert.equal(Number(ca.paid) + Number(cb.paid), 700, 'the payment is spread over the cases of the invoice');
  // a payment removed in the clinic comes off the lab invoice too
  assert.equal((await api(CLINIC, 'DELETE', `/api/expense-payments/${pay.data.id}`)).status, 200); inv = await labInvoice(); assert.equal(Number(inv.paid), 300);
  assert.equal((await api(CLINIC, 'POST', `/api/expenses/${bill}/pay`, { amount: 400, treasury_id: box.id })).status, 201); inv = await labInvoice(); assert.equal(Number(inv.paid), 700);
  st = await statement(); assert.equal(st0.balance - st.balance, 400);
  assert.ok((await asLab((q) => q(`select summary from audit_log where entity = 'lab_invoice' and entity_id = $1`, [invoice.id]))).some((r: any) => /Smile.* recorded a payment: invoice \d+ is now paid 700 of 1700/.test(r.summary)));
  assert.ok((await asClinic((q) => q(`select summary from audit_log where entity = 'expense' and entity_id = $1`, [bill]))).some((r: any) => /The lab was told/.test(r.summary)), 'audit line on both sides');
});

test('credit note: a correction after issue is a negative invoice linked to the original, and the clinic bill goes down by it', async () => {
  const st0 = await statement();
  assert.equal((await api(LAB, 'POST', `/api/labprod/invoices/${invoice.id}/credit`, { amount: 200 })).status, 400, 'a reason is needed');
  assert.equal((await api(LAB, 'POST', `/api/labprod/invoices/${invoice.id}/credit`, { amount: 1701, reason: 'Too much' })).status, 400, 'not above the invoice');
  assert.equal((await api(VIEWER, 'POST', `/api/labprod/invoices/${invoice.id}/credit`, { amount: 200, reason: 'x' })).status, 403);
  const cn = await api(LAB, 'POST', `/api/labprod/invoices/${invoice.id}/credit`, { amount: 200, reason: 'Shade remake discount' }); assert.equal(cn.status, 201, cn.txt); assert.equal(Number(cn.data.total), -200); assert.ok(cn.data.number > invoice.number);
  let inv = await labInvoice(); assert.equal(Number(inv.total), 1700, 'the original is untouched'); assert.equal(Number(inv.net), 1500); assert.equal(Number(inv.balance), 800); assert.equal(inv.credits.length, 1); assert.equal(inv.credits[0].credit_of, invoice.id);
  const b = (await clinicTotals()).rows.find((r: any) => r.id === bill); assert.deepEqual([Number(b.amount), Number(b.paid), Number(b.remaining), b.status], [1500, 700, 800, 'part_paid'], 'the clinic bill went down by the credit');
  const seen = (await api(CLINIC, 'GET', `/api/lab-invoices?associate=${labAssoc.id}`)).data; const note = seen.find((i: any) => i.id === cn.data.id); assert.ok(note); assert.equal(note.kind, 'credit'); assert.equal(note.credit_of_number, invoice.number); assert.equal(note.pay_status, 'credit_note');
  assert.equal(Number(seen.find((i: any) => i.id === invoice.id).remaining), 800);
  const st = await statement(); assert.equal(st.credited - st0.credited, 200); assert.equal(st0.balance - st.balance, 200);
  assert.equal((await api(LAB, 'POST', `/api/labprod/invoices/${cn.data.id}/credit`, { amount: 1, reason: 'x' })).status, 400, 'no credit note on a credit note');
  assert.equal((await api(LAB, 'POST', `/api/labprod/invoices/${invoice.id}/credit`, { amount: 1501, reason: 'x' })).status, 400, 'only what is left can be credited');
  assert.ok((await asClinic((q) => q(`select summary from audit_log where entity = 'expense' and entity_id = $1`, [bill]))).some((r: any) => /Credit note \d+ from Delta.*went down by 200/.test(r.summary)));
  assert.ok((await asLab((q) => q(`select summary from audit_log where entity = 'lab_invoice' and entity_id = $1`, [cn.data.id]))).some((r: any) => /Credit note/.test(r.summary)));
  // the clinic pays the rest: the lab sees the invoice as paid
  assert.equal((await api(CLINIC, 'POST', `/api/expenses/${bill}/pay`, { amount: 800, treasury_id: box.id })).status, 201);
  inv = await labInvoice(); assert.equal(inv.pay_status, 'paid'); assert.equal(Number(inv.balance), 0);
  assert.equal((await api(LAB, 'GET', '/api/labprod/invoices')).data.find((i: any) => i.id === invoice.id).pay_status, 'paid');
});

test('cancel: the clinic cancels a case before milling and it leaves the lab board; from milling on it is told to call the lab', async () => {
  // before milling
  const early = await sendOrder({ lab_product_id: p1.id, teeth: [14] }); let c = await caseOf(early.id);
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${c.id}`, { stage: 'design' })).status, 200);
  assert.equal((await api(VIEWER, 'POST', `/api/lab-orders/${early.id}/cancel-at-lab`, { reason: 'x' })).status, 403);
  assert.equal((await api(LAB, 'POST', `/api/lab-orders/${early.id}/cancel-at-lab`, { reason: 'x' })).status, 403, 'another organisation cannot cancel the clinic order');
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${early.id}/cancel-at-lab`, {})).status, 400, 'a reason is needed');
  const done = await api(CLINIC, 'POST', `/api/lab-orders/${early.id}/cancel-at-lab`, { reason: 'Patient changed the plan' }); assert.equal(done.status, 201, done.txt);
  let o = await orderRow(early.id); assert.equal(o.status, 'canceled'); assert.equal(o.hub_stage, 'cancelled'); assert.equal(o.expense_id, null, 'a cancelled order has no bill');
  c = await caseOf(early.id); assert.ok(c.cancelled_at); assert.equal(c.cancel_reason, 'Patient changed the plan'); assert.equal(c.stage_log.at(-1).stage, 'cancelled');
  const board = (await api(LAB, 'GET', `/api/r/lab-cases?f_cancelled=false&q=${encodeURIComponent('order ' + early.number)}&pageSize=100`)).data.rows; assert.ok(!board.some((r: any) => r.id === c.id), 'the case left the board');
  const all = (await api(LAB, 'GET', `/api/r/lab-cases?f_cancelled=true&q=${encodeURIComponent('order ' + early.number)}&pageSize=100`)).data.rows.find((r: any) => r.id === c.id); assert.ok(all && all.cancelled && all.cancel_reason === 'Patient changed the plan', 'the lab still finds it, marked cancelled with the reason');
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${c.id}`, { stage: 'milling' })).status, 400, 'a cancelled case does not move on');
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${early.id}/cancel-at-lab`, { reason: 'again' })).status, 400, 'already canceled');
  assert.ok(!(await api(LAB, 'GET', `/api/labprod/invoiceable?link=${linkId}`)).data.some((x: any) => x.id === c.id));
  assert.ok((await asLab((q) => q(`select summary from audit_log where entity = 'lab_case' and entity_id = $1`, [c.id]))).some((r: any) => /Cancelled by Smile.*Patient changed the plan/.test(r.summary)));
  assert.ok((await asClinic((q) => q(`select summary from audit_log where entity = 'lab_order' and entity_id = $1`, [early.id]))).some((r: any) => /Cancelled at the lab on the hub/.test(r.summary)), 'audit line on both sides');

  // the usual status field takes the same road
  const viaStatus = await sendOrder({ item: `Status cancel ${stamp}` });
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${viaStatus.id}`, { status: 'canceled' })).status, 200); assert.ok((await caseOf(viaStatus.id)).cancelled_at);

  // from milling on
  const late = await sendOrder({ lab_product_id: p1.id, teeth: [15] }); const lc = await caseOf(late.id);
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${lc.id}`, { stage: 'milling' })).status, 200);
  const no = await api(CLINIC, 'POST', `/api/lab-orders/${late.id}/cancel-at-lab`, { reason: 'Too late?' }); assert.equal(no.status, 400); assert.match(no.data.message, /already started milling.*Call the lab/);
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${late.id}`, { status: 'canceled' })).status, 400, 'the status field is refused the same way');
  o = await orderRow(late.id); assert.equal(o.status, 'in_lab'); assert.equal(o.hub_stage, 'milling'); assert.equal((await caseOf(late.id)).cancelled_at, null, 'nothing changed on either side');
});

test('wall: a third organisation, and the clinic itself, read nothing from the lab tables; the lab reads no clinic bill', async () => {
  const third = { orgId: randomUUID() } as any;
  for (const t of ['lab_clinic_prices', 'lab_invoices', 'lab_invoice_lines']) {
    assert.equal((await tx(third, (q) => q(`select count(*)::int as n from ${t}`)) as any[])[0].n, 0, `a third organisation sees no ${t}`);
    assert.equal((await asClinic((q) => q(`select count(*)::int as n from ${t}`)))[0].n, 0, `the clinic reads ${t} only through the server, never directly`);
  }
  assert.equal((await tx(third, (q) => q('select count(*)::int as n from expenses where id = $1', [bill])) as any[])[0].n, 0);
  assert.equal((await asLab((q) => q('select count(*)::int as n from expenses where id = $1', [bill])))[0].n, 0, 'the lab cannot read the clinic bill');
  assert.equal((await api(CLINIC, 'GET', `/api/labprod/invoices/${invoice.id}`)).status, 403, 'the lab side address shows the clinic nothing');
  { const r = await api(CLINIC, 'GET', '/api/labprod/invoices'); assert.equal(r.status, 403); assert.equal(r.data.code, 'wrong_organisation_type'); }
  { const r = await api(LAB, 'GET', '/api/lab-invoices'); assert.equal(r.status, 403, 'the lab is not a client of itself: the clinic side address is closed to it'); assert.equal(r.data.code, 'wrong_organisation_type'); }
  assert.equal((await api(CLINIC, 'POST', `/api/labprod/invoices/${invoice.id}/credit`, { amount: 1, reason: 'x' })).status, 403);
  assert.equal((await api(LAB, 'POST', `/api/expenses/${bill}/pay`, { amount: 1 })).status, 404, 'the lab cannot record a payment on the clinic bill');
});
