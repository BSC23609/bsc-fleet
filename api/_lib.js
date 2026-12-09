// Shared helpers for fleet.bharatsteels.in (files starting with "_" are not exposed as routes on Vercel)
import { neon } from '@neondatabase/serverless';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

/* ============================== database ============================== */
let _sql = null, _ready = null;
// Local Postgres (tests) goes through `pg`; Neon through its HTTP driver. Both return plain row arrays.
function pgAdapter(url) {
  const { Pool } = createRequire(import.meta.url)('pg');
  const pool = new Pool({ connectionString: url });
  const f = async (strings, ...vals) => {
    let text = '';
    strings.forEach((s, i) => { text += s; if (i < vals.length) text += '$' + (i + 1); });
    return (await pool.query(text, vals)).rows;
  };
  f.query = async (text, params = []) => (await pool.query(text, params)).rows;
  return f;
}
export function getSql() {
  if (_sql) return _sql;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('DATABASE_URL is not set. Add your Neon connection string in Vercel → Settings → Environment Variables.');
  _sql = /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? pgAdapter(url) : neon(url);
  return _sql;
}

/* ============================== module definitions ============================== */
// One definition per table drives the API (validation, list, save) and the screens (forms, tables).
// form: false = kept in the database (SAP may fill it) but not shown on the add / edit form
// type: text | textarea | num | int | date | datetime | month | bool | select | ref
const V = { k: 'vehicle_id', label: 'Vehicle', type: 'ref', ref: 'vehicles', req: true };
const D = { k: 'driver_id', label: 'Driver', type: 'ref', ref: 'drivers' };
const SRC = [{ k: 'source', label: 'Source', type: 'text', ro: true, list: true }];
export const OTHER_HEADS = ['Diesel / fuel', 'Toll', 'Driver', 'Repairs', 'Fine / challan', 'Washing / parking', 'Other', 'Unclassified (check)'];
export const DOC_TYPES = ['Insurance', 'Road tax', 'Fitness certificate (FC)', 'Pollution (PUC)', 'Green tax', 'Permit', 'RC', 'Other'];
export const SPECS = {
  vehicles: {
    label: 'Vehicles', dateCol: null, order: 'reg_no',
    cols: [
      { k: 'reg_no', label: 'Vehicle no.', type: 'text', req: true, list: true, upper: true },
      { k: 'vtype', label: 'Type', type: 'select', opts: ['Van', 'Trailer', 'Lorry', 'Tipper', 'Other'], list: true },
      { k: 'make_model', label: 'Make / model', type: 'text', list: true },
      { k: 'capacity_mt', label: 'Capacity (MT)', type: 'num', list: true },
      { k: 'active', label: 'Active', type: 'bool', def: true, list: true },
      { k: 'sap_exp_acct', label: 'SAP expense GL account', type: 'text', help: 'e.g. 50026410 – SAP postings to this account come in automatically' },
      { k: 'sap_cost_centre', label: 'SAP cost centre', type: 'text' },
      { k: 'fastag_id', label: 'FASTag ID / tag no.', type: 'text', help: 'Used to match FASTag statement rows to this vehicle' },
      { k: 'purchase_date', label: 'Purchase date', type: 'date', group: 'Depreciation' },
      { k: 'purchase_value', label: 'Purchase value (₹)', type: 'num', group: 'Depreciation' },
      { k: 'residual_value', label: 'Residual value (₹)', type: 'num', group: 'Depreciation' },
      { k: 'dep_method', label: 'Depreciation method', type: 'select', opts: ['WDV', 'SLM'], def: 'WDV', group: 'Depreciation' },
      { k: 'dep_rate', label: 'Depreciation rate (% a year)', type: 'num', group: 'Depreciation', help: 'e.g. 30 for 30% WDV' },
      { k: 'loan_bank', label: 'Loan from', type: 'text', group: 'Loan / interest' },
      { k: 'loan_amount', label: 'Loan amount (₹)', type: 'num', group: 'Loan / interest' },
      { k: 'loan_rate', label: 'Interest rate (% a year)', type: 'num', group: 'Loan / interest' },
      { k: 'loan_start', label: 'First EMI month', type: 'date', group: 'Loan / interest' },
      { k: 'loan_months', label: 'Tenure (months)', type: 'int', group: 'Loan / interest' },
      { k: 'loan_emi', label: 'EMI (₹, blank = calculated)', type: 'num', group: 'Loan / interest' },
      { k: 'notes', label: 'Notes', type: 'textarea' }
    ]
  },
  drivers: {
    label: 'Drivers', dateCol: null, order: 'name',
    cols: [
      { k: 'name', label: 'Name', type: 'text', req: true, list: true },
      { k: 'mobile', label: 'Mobile', type: 'text', list: true },
      { ...V, req: false, label: 'Regular vehicle', list: true },
      { k: 'monthly_salary', label: 'Monthly salary (₹)', type: 'num', list: true, help: 'Used in the P/L for months with no salary entry' },
      { k: 'license_no', label: 'Licence no.', type: 'text', list: true },
      { k: 'license_expiry', label: 'Licence expiry', type: 'date', list: true },
      { k: 'sap_names', label: 'Names in SAP', type: 'text', help: 'Other spellings used in SAP, comma separated (e.g. ELUMALAI.V, EALUMALAI)' },
      { k: 'active', label: 'Active', type: 'bool', def: true, list: true },
      { k: 'notes', label: 'Notes', type: 'textarea' }
    ]
  },
  trips: {
    label: 'Trips', dateCol: 'trip_date', order: 'trip_date DESC, id DESC',
    cols: [
      { k: 'trip_date', label: 'Date', type: 'date', req: true, list: true },
      { ...V, list: true }, { ...D, list: true },
      { k: 'from_place', label: 'From', type: 'text', list: true, def: 'BHARAT' },
      { k: 'to_place', label: 'To', type: 'text', list: true },
      { k: 'distance_km', label: 'Distance (km)', type: 'num', list: true },
      { k: 'purpose', label: 'Purpose', type: 'select', opts: ['Customer delivery', 'Purchase pickup', 'Internal transfer', 'Hire', 'Other'], def: 'Customer delivery', list: true },
      { k: 'customer', label: 'Customer / party', type: 'text', list: true },
      { k: 'ref_doc', label: 'Invoice / doc no.', type: 'text', list: true, form: false },
      { k: 'tonnage', label: 'Tonnage (MT)', type: 'num', list: true },
      { k: 'amount_earned', label: 'Amount earned (₹)', type: 'num', list: true },
      { k: 'basis', label: 'How the amount was worked out', type: 'text', ro: true },
      ...SRC, { k: 'notes', label: 'Notes', type: 'textarea' }
    ]
  },
  driver_exp: {
    label: 'Driver expenses', dateCol: 'exp_date', order: 'exp_date DESC, id DESC',
    cols: [
      { k: 'exp_date', label: 'Paid on', type: 'date', req: true, list: true },
      { k: 'period', label: 'For month', type: 'month', list: true, help: 'The month the salary / beta is for (blank = month paid)' },
      { ...V, list: true }, { ...D, list: true },
      { k: 'exp_type', label: 'Type', type: 'select', opts: ['Salary', 'Beta', 'Advance', 'Other'], req: true, def: 'Beta', list: true },
      { k: 'amount', label: 'Amount (₹)', type: 'num', req: true, list: true },
      ...SRC, { k: 'notes', label: 'Notes', type: 'textarea', list: true, form: false }
    ]
  },
  diesel: {
    label: 'Diesel log', dateCol: 'fill_date', order: 'fill_date DESC, id DESC',
    cols: [
      { k: 'fill_date', label: 'Date', type: 'date', req: true, list: true },
      { ...V, list: true }, { ...D, list: true },
      { k: 'litres', label: 'Litres', type: 'num', req: true, list: true },
      { k: 'rate', label: 'Rate (₹/L)', type: 'num', form: false },
      { k: 'amount', label: 'Amount (₹)', type: 'num', req: true, list: true },
      { k: 'odometer', label: 'Odometer (km)', type: 'num', list: true },
      { k: 'station', label: 'Bunk / station', type: 'text', list: true },
      { k: 'bill_no', label: 'Bill no.', type: 'text', form: false },
      ...SRC, { k: 'notes', label: 'Notes', type: 'textarea', form: false }
    ]
  },
  documents: {
    label: 'Vehicle documents', dateCol: 'expiry_date', order: 'expiry_date DESC, id DESC',
    cols: [
      { ...V, list: true },
      { k: 'doc_type', label: 'Document', type: 'select', opts: DOC_TYPES, req: true, list: true },
      { k: 'doc_no', label: 'Policy / document no.', type: 'text', list: true },
      { k: 'provider', label: 'Insurer / authority', type: 'text', list: true },
      { k: 'issue_date', label: 'Valid from', type: 'date', list: true },
      { k: 'expiry_date', label: 'Valid to (expiry)', type: 'date', req: true, list: true },
      { k: 'amount', label: 'Amount paid (₹)', type: 'num', list: true, help: 'Spread over the validity period in the P/L' },
      ...SRC, { k: 'notes', label: 'Notes', type: 'textarea' }
    ]
  },
  maintenance: {
    label: 'Maintenance & tyres', dateCol: 'svc_date', order: 'svc_date DESC, id DESC',
    cols: [
      { k: 'svc_date', label: 'Date', type: 'date', req: true, list: true },
      { ...V, list: true },
      { k: 'category', label: 'Category', type: 'select', opts: ['Service', 'Repair', 'Spares', 'Tyre change', 'Battery', 'Body / paint', 'Accessories', 'Other'], req: true, def: 'Repair', list: true },
      { k: 'description', label: 'Work done', type: 'text', list: true },
      { k: 'vendor', label: 'Workshop / vendor', type: 'text', list: true },
      { k: 'amount', label: 'Amount (₹)', type: 'num', req: true, list: true },
      { k: 'odometer', label: 'Odometer (km)', type: 'num', form: false },
      { k: 'tyre_position', label: 'Tyre position(s)', type: 'text', help: 'For tyre changes, e.g. Front L/R, Rear 4' },
      { k: 'tyre_brand', label: 'Tyre brand / size', type: 'text' },
      { k: 'next_due_date', label: 'Next due on', type: 'date', list: true },
      { k: 'next_due_km', label: 'Next due at (km)', type: 'num' },
      ...SRC, { k: 'notes', label: 'Notes', type: 'textarea', form: false }
    ]
  },
  tolls: {
    label: 'Toll (FASTag)', dateCol: 'txn_time', order: 'txn_time DESC, id DESC',
    cols: [
      { k: 'txn_time', label: 'Date & time', type: 'datetime', req: true, list: true },
      { ...V, list: true },
      { k: 'plaza', label: 'Toll plaza', type: 'text', list: true },
      { k: 'amount', label: 'Amount (₹)', type: 'num', req: true, list: true },
      { k: 'txn_id', label: 'Transaction ID', type: 'text', list: true },
      ...SRC, { k: 'notes', label: 'Notes', type: 'textarea' }
    ]
  },
  other_exp: {
    label: 'Other expenses', dateCol: 'exp_date', order: 'exp_date DESC, id DESC',
    cols: [
      { k: 'exp_date', label: 'Date', type: 'date', req: true, list: true },
      { ...V, list: true },
      { k: 'head', label: 'P/L head', type: 'select', opts: OTHER_HEADS, req: true, def: 'Other', list: true,
        help: 'Where it goes in the P/L. SAP postings the app could not place come in as "Unclassified (check)".' },
      { k: 'description', label: 'Description', type: 'text', list: true },
      { k: 'vendor', label: 'Paid to', type: 'text', list: true },
      { k: 'amount', label: 'Amount (₹)', type: 'num', req: true, list: true },
      ...SRC, { k: 'notes', label: 'Notes', type: 'textarea' }
    ]
  },
  fixed_costs: {
    label: 'Other fixed costs', dateCol: 'start_date', order: 'start_date DESC, id DESC',
    cols: [
      { ...V, list: true },
      { k: 'cost_type', label: 'Cost', type: 'select', opts: ['Permit', 'GPS / tracking', 'Parking', 'Insurance (other)', 'Admin charges', 'Other'], req: true, list: true },
      { k: 'description', label: 'Description', type: 'text', list: true },
      { k: 'amount', label: 'Amount (₹)', type: 'num', req: true, list: true },
      { k: 'frequency', label: 'Every', type: 'select', opts: ['Month', 'Year', 'One-time'], req: true, def: 'Month', list: true },
      { k: 'start_date', label: 'From', type: 'date', req: true, list: true },
      { k: 'end_date', label: 'To (blank = ongoing)', type: 'date', list: true },
      { k: 'notes', label: 'Notes', type: 'textarea' }
    ]
  }
};
const SQLTYPE = { text: 'TEXT', textarea: 'TEXT', select: 'TEXT', month: 'TEXT', num: 'NUMERIC', int: 'INT', date: 'DATE', datetime: 'TIMESTAMP', bool: 'BOOLEAN', ref: 'INT' };
export const table = r => 'fl_' + r;

/* ============================== settings ============================== */
export const DEFAULT_CFG = {
  alertDays: 30,              // documents / licences expiring within this many days are flagged
  autoSalary: true,           // months with no salary entry use the driver's monthly salary
  pickupsInIncome: true,      // purchase pickups (our vehicle collecting material) count as income
  docSpread: true             // document amounts are spread over their validity (false = charged in the month paid)
};
export async function loadConfig() {
  const [row] = await getSql()`SELECT data FROM fl_config WHERE id = 1`;
  return { ...DEFAULT_CFG, ...(row?.data || {}) };
}

/* ============================== schema ============================== */
// The six vehicles and their drivers as found in SAP (Nov 2026) – inserted once into an empty database.
const SEED_VEHICLES = [
  ['TN04AF6394', 'Van', '50026410', 'CVE3'], ['TN04AD3336', 'Van', '50026409', 'CVE1'], ['TN18CA0415', 'Van', '50026603', null],
  ['TN18BM8443', 'Trailer', '50026601', null], ['TN18BV5968', 'Trailer', '50026602', null], ['TN04AH1119', 'Trailer', '50026402', 'CVE4']
];
const SEED_DRIVERS = [
  ['ELUMALAI V', 'TN04AF6394', 'ELUMALAI.V, EALUMALAI, ALUMALI, ALUMALAI'], ['MOHAN VEL', 'TN04AD3336', 'MOHAN, MOAHAN'],
  ['MUNUSAMY KASI', 'TN18CA0415', 'MUNUSAMY, MUNUSWAMY'], ['R KANAGARAJ', 'TN18BM8443', 'KANAGARAJ, R.KANAGARAJ'],
  ['ABDHUL RAHAMAN U', 'TN18BV5968', 'ABDHUL RAHMAN, ABDUL RAHMAN'], ['VICTOR PAUL G', 'TN04AH1119', 'VICTOR']
];
export function ensureSchema() {
  if (!_ready) _ready = (async () => {
    const sql = getSql();
    await sql`CREATE TABLE IF NOT EXISTS fl_users (
      id SERIAL PRIMARY KEY, email TEXT UNIQUE, emp_code TEXT, name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'staff',             -- admin | staff | viewer
      pw_hash TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true, must_change BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS fl_users_emp ON fl_users (upper(emp_code)) WHERE emp_code IS NOT NULL`;
    await sql`CREATE TABLE IF NOT EXISTS fl_config (id INT PRIMARY KEY DEFAULT 1, data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_by TEXT)`;
    await sql`CREATE TABLE IF NOT EXISTS fl_audit (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), who TEXT, action TEXT, detail JSONB)`;
    await sql`CREATE TABLE IF NOT EXISTS fl_sync (id INT PRIMARY KEY DEFAULT 1, at TIMESTAMPTZ, ok BOOLEAN, message TEXT, counts JSONB)`;
    // which app row each SAP record became (so re-sends update the same row, and deleted SAP records go away)
    await sql`CREATE TABLE IF NOT EXISTS fl_sap_map (sap_key TEXT PRIMARY KEY, section TEXT NOT NULL, tbl TEXT NOT NULL, row_id INT NOT NULL,
      sap_date DATE, run_id TEXT, vehicle_id INT, amount NUMERIC)`;
    for (const [r, s] of Object.entries(SPECS)) {
      const cols = s.cols.filter(c => c.k !== 'source').map(c => `${c.k} ${SQLTYPE[c.type]}`).join(', ');
      await sql.query(`CREATE TABLE IF NOT EXISTS ${table(r)} (id SERIAL PRIMARY KEY, ${cols},
        source TEXT NOT NULL DEFAULT 'manual', sap_key TEXT, locked BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_by TEXT)`);
      // columns added in later versions
      for (const c of s.cols) if (c.k !== 'source') await sql.query(`ALTER TABLE ${table(r)} ADD COLUMN IF NOT EXISTS ${c.k} ${SQLTYPE[c.type]}`);
      if (s.dateCol) await sql.query(`CREATE INDEX IF NOT EXISTS ${table(r)}_d ON ${table(r)} (${s.dateCol})`);
    }
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS fl_vehicles_reg ON fl_vehicles (reg_no)`;
    await sql`CREATE UNIQUE INDEX IF NOT EXISTS fl_tolls_txn ON fl_tolls (vehicle_id, txn_id) WHERE txn_id IS NOT NULL`;
    await sql`CREATE TABLE IF NOT EXISTS fl_toll_uploads (id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), who TEXT, file_name TEXT,
      rows_in INT, added INT, duplicates INT, skipped INT, from_date DATE, to_date DATE)`;
    await sql`INSERT INTO fl_config (id, data) VALUES (1, ${JSON.stringify(DEFAULT_CFG)}::jsonb) ON CONFLICT (id) DO NOTHING`;
    const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM fl_vehicles`;
    if (n === 0) {
      for (const [reg, t, acct, cc] of SEED_VEHICLES)
        await sql`INSERT INTO fl_vehicles (reg_no, vtype, sap_exp_acct, sap_cost_centre, active, dep_method, source) VALUES (${reg}, ${t}, ${acct}, ${cc}, true, 'WDV', 'seed')`;
      for (const [name, reg, alt] of SEED_DRIVERS)
        await sql`INSERT INTO fl_drivers (name, vehicle_id, monthly_salary, sap_names, active, source)
                  SELECT ${name}, id, 21001, ${alt}, true, 'seed' FROM fl_vehicles WHERE reg_no = ${reg}`;
    }
    // one-time data changes, each applied once per database
    await sql`CREATE TABLE IF NOT EXISTS fl_migrations (name TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now())`;
    const [m1] = await sql`INSERT INTO fl_migrations (name) VALUES ('2026-12-09 add van MOHAN VEL') ON CONFLICT (name) DO NOTHING RETURNING name`;
    if (m1) await sql`INSERT INTO fl_vehicles (reg_no, vtype, active, dep_method, source, created_by, updated_by)
                      VALUES ('MOHAN VEL', 'Van', true, 'WDV', 'manual', 'system', 'system') ON CONFLICT (reg_no) DO NOTHING`;
    const [m2] = await sql`INSERT INTO fl_migrations (name) VALUES ('2026-12-09 van MOHAN VEL is TN04AE3484, driver MOHAN VEL') ON CONFLICT (name) DO NOTHING RETURNING name`;
    if (m2) {
      await sql`UPDATE fl_vehicles SET reg_no = 'TN04AE3484', updated_at = now(), updated_by = 'system'
                WHERE reg_no = 'MOHAN VEL' AND NOT EXISTS (SELECT 1 FROM fl_vehicles WHERE reg_no = 'TN04AE3484')`;
      await sql`UPDATE fl_drivers SET vehicle_id = (SELECT id FROM fl_vehicles WHERE reg_no = 'TN04AE3484'), updated_at = now(), updated_by = 'system'
                WHERE name = 'MOHAN VEL' AND EXISTS (SELECT 1 FROM fl_vehicles WHERE reg_no = 'TN04AE3484')`;
    }
    // first admin from the environment (only while there are no users)
    const [{ u }] = await sql`SELECT COUNT(*)::int AS u FROM fl_users`;
    if (u === 0 && process.env.ADMIN_EMAIL) {
      await sql`INSERT INTO fl_users (email, name, role, pw_hash, must_change) VALUES (${process.env.ADMIN_EMAIL.toLowerCase().trim()}, 'Admin', 'admin',
                ${hashPassword(process.env.ADMIN_PASSWORD || commonPassword())}, ${!process.env.ADMIN_PASSWORD})`;
    }
  })().catch(e => { _ready = null; throw e; });
  return _ready;
}

export async function audit(who, action, detail = {}) {
  try { await getSql()`INSERT INTO fl_audit (who, action, detail) VALUES (${who || null}, ${action}, ${JSON.stringify(detail)}::jsonb)`; }
  catch (e) { console.warn('audit failed', e.message); }
}

/* ============================== passwords & sessions ============================== */
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(String(pw), salt, 64).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  try {
    const [alg, s, h] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    return crypto.timingSafeEqual(crypto.scryptSync(String(pw), Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex'));
  } catch { return false; }
}
export const commonPassword = () => String(process.env.COMMON_PASSWORD || 'Bsg@1234');
export function passwordProblem(pw) {
  pw = String(pw || '');
  if (pw.length < 8) return 'Password must be at least 8 characters';
  if (/^\d+$/.test(pw) || /^[a-z]+$/i.test(pw)) return 'Use a mix of letters and numbers';
  if (pw === commonPassword()) return 'Choose your own password, not the common starting one';
  return null;
}
const COOKIE = 'fleet_session', DAYS = 30;
function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 16) throw new Error('SESSION_SECRET is not set (16+ random characters) in Vercel → Settings → Environment Variables.');
  return s;
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', secret()).update(body).digest('base64url')}`;
}
function verify(tok) {
  if (!tok || !tok.includes('.')) return null;
  const [body, mac] = tok.split('.');
  const good = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null; } catch { return null; }
}
function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(c => { const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return out;
}
const secureFlag = req => (req.headers['x-forwarded-proto'] === 'http' || /^localhost|^127\./.test(req.headers.host || '')) ? '' : '; Secure';
export function setSession(req, res, uid) {
  res.setHeader('Set-Cookie', `${COOKIE}=${sign({ uid, exp: Date.now() + DAYS * 864e5 })}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secureFlag(req)}`);
}
export function clearSession(req, res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag(req)}`);
}
export async function currentUser(req) {
  const p = verify(cookies(req)[COOKIE]);
  if (!p) return null;
  const [u] = await getSql()`SELECT id, email, emp_code, name, role, must_change FROM fl_users WHERE id = ${p.uid} AND active = true`;
  return u || null;
}
export async function findUser(id) {
  const v = String(id || '').trim();
  if (!v) return null;
  const [u] = await getSql()`SELECT * FROM fl_users WHERE lower(email) = ${v.toLowerCase()} OR upper(emp_code) = ${v.toUpperCase()} ORDER BY active DESC LIMIT 1`;
  return u || null;
}
export const who = u => u ? (u.email || u.emp_code || 'uid:' + u.id) : null;
export const canEdit = u => u && (u.role === 'admin' || u.role === 'staff');
export const isAdmin = u => u && u.role === 'admin';

/* ============================== http ============================== */
export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
export async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}
export const query = req => new URL(req.url, 'http://x').searchParams;
export function fail(status, message) { const e = new Error(message); e.status = status; return e; }
export function route(fn) {
  return async (req, res) => {
    try { await ensureSchema(); await fn(req, res); }
    catch (e) { if (!e.status) console.error(e); send(res, e.status || 500, { error: e.message || 'Server error' }); }
  };
}
export async function needUser(req, { edit = false, admin = false } = {}) {
  const me = await currentUser(req);
  if (!me) throw fail(401, 'Please sign in');
  if (admin && !isAdmin(me)) throw fail(403, 'Admins only');
  if (edit && !canEdit(me)) throw fail(403, 'You have view-only access');
  return me;
}

/* ============================== values ============================== */
export const regKey = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function coerce(c, v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return c.type === 'bool' ? false : null;
  switch (c.type) {
    case 'num': { const n = Number(String(v).replace(/[,₹\s]/g, '')); if (!Number.isFinite(n)) throw fail(400, `${c.label}: not a number`); return n; }
    case 'int': case 'ref': { const n = parseInt(v, 10); if (!Number.isFinite(n)) throw fail(400, `${c.label}: not a number`); return n; }
    case 'bool': return v === true || v === 'true' || v === 1 || v === '1' || v === 'on';
    case 'date': { const s = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw fail(400, `${c.label}: use a date`); return s; }
    case 'datetime': { const d = new Date(v); if (isNaN(d)) throw fail(400, `${c.label}: use a date and time`); return String(v).replace('T', ' ').slice(0, 19); }
    case 'month': { const s = String(v).slice(0, 7); if (!/^\d{4}-\d{2}$/.test(s)) throw fail(400, `${c.label}: use a month`); return s; }
    case 'select': { const s = String(v).trim(); if (c.opts && !c.opts.includes(s)) throw fail(400, `${c.label}: choose from the list`); return s; }
    default: { let s = String(v).trim().slice(0, c.type === 'textarea' ? 2000 : 300); if (c.upper) s = regKey(s); return s; }
  }
}
// SELECT list giving the same JSON shape from Neon and pg: numbers as numbers, dates as 'YYYY-MM-DD'
export function selectCols(r, alias = '') {
  const a = alias ? alias + '.' : '';
  const cols = SPECS[r].cols.filter(c => c.k !== 'source').map(c => {
    if (c.type === 'num') return `${a}${c.k}::float8 AS ${c.k}`;
    if (c.type === 'date') return `to_char(${a}${c.k}, 'YYYY-MM-DD') AS ${c.k}`;
    if (c.type === 'datetime') return `to_char(${a}${c.k}, 'YYYY-MM-DD"T"HH24:MI') AS ${c.k}`;
    return `${a}${c.k}`;
  });
  return [`${a}id`, ...cols, `${a}source`, `${a}sap_key`, `${a}locked`, `to_char(${a}updated_at, 'YYYY-MM-DD HH24:MI') AS updated_at`, `${a}updated_by`].join(', ');
}
