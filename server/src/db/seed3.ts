/**
 * Sample data for modules 14 to 27 in a clinic: generic implant sizes and report templates. Everything here is invented, except the implant sizes,
 * which are generic sizes and not a brand's catalogue. A faculty's teaching sample lives in the faculty organisation (seed4_fac.ts), a lab's
 * production sample in the lab organisation (seed4_lab.ts), a radiology centre's work in the centre (seed4_rad.ts).
 */
export async function seedHub(c: any, orgId: string, _doctorIds: string[]) {
  const run = (sql: string, params: any[] = []) => c.query(sql, params).then((r: any) => r.rows);
  const [{ id: it }] = await run(`select u.id from users u join memberships m on m.user_id = u.id where m.org_id = $1 and u.email like 'it@%' limit 1`, [orgId]);
  for (const d of [3.3, 3.75, 4.1, 4.8, 5.5]) for (const l of [8, 10, 11.5, 13]) await run('insert into implants(org_id, brand, line, diameter, length, platform, created_by) values ($1,$2,$3,$4,$5,$6,$7)', [orgId, 'Generic', 'Tapered', d, l, d < 4 ? 'Narrow' : d < 5 ? 'Regular' : 'Wide', it]);
  for (const [name, lang, body] of [['Panoramic report', 'en', 'Technique: panoramic radiograph.\nTeeth present:\nRestorations:\nCaries:\nPeriapical areas:\nBone level:\nJoints and sinuses:\nOther findings:'], ['تقرير بانوراما', 'ar', 'نوع الأشعة: بانوراما.\nالأسنان الموجودة:\nالحشوات والتركيبات:\nالتسوس:\nحول الجذور:\nمستوى العظم:\nالمفصل والجيوب:\nملاحظات أخرى:'], ['CBCT implant site report', 'en', 'Region:\nBone height (mm):\nBone width (mm):\nDistance to nerve canal or sinus (mm):\nBone quality (approximate):\nOther findings:']] as const)
    await run('insert into report_templates(org_id, name, lang, body, created_by) values ($1,$2,$3,$4,$5)', [orgId, name, lang, body, it]);
}

/**
 * The sample production of a dental lab: products and 36 cases at every stage. It is seeded only into an organisation of type dental_lab
 * (seed4_lab.ts): a clinic has no lab production of its own, it sends its lab orders to a linked lab (docs/ORG-TYPES.md).
 */
export async function seedLabSample(c: any, orgId: string, technicianIds: string[]) {
  const run = (sql: string, params: any[] = []) => c.query(sql, params).then((r: any) => r.rows);
  const [{ id: it }] = await run(`select u.id from users u join memberships m on m.user_id = u.id where m.org_id = $1 and u.email like 'it@%' limit 1`, [orgId]);
  const doctorIds = technicianIds;
  const products: string[] = [];
  for (const [n, ar, price, days] of [['Zirconia crown', 'تاج زيركون', 1800, 5], ['E.max veneer', 'فينير إي ماكس', 2200, 6], ['PFM crown', 'تاج بورسلين على معدن', 900, 5], ['Complete denture', 'طقم كامل', 3500, 10], ['Night guard', 'واقي ليلي', 600, 3]] as const)
    products.push((await run('insert into lab_products(org_id, name, name_ar, price, days, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [orgId, n, ar, price, days, it]))[0].id);
  const STAGES = ['received', 'design', 'design_approved', 'milling', 'sintering', 'finishing', 'quality_check', 'ready', 'shipped', 'delivered'], clinics = ['Nile Dental Clinic', 'Maadi Smile Centre', 'Dr Tarek Clinic', 'Heliopolis Dental'];
  for (let i = 0; i < 36; i++) { const s = i % STAGES.length, late = i % 9 === 0, done = STAGES[s] === 'delivered';
    await run(`insert into lab_cases(org_id, number, client, patient_ref, product_id, teeth, shade, stage, technician_id, machine, due_on, price, paid, is_remake, remake_reason, qc, stage_log, delivered_at, created_by, created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, current_date + $11::int, $12, $13, $14, $15, $16, $17, $18, $19, now() - make_interval(days => $20))`,
      [orgId, i + 1, clinics[i % 4], `Case ${100 + i}`, products[i % 5], [11 + (i % 7)], ['A1', 'A2', 'A3', 'B1'][i % 4], STAGES[s], doctorIds[i % doctorIds.length], s >= 3 ? 'Mill 1' : null, late ? -2 : 3 + (i % 4), [1800, 2200, 900, 3500, 600][i % 5], done ? [1800, 2200, 900, 3500, 600][i % 5] : 0, i % 12 === 5, i % 12 === 5 ? 'Shade did not match' : null,
        JSON.stringify(s >= 7 ? { fit: true, shade: true, finish: true } : {}), JSON.stringify(STAGES.slice(0, s + 1).map((x, k) => ({ stage: x, at: new Date(Date.now() - (s - k + 1) * 86400000).toISOString(), by: 'Sample' }))), done ? new Date(Date.now() - 86400000) : null, it, 2 + s]); }
}
