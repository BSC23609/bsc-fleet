// Fleet Tracker data API.
//   GET  /api/fleet?r=meta                       module definitions, vehicles, drivers, settings, signed-in user, SAP sync status
//   GET  /api/fleet?r=list&t=<module>&vehicle=&from=&to=&q=
//   GET  /api/fleet?r=pnl&from=YYYY-MM&to=YYYY-MM[&vehicle=id]
//   GET  /api/fleet?r=dash[&month=YYYY-MM]
//   GET  /api/fleet?r=tolls_summary&from=&to=     FASTag uploads + monthly toll per vehicle
//   GET  /api/fleet?r=users | r=audit             admins
//   POST {action: save | delete | tolls_import | config_save | user_save | user_reset}
import crypto from 'node:crypto';
import { route, send, readBody, query, getSql, needUser, fail, SPECS, DOC_TYPES, table, coerce, selectCols, loadConfig, DEFAULT_CFG,
  audit, who, hashPassword, commonPassword, regKey, isAdmin } from './_lib.js';
import { buildPnl, monthsBetween } from './_pnl.js';

const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => today().slice(0, 7);
const addDays = (d, n) => new Date(new Date(d + 'T00:00:00Z').getTime() + n * 864e5).toISOString().slice(0, 10);
const shiftMonth = (m, n) => { const i = +m.slice(0, 4) * 12 + (+m.slice(5, 7) - 1) + n; return `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`; };
const fyStart = m => (+m.slice(5, 7) >= 4 ? m.slice(0, 4) : String(+m.slice(0, 4) - 1)) + '-04';

async function syncStatus() {
  const [s] = await getSql()`SELECT to_char(at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS at_text, at, ok, message, counts FROM fl_sync WHERE id = 1`;
  if (!s || !s.at) return { connected: false };
  return { connected: true, at: s.at_text, ok: s.ok, message: s.message, counts: s.counts, stale: Date.now() - new Date(s.at).getTime() > 45 * 60000 };
}

async function listRows(t, p) {
  const s = SPECS[t]; if (!s) throw fail(400, 'Unknown module');
  const where = [], args = [];
  const arg = v => { args.push(v); return '$' + args.length; };
  if (p.get('vehicle') && s.cols.some(c => c.k === 'vehicle_id')) where.push(`vehicle_id = ${arg(+p.get('vehicle'))}`);
  if (p.get('driver') && s.cols.some(c => c.k === 'driver_id')) where.push(`driver_id = ${arg(+p.get('driver'))}`);
  if (s.dateCol && p.get('from')) where.push(`${s.dateCol} >= ${arg(p.get('from'))}`);
  if (s.dateCol && p.get('to')) where.push(`${s.dateCol} < (${arg(p.get('to'))}::date + 1)`);
  if (p.get('source')) where.push(`source = ${arg(p.get('source'))}`);
  const q = String(p.get('q') || '').trim();
  if (q) {
    const txt = s.cols.filter(c => ['text', 'textarea', 'select'].includes(c.type)).map(c => `COALESCE(${c.k}, '')`);
    if (txt.length) where.push(`(${txt.join(" || ' ' || ")}) ILIKE ${arg('%' + q + '%')}`);
  }
  return getSql().query(`SELECT ${selectCols(t)} FROM ${table(t)} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${s.order} LIMIT 5000`, args);
}

async function saveRow(t, row, me) {
  const s = SPECS[t]; if (!s) throw fail(400, 'Unknown module');
  const sql = getSql();
  const vals = {};
  for (const c of s.cols) {
    if (c.ro || c.k === 'source') continue;
    if (row[c.k] === undefined) continue;
    vals[c.k] = coerce(c, row[c.k]);
  }
  // module rules
  if (t === 'diesel' && (vals.amount == null) && vals.litres != null && vals.rate != null) vals.amount = Math.round(vals.litres * vals.rate * 100) / 100;
  if (t === 'documents' && vals.issue_date && vals.expiry_date && vals.issue_date > vals.expiry_date) throw fail(400, 'Valid from is after the expiry date');
  if (t === 'fixed_costs' && vals.end_date && vals.start_date && vals.end_date < vals.start_date) throw fail(400, 'End date is before the start date');
  const id = row.id ? +row.id : null;
  if (!id) for (const c of s.cols) {
    if (vals[c.k] == null && c.def !== undefined) vals[c.k] = c.def;
    if (c.req && (vals[c.k] == null || vals[c.k] === '')) throw fail(400, `${c.label} is required`);
  } else for (const c of s.cols) if (c.req && k(vals, c.k) && (vals[c.k] == null || vals[c.k] === '')) throw fail(400, `${c.label} is required`);
  const keys = Object.keys(vals);
  try {
    if (id) {
      const [old] = await sql.query(`SELECT source FROM ${table(t)} WHERE id = $1`, [id]);
      if (!old) throw fail(404, 'Record not found');
      const sets = keys.map((k2, i) => `${k2} = $${i + 2}`);
      // a SAP record edited by hand is kept as edited (the next SAP run will not overwrite it)
      if (old.source === 'sap') sets.push('locked = true');
      sets.push(`updated_at = now()`, `updated_by = $${keys.length + 2}`);
      await sql.query(`UPDATE ${table(t)} SET ${sets.join(', ')} WHERE id = $1`, [id, ...keys.map(k2 => vals[k2]), who(me)]);
      await audit(who(me), 'update', { t, id });
      return id;
    }
    const [r] = await sql.query(`INSERT INTO ${table(t)} (${[...keys, 'created_by', 'updated_by'].join(', ')}) VALUES (${[...keys, 'a', 'b'].map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`,
      [...keys.map(k2 => vals[k2]), who(me), who(me)]);
    await audit(who(me), 'create', { t, id: r.id });
    return r.id;
  } catch (e) {
    if (/duplicate key/i.test(e.message)) throw fail(400, t === 'vehicles' ? 'That vehicle number is already in the list' : 'This record already exists');
    throw e;
  }
}
const k = (o, key) => Object.prototype.hasOwnProperty.call(o, key);

async function deleteRow(t, id, me) {
  const sql = getSql();
  if (!SPECS[t]) throw fail(400, 'Unknown module');
  if (t === 'vehicles' || t === 'drivers') {
    const col = t === 'vehicles' ? 'vehicle_id' : 'driver_id';
    for (const [r, s] of Object.entries(SPECS)) {
      if (r === t || !s.cols.some(c => c.k === col)) continue;
      const [{ n }] = await sql.query(`SELECT COUNT(*)::int AS n FROM ${table(r)} WHERE ${col} = $1`, [id]);
      if (n) throw fail(400, `Can't delete: ${n} ${s.label.toLowerCase()} record(s) use it. Mark it inactive instead.`);
    }
  }
  await sql.query(`DELETE FROM ${table(t)} WHERE id = $1`, [id]);
  await sql`DELETE FROM fl_sap_map WHERE tbl = ${t} AND row_id = ${id}`;
  await audit(who(me), 'delete', { t, id });
}

/* ---------- alerts: documents, licences, maintenance due ---------- */
async function alerts(cfg) {
  const sql = getSql(), t = today(), lim = addDays(t, cfg.alertDays || 30);
  const out = [];
  const latest = await sql`SELECT DISTINCT ON (d.vehicle_id, d.doc_type) d.vehicle_id, v.reg_no, d.doc_type, d.doc_no, d.expiry_date::text AS expiry, d.source
      FROM fl_documents d JOIN fl_vehicles v ON v.id = d.vehicle_id WHERE v.active ORDER BY d.vehicle_id, d.doc_type, d.expiry_date DESC`;
  for (const d of latest) {
    if (d.doc_type === 'RC' || d.doc_type === 'Other') { if (d.expiry > lim) continue; }
    if (d.expiry < t) out.push({ level: 'bad', kind: 'doc', reg_no: d.reg_no, text: `${d.doc_type} expired on ${d.expiry}`, date: d.expiry, est: d.source === 'sap' });
    else if (d.expiry <= lim) out.push({ level: 'warn', kind: 'doc', reg_no: d.reg_no, text: `${d.doc_type} expires on ${d.expiry}`, date: d.expiry, est: d.source === 'sap' });
  }
  // core documents never entered
  const have = new Set(latest.map(d => d.vehicle_id + '|' + d.doc_type));
  for (const v of await sql`SELECT id, reg_no, vtype FROM fl_vehicles WHERE active`)
    for (const dt of ['Insurance', 'Road tax', 'Fitness certificate (FC)', 'Pollution (PUC)'])
      if (!have.has(v.id + '|' + dt)) out.push({ level: 'info', kind: 'missing', reg_no: v.reg_no, text: `${dt}: not entered yet`, date: '9999' });
  for (const d of await sql`SELECT name, license_expiry::text AS e FROM fl_drivers WHERE active AND license_expiry IS NOT NULL AND license_expiry <= ${lim}`)
    out.push({ level: d.e < t ? 'bad' : 'warn', kind: 'licence', reg_no: d.name, text: `Driving licence ${d.e < t ? 'expired' : 'expires'} on ${d.e}`, date: d.e });
  for (const m of await sql`SELECT m.vehicle_id, v.reg_no, m.category, m.next_due_date::text AS due FROM fl_maintenance m JOIN fl_vehicles v ON v.id = m.vehicle_id
      WHERE v.active AND m.next_due_date IS NOT NULL AND m.next_due_date <= ${addDays(t, 15)}
      AND NOT EXISTS (SELECT 1 FROM fl_maintenance x WHERE x.vehicle_id = m.vehicle_id AND x.category = m.category AND x.svc_date > m.svc_date)`)
    out.push({ level: m.due < t ? 'bad' : 'warn', kind: 'service', reg_no: m.reg_no, text: `${m.category} ${m.due < t ? 'was due' : 'due'} on ${m.due}`, date: m.due });
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || String(a.date).localeCompare(String(b.date)));
}

/* ---------- FASTag ---------- */
async function importTolls(b, me) {
  const sql = getSql();
  const vehicles = await sql`SELECT id, reg_no, fastag_id FROM fl_vehicles`;
  const byReg = new Map(vehicles.map(v => [regKey(v.reg_no), v.id]));
  const byTag = new Map(vehicles.filter(v => v.fastag_id).map(v => [regKey(v.fastag_id), v.id]));
  const list = Array.isArray(b.rows) ? b.rows.slice(0, 20000) : [];
  let added = 0, dup = 0, skipped = 0, minD = null, maxD = null;
  const clean = [];
  for (const r of list) {
    let vid = r.vehicle_id ? +r.vehicle_id : null;
    if (!vid && r.reg) { const key = regKey(r.reg); vid = byReg.get(key) || [...byReg.entries()].find(([rk]) => key.includes(rk) || (key.length >= 6 && rk.endsWith(key.slice(-6))))?.[1] || null; }
    if (!vid && r.tag) vid = byTag.get(regKey(r.tag)) || null;
    const amt = Math.abs(Number(String(r.amount ?? '').replace(/[,₹\s]/g, '')));
    const tm = new Date(r.txn_time);
    if (!vid || !amt || isNaN(tm)) { skipped++; continue; }
    const ts = r.txn_time.length > 10 ? String(r.txn_time).replace('T', ' ').slice(0, 19) : String(r.txn_time).slice(0, 10) + ' 00:00:00';
    const plaza = String(r.plaza || '').trim().slice(0, 200) || null;
    const txn = String(r.txn_id || '').trim().slice(0, 100) || ('H:' + crypto.createHash('sha1').update(`${vid}|${ts}|${amt}|${plaza || ''}`).digest('hex').slice(0, 16));
    clean.push({ vehicle_id: vid, txn_time: ts, plaza, amount: amt, txn_id: txn });
    const d = ts.slice(0, 10); if (!minD || d < minD) minD = d; if (!maxD || d > maxD) maxD = d;
  }
  for (let i = 0; i < clean.length; i += 500) {
    const part = clean.slice(i, i + 500);
    const ins = await sql.query(`INSERT INTO fl_tolls (vehicle_id, txn_time, plaza, amount, txn_id, source, created_by, updated_by)
      SELECT x.vehicle_id, x.txn_time::timestamp, x.plaza, x.amount, x.txn_id, 'fastag', $2, $2
      FROM jsonb_to_recordset($1::jsonb) AS x(vehicle_id int, txn_time text, plaza text, amount numeric, txn_id text)
      ON CONFLICT (vehicle_id, txn_id) WHERE txn_id IS NOT NULL DO NOTHING RETURNING id`, [JSON.stringify(part), who(me)]);
    added += ins.length; dup += part.length - ins.length;
  }
  await sql`INSERT INTO fl_toll_uploads (who, file_name, rows_in, added, duplicates, skipped, from_date, to_date)
            VALUES (${who(me)}, ${String(b.file_name || '').slice(0, 200)}, ${list.length}, ${added}, ${dup}, ${skipped}, ${minD}, ${maxD})`;
  await audit(who(me), 'tolls_import', { file: b.file_name, added, dup, skipped });
  return { added, duplicates: dup, skipped, from: minD, to: maxD };
}

export default route(async (req, res) => {
  const sql = getSql();
  if (req.method === 'GET') {
    const p = query(req), r = p.get('r');
    const me = await needUser(req);
    if (r === 'meta') {
      const [vehicles, drivers, cfg, sync, uncl] = await Promise.all([
        sql`SELECT id, reg_no, vtype, active, fastag_id, sap_exp_acct FROM fl_vehicles ORDER BY active DESC, reg_no`,
        sql`SELECT id, name, vehicle_id, active FROM fl_drivers ORDER BY active DESC, name`, loadConfig(), syncStatus(),
        sql`SELECT COUNT(*)::int AS n FROM fl_other_exp WHERE head = 'Unclassified (check)'`]);
      return send(res, 200, { specs: SPECS, docTypes: DOC_TYPES, vehicles, drivers, cfg, sync, me, unclassified: uncl[0].n });
    }
    if (r === 'list') return send(res, 200, { rows: await listRows(p.get('t'), p) });
    if (r === 'pnl') {
      const from = p.get('from') || thisMonth(), to = p.get('to') || from;
      if (!/^\d{4}-\d{2}$/.test(from) || !/^\d{4}-\d{2}$/.test(to) || from > to) throw fail(400, 'Choose a valid month range');
      if (monthsBetween(from, to).length > 36) throw fail(400, 'Choose at most 36 months');
      const vid = p.get('vehicle') ? [+p.get('vehicle')] : null;
      return send(res, 200, await buildPnl({ from, to, vehicleIds: vid }));
    }
    if (r === 'dash') {
      const m = p.get('month') || thisMonth();
      const cfg = await loadConfig();
      const [month, ytd, al, sync, lastToll, trend] = await Promise.all([
        buildPnl({ from: m, to: m }), buildPnl({ from: fyStart(m), to: m }), alerts(cfg), syncStatus(),
        sql`SELECT to_char(MAX(txn_time), 'YYYY-MM-DD') AS last FROM fl_tolls`,
        buildPnl({ from: shiftMonth(m, -5), to: m })]);
      return send(res, 200, { month: m, pnl: month, ytd, alerts: al, sync, lastToll: lastToll[0]?.last || null, trend });
    }
    if (r === 'tolls_summary') {
      const from = p.get('from') || fyStart(thisMonth()) + '-01', to = p.get('to') || today();
      const [byMonth, uploads] = await Promise.all([
        sql`SELECT v.reg_no, to_char(t.txn_time, 'YYYY-MM') AS m, COUNT(*)::int AS n, SUM(t.amount)::float8 AS amt
            FROM fl_tolls t JOIN fl_vehicles v ON v.id = t.vehicle_id WHERE t.txn_time >= ${from} AND t.txn_time < (${to}::date + 1) GROUP BY 1, 2 ORDER BY 2, 1`,
        sql`SELECT to_char(at AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') AS at, who, file_name, rows_in, added, duplicates, skipped,
            from_date::text AS from_date, to_date::text AS to_date FROM fl_toll_uploads ORDER BY id DESC LIMIT 30`]);
      return send(res, 200, { byMonth, uploads });
    }
    if (r === 'users') {
      await needUser(req, { admin: true });
      return send(res, 200, { users: await sql`SELECT id, email, emp_code, name, role, active, must_change, to_char(created_at, 'YYYY-MM-DD') AS created FROM fl_users ORDER BY active DESC, name, email` });
    }
    if (r === 'audit') {
      await needUser(req, { admin: true });
      return send(res, 200, { rows: await sql`SELECT to_char(at AT TIME ZONE 'Asia/Kolkata', 'DD Mon HH24:MI') AS at, who, action, detail FROM fl_audit ORDER BY id DESC LIMIT 300` });
    }
    throw fail(400, 'Unknown request');
  }

  if (req.method !== 'POST') throw fail(405, 'GET or POST');
  const b = await readBody(req);
  if (b.action === 'save') {
    const me = await needUser(req, { edit: true });
    if ((b.t === 'vehicles' || b.t === 'drivers') && !isAdmin(me) && !b.row?.id) { /* staff may add masters too */ }
    return send(res, 200, { id: await saveRow(b.t, b.row || {}, me) });
  }
  if (b.action === 'delete') {
    const me = await needUser(req, { edit: true });
    await deleteRow(b.t, +b.id, me);
    return send(res, 200, { ok: true });
  }
  if (b.action === 'swap_driver') {
    // put a driver on a vehicle; the vehicle's current driver takes over the vehicle the new driver leaves (or none)
    const me = await needUser(req, { edit: true });
    const sql = getSql(), vid = +b.vehicle_id, did = +b.driver_id;
    const [v] = await sql`SELECT id, reg_no FROM fl_vehicles WHERE id = ${vid}`;
    if (!v) throw fail(400, 'Pick a vehicle');
    const [d] = await sql`SELECT id, name, vehicle_id FROM fl_drivers WHERE id = ${did} AND active`;
    if (!d) throw fail(400, 'Pick a driver');
    if (d.vehicle_id === vid) throw fail(400, `${d.name} already drives ${v.reg_no}`);
    const olds = await sql`SELECT id, name FROM fl_drivers WHERE vehicle_id = ${vid} AND active AND id <> ${did}`;
    for (const o of olds) await sql`UPDATE fl_drivers SET vehicle_id = ${d.vehicle_id}, updated_at = now(), updated_by = ${who(me)} WHERE id = ${o.id}`;
    await sql`UPDATE fl_drivers SET vehicle_id = ${vid}, updated_at = now(), updated_by = ${who(me)} WHERE id = ${did}`;
    await audit(who(me), 'swap_driver', { vehicle: v.reg_no, driver: d.name, from_vehicle_id: d.vehicle_id, moved: olds.map(o => o.name) });
    return send(res, 200, { ok: true });
  }
  if (b.action === 'tolls_import') {
    const me = await needUser(req, { edit: true });
    return send(res, 200, await importTolls(b, me));
  }
  if (b.action === 'config_save') {
    const me = await needUser(req, { admin: true });
    const cur = await loadConfig(), next = { ...cur };
    for (const key of Object.keys(DEFAULT_CFG)) if (b.cfg && k(b.cfg, key)) next[key] = typeof DEFAULT_CFG[key] === 'boolean' ? !!b.cfg[key] : Math.max(1, Math.min(365, +b.cfg[key] || DEFAULT_CFG[key]));
    await sql`UPDATE fl_config SET data = ${JSON.stringify(next)}::jsonb, updated_at = now(), updated_by = ${who(me)} WHERE id = 1`;
    await audit(who(me), 'config', next);
    return send(res, 200, { cfg: next });
  }
  if (b.action === 'user_save') {
    const me = await needUser(req, { admin: true });
    const u = b.user || {};
    const email = String(u.email || '').trim().toLowerCase() || null, emp = String(u.emp_code || '').trim().toUpperCase() || null;
    const role = ['admin', 'staff', 'viewer'].includes(u.role) ? u.role : 'staff';
    if (!email && !emp) throw fail(400, 'Enter an email or employee code');
    if (u.id && +u.id === me.id && (role !== 'admin' || u.active === false)) throw fail(400, "You can't remove your own admin access");
    try {
      if (u.id) await sql`UPDATE fl_users SET email = ${email}, emp_code = ${emp}, name = ${String(u.name || '').trim()}, role = ${role}, active = ${u.active !== false} WHERE id = ${+u.id}`;
      else await sql`INSERT INTO fl_users (email, emp_code, name, role, pw_hash, must_change) VALUES (${email}, ${emp}, ${String(u.name || '').trim()}, ${role}, ${hashPassword(commonPassword())}, true)`;
    } catch (e) { if (/duplicate/i.test(e.message)) throw fail(400, 'A user with that email or employee code already exists'); throw e; }
    await audit(who(me), 'user_save', { email, emp, role });
    return send(res, 200, { ok: true, password: u.id ? null : commonPassword() });
  }
  if (b.action === 'user_reset') {
    const me = await needUser(req, { admin: true });
    await sql`UPDATE fl_users SET pw_hash = ${hashPassword(commonPassword())}, must_change = true WHERE id = ${+b.id}`;
    await audit(who(me), 'user_reset', { id: b.id });
    return send(res, 200, { ok: true, password: commonPassword() });
  }
  throw fail(400, 'Unknown action');
});
