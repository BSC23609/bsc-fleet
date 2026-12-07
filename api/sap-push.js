// Receives SAP Business One data from the scheduled task on the SAP server (sap-sync/refresh_fleet.ps1, every 15 min).
// Header  Authorization: Bearer <SAP_PUSH_SECRET>
//   GET                                   -> {vehicles:[{reg_no, sap_exp_acct, sap_cost_centre}]}  (what the task should look for)
//   POST {run, section:'trips',  window:{from,to}, rows:[...]}     deliveries & pickups by our vehicles, with the amount earned
//   POST {run, section:'vehexp', window:{from,to}, rows:[...]}     postings to each vehicle's SAP expense account
//   POST {run, section:'done',   window:{from,to}, counts:{...}}   end of a good run: SAP records no longer in SAP are removed
//   POST {run, section:'error',  message}
// Rows edited by hand in the app are marked locked and never overwritten. SAP is only read, never written.
import crypto from 'node:crypto';
import { route, send, readBody, getSql, regKey, fail } from './_lib.js';

function authorised(req) {
  const want = process.env.SAP_PUSH_SECRET || '';
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (want.length < 16 || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
const d = v => (v ? String(v).slice(0, 10) : null);
const num = v => Number(v) || 0;
const letters = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
const addMonths = (date, n) => { const x = new Date(date + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
const MONTHS = { JAN: '01', FEB: '02', MAR: '03', APR: '04', APL: '04', APRL: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
// "... FOR THE MONTH OF OCT-2026", "16-31 MAR-2026", "OCT-26", "01-29/10/2026" -> YYYY-MM
export function periodFromText(t) {
  const s = String(t || '').toUpperCase();
  let m = s.match(/\b(JAN|FEB|MAR|APRL|APR|APL|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[\s\-\/\.]*'?(20\d{2}|\d{2})\b/);
  if (m) return `${m[2].length === 2 ? '20' + m[2] : m[2]}-${MONTHS[m[1]]}`;
  m = s.match(/\b\d{1,2}\s*[-–]\s*\d{1,2}\s*\/\s*(\d{1,2})\s*\/\s*(20\d{2})\b/);
  if (m) return `${m[2]}-${String(m[1]).padStart(2, '0')}`;
  return null;
}
// What a posting to the vehicle's expense account is, from its narration. [table, kind]
export function classify(text) {
  const t = String(text || '').toLowerCase();
  if (/\btyre|\btyres|\btube|\bflap|retread/.test(t)) return ['maintenance', 'Tyre change'];
  if (/green\s*tax/.test(t)) return ['documents', 'Green tax'];
  if (/\bfc\b|fitness/.test(t)) return ['documents', 'Fitness certificate (FC)'];
  if (/pollution|\bpuc\b|emission/.test(t)) return ['documents', 'Pollution (PUC)'];
  if (/insurance|insur|policy/.test(t)) return ['documents', 'Insurance'];
  if (/np\s*tax|permit/.test(t)) return ['documents', 'Permit'];
  if (/road\s*tax|quarterly\s*tax|\btax\b/.test(t)) return ['documents', 'Road tax'];
  if (/beta|betta|batta|bata\b|driver|commercial\s*(vehicle\s*)?exp|com\s*vech\s*exp/.test(t)) return ['driver_exp', 'Beta'];
  if (/battery/.test(t)) return ['maintenance', 'Battery'];
  if (/service|servicing|oil\s*change|filter/.test(t)) return ['maintenance', 'Service'];
  if (/spare|material|parts|horn|chain|belt|shackle/.test(t)) return ['maintenance', 'Spares'];
  if (/paint|tinker|body|letter/.test(t)) return ['maintenance', 'Body / paint'];
  if (/repair|maint|work|labour|break|brake|wiring|electrical/.test(t)) return ['maintenance', 'Repair'];
  return ['other_exp', 'Unclassified (check)'];
}

async function context(sql) {
  const vehicles = await sql`SELECT id, reg_no, sap_exp_acct FROM fl_vehicles`;
  const drivers = await sql`SELECT id, name, sap_names, vehicle_id FROM fl_drivers`;
  const byReg = new Map(vehicles.map(v => [regKey(v.reg_no), v.id]));
  const byAcct = new Map(vehicles.filter(v => v.sap_exp_acct).map(v => [String(v.sap_exp_acct).trim(), v.id]));
  const names = drivers.map(dr => ({ id: dr.id, vehicle_id: dr.vehicle_id,
    keys: [dr.name, ...String(dr.sap_names || '').split(',')].map(letters).filter(x => x.length >= 4) }));
  const driverFor = (text, vid) => {
    const L = letters(text);
    if (L) { const hit = names.find(n => n.keys.some(k2 => L.includes(k2) || k2.includes(L) && L.length >= 4)); if (hit) return hit.id; }
    return names.find(n => n.vehicle_id === vid)?.id || null;
  };
  return { byReg, byAcct, driverFor };
}

async function upsert(sql, { key, section, tbl, cls, vid, date, amount, run, fields }) {
  const sec = section + '|' + cls;
  const [m] = await sql`SELECT row_id, tbl FROM fl_sap_map WHERE sap_key = ${key}`;
  if (m && m.tbl === tbl) {
    const [row] = await sql.query(`SELECT locked FROM fl_${tbl} WHERE id = $1`, [m.row_id]);
    if (row) {
      if (!row.locked) {
        const ks = Object.keys(fields);
        await sql.query(`UPDATE fl_${tbl} SET ${ks.map((k2, i) => `${k2} = $${i + 2}`).join(', ')}, updated_at = now(), updated_by = 'SAP' WHERE id = $1`, [m.row_id, ...ks.map(k2 => fields[k2])]);
      }
      await sql`UPDATE fl_sap_map SET run_id = ${run}, sap_date = ${date}, amount = ${amount}, section = ${sec} WHERE sap_key = ${key}`;
      return 'updated';
    }
  }
  if (m) {   // head changed in SAP (narration edited) or the row was deleted by hand
    if (m.tbl !== tbl) await sql.query(`DELETE FROM fl_${m.tbl} WHERE id = $1 AND source = 'sap' AND NOT locked`, [m.row_id]);
    await sql`DELETE FROM fl_sap_map WHERE sap_key = ${key}`;
  }
  const ks = Object.keys(fields);
  const [r] = await sql.query(`INSERT INTO fl_${tbl} (${[...ks, 'source', 'sap_key', 'created_by', 'updated_by'].join(', ')})
    VALUES (${[...ks, 0, 0, 0, 0].map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`, [...ks.map(k2 => fields[k2]), 'sap', key, 'SAP', 'SAP']);
  await sql`INSERT INTO fl_sap_map (sap_key, section, tbl, row_id, sap_date, run_id, vehicle_id, amount) VALUES (${key}, ${sec}, ${tbl}, ${r.id}, ${date}, ${run}, ${vid}, ${amount})`;
  return 'added';
}

async function pushTrips(sql, rows, run, ctx) {
  let n = 0, skipped = 0;
  for (const r of rows) {
    const vid = ctx.byReg.get(regKey(r.RegNo));
    if (!vid || !r.Key || !r.DocDate) { skipped++; continue; }
    const purpose = ['Customer delivery', 'Purchase pickup', 'Internal transfer', 'Hire', 'Other'].includes(r.Purpose) ? r.Purpose : 'Customer delivery';
    const fields = {
      trip_date: d(r.DocDate), vehicle_id: vid, driver_id: ctx.driverFor(r.Driver, vid), from_place: r.RouteFrom || null, to_place: r.RouteTo || null,
      purpose, customer: String(r.Customer || '').slice(0, 300) || null, ref_doc: r.DocNum ? String(r.DocNum) : null,
      tonnage: r.MT == null ? null : Math.round(num(r.MT) * 1000) / 1000, amount_earned: Math.round(num(r.Amount) * 100) / 100,
      basis: String(r.Basis || '').slice(0, 300) || null
    };
    await upsert(sql, { key: 'T:' + r.Key, section: 'trips', tbl: 'trips', cls: purpose, vid, date: fields.trip_date, amount: fields.amount_earned, run, fields });
    n++;
  }
  return { n, skipped };
}

async function pushVehExp(sql, rows, run, ctx) {
  let n = 0, skipped = 0, yearEnd = 0;
  for (const r of rows) {
    const vid = ctx.byReg.get(regKey(r.RegNo)) || ctx.byAcct.get(String(r.Account || '').trim());
    const date = d(r.RefDate), amount = Math.round(num(r.Amount) * 100) / 100;
    if (!vid || !r.Key || !date || !amount) { skipped++; continue; }
    // year-end closing: the whole year's balance moved out of the vehicle account on 31 March – not a cost of March
    if (date.endsWith('-03-31') && amount < 0 && /transferred|transfer\s*to|closing/i.test(r.Text || '')) { yearEnd++; continue; }
    const text = [r.Text, r.Vendor].filter(Boolean).join(' | ').slice(0, 300);
    let [tbl, kind] = classify([r.Text, r.Vendor].filter(Boolean).join(' '));
    let revPeriod = null;
    // reversal entries ("wrongly posted reversed") follow the head of the posting they reverse
    if (/revers|wrongly/i.test(r.Text || '')) {
      const [prev] = await sql`SELECT section, tbl, row_id FROM fl_sap_map WHERE vehicle_id = ${vid} AND section LIKE 'vehexp|%' AND abs(amount) = ${Math.abs(amount)} AND sap_key <> ${'E:' + r.Key} ORDER BY sap_date DESC LIMIT 1`;
      const pc = prev?.section?.split('|')[1];
      if (pc) [tbl, kind] = pc.split(':');
      if (prev && prev.tbl === 'driver_exp') { const [pr] = await sql`SELECT period FROM fl_driver_exp WHERE id = ${prev.row_id}`; revPeriod = pr?.period || null; }
    }
    let fields;
    if (tbl === 'driver_exp') fields = { exp_date: date, period: revPeriod || periodFromText(r.Text), vehicle_id: vid, driver_id: ctx.driverFor(r.Text + ' ' + (r.Vendor || ''), vid), exp_type: kind, amount, notes: text };
    else if (tbl === 'documents') fields = { vehicle_id: vid, doc_type: kind, doc_no: r.DocNum ? 'SAP ' + r.DocNum : null, provider: r.Vendor || null, issue_date: date,
      expiry_date: addMonths(date, kind === 'Pollution (PUC)' ? 6 : 12), amount, notes: 'From SAP – check the validity dates. ' + text };
    else if (tbl === 'other_exp') fields = { exp_date: date, vehicle_id: vid, head: kind, description: String(r.Text || '').slice(0, 300), vendor: r.Vendor || null, amount,
      notes: (/credit\s*card/i.test(r.Text || '') ? 'Company credit-card statement charged to this vehicle (often fuel) – pick the right head. ' : '') + (r.DocNum ? 'SAP doc ' + r.DocNum : '') };
    else fields = { svc_date: date, vehicle_id: vid, category: kind, description: String(r.Text || '').slice(0, 300), vendor: r.Vendor || null, amount, notes: r.DocNum ? 'SAP doc ' + r.DocNum : null };
    await upsert(sql, { key: 'E:' + r.Key, section: 'vehexp', tbl, cls: tbl + ':' + kind, vid, date, amount, run, fields });
    n++;
  }
  return { n, skipped, yearEnd };
}

export default route(async (req, res) => {
  if (!authorised(req)) return send(res, 401, { error: 'Wrong or missing push secret' });
  const sql = getSql();
  if (req.method === 'GET') {
    return send(res, 200, { vehicles: await sql`SELECT reg_no, sap_exp_acct, sap_cost_centre FROM fl_vehicles WHERE active ORDER BY reg_no` });
  }
  if (req.method !== 'POST') throw fail(405, 'GET or POST');
  const b = await readBody(req);
  const run = String(b.run || '').slice(0, 60);
  if (b.section === 'error') {
    await sql`INSERT INTO fl_sync (id, at, ok, message) VALUES (1, now(), false, ${String(b.message || 'SAP task failed').slice(0, 500)})
              ON CONFLICT (id) DO UPDATE SET at = now(), ok = false, message = EXCLUDED.message`;
    return send(res, 200, { ok: true });
  }
  if (!run) throw fail(400, 'run id missing');
  const ctx = await context(sql);
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (b.section === 'trips') return send(res, 200, await pushTrips(sql, rows, run, ctx));
  if (b.section === 'vehexp') return send(res, 200, await pushVehExp(sql, rows, run, ctx));
  if (b.section === 'done') {
    const w = b.window || {};
    let removed = 0;
    if (w.from && w.to) {
      const gone = await sql`SELECT sap_key, tbl, row_id FROM fl_sap_map WHERE COALESCE(run_id, '') <> ${run} AND sap_date BETWEEN ${w.from} AND ${w.to}
                             AND split_part(section, '|', 1) = ANY(${(b.sections || ['trips', 'vehexp'])})`;
      for (const g of gone) {
        const del = await sql.query(`DELETE FROM fl_${g.tbl} WHERE id = $1 AND source = 'sap' AND NOT locked RETURNING id`, [g.row_id]);
        removed += del.length;
        await sql`DELETE FROM fl_sap_map WHERE sap_key = ${g.sap_key}`;
      }
    }
    const counts = { ...(b.counts || {}), removed };
    await sql`INSERT INTO fl_sync (id, at, ok, message, counts) VALUES (1, now(), true, 'OK', ${JSON.stringify(counts)}::jsonb)
              ON CONFLICT (id) DO UPDATE SET at = now(), ok = true, message = 'OK', counts = EXCLUDED.counts`;
    return send(res, 200, { ok: true, removed });
  }
  throw fail(400, 'Unknown section');
});
