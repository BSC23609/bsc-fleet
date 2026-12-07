// Live P/L: every figure is worked out from the module tables at the moment it is asked for.
import { getSql, loadConfig } from './_lib.js';

export const HEADS = [
  { k: 'inc_del', label: 'Customer deliveries', grp: 'income' },
  { k: 'inc_pick', label: 'Purchase pickups', grp: 'income' },
  { k: 'inc_oth', label: 'Other trip income', grp: 'income' },
  { k: 'income', label: 'Total income (amount)', total: true },
  { k: 'diesel', label: 'Diesel', grp: 'exp' },
  { k: 'drv_sal', label: 'Driver salary', grp: 'exp' },
  { k: 'drv_exp', label: 'Driver beta / expenses', grp: 'exp' },
  { k: 'toll', label: 'Toll (FASTag)', grp: 'exp' },
  { k: 'road_tax', label: 'Road tax', grp: 'exp' },
  { k: 'insurance', label: 'Insurance', grp: 'exp' },
  { k: 'pollution', label: 'Pollution (PUC)', grp: 'exp' },
  { k: 'fitness', label: 'Fitness certificate (FC)', grp: 'exp' },
  { k: 'green_tax', label: 'Green tax', grp: 'exp' },
  { k: 'other_docs', label: 'Permit & other documents', grp: 'exp' },
  { k: 'tyre', label: 'Tyres', grp: 'exp' },
  { k: 'maint', label: 'Maintenance & repairs', grp: 'exp' },
  { k: 'other_fixed', label: 'Other fixed costs', grp: 'exp' },
  { k: 'other_exp', label: 'Other expenses', grp: 'exp' },
  { k: 'unclassified', label: 'SAP postings to classify', grp: 'exp' },
  { k: 'depreciation', label: 'Depreciation', grp: 'exp' },
  { k: 'interest', label: 'Loan interest', grp: 'exp' },
  { k: 'expense', label: 'Total expenses', total: true },
  { k: 'net', label: 'Net profit / (loss)', total: true }
];
const DOC_HEAD = { 'Insurance': 'insurance', 'Road tax': 'road_tax', 'Fitness certificate (FC)': 'fitness', 'Pollution (PUC)': 'pollution', 'Green tax': 'green_tax' };
const EXP_HEADS = HEADS.filter(h => h.grp === 'exp').map(h => h.k);
const INC_HEADS = HEADS.filter(h => h.grp === 'income').map(h => h.k);

/* ---------- month helpers (months are 'YYYY-MM') ---------- */
export const monthOf = d => String(d).slice(0, 7);
const mIndex = m => { const [y, mo] = m.split('-').map(Number); return y * 12 + (mo - 1); };
const mFromIndex = i => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
const mStart = m => new Date(m + '-01T00:00:00Z');
const mEnd = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0));   // last day
const dayMs = 864e5;
export function monthsBetween(from, to) {
  const a = mIndex(from), b = mIndex(to), out = [];
  for (let i = a; i <= b && out.length < 60; i++) out.push(mFromIndex(i));
  return out;
}
const fyStartYear = m => (+m.slice(5, 7) >= 4 ? +m.slice(0, 4) : +m.slice(0, 4) - 1);

/* ---------- depreciation: WDV (companies-act style, by FY from April) or SLM ---------- */
export function depreciationFor(v, m) {
  const pv = Number(v.purchase_value) || 0, rate = (Number(v.dep_rate) || 0) / 100, res = Number(v.residual_value) || 0;
  if (!pv || !rate || !v.purchase_date) return 0;
  const pm = monthOf(v.purchase_date);
  if (mIndex(m) < mIndex(pm)) return 0;
  if ((v.dep_method || 'WDV') === 'SLM') {
    const monthly = (pv - res) * rate / 12;
    const done = (mIndex(m) - mIndex(pm)) * monthly;
    return Math.max(0, Math.min(monthly, pv - res - done));
  }
  // WDV: opening value of the financial year containing m, then rate / 12 each month of that year
  let wdv = pv;
  for (let fy = fyStartYear(pm); fy < fyStartYear(m); fy++) {
    const firstMonth = fy === fyStartYear(pm) ? mIndex(pm) : mIndex(`${fy}-04`);
    const monthsUsed = mIndex(`${fy + 1}-03`) - firstMonth + 1;
    wdv -= wdv * rate * monthsUsed / 12;
  }
  return Math.max(0, Math.min(wdv * rate / 12, wdv - res));
}

/* ---------- loan interest: reducing balance, EMI given or calculated ---------- */
export function interestFor(v, m) {
  const P = Number(v.loan_amount) || 0, r = (Number(v.loan_rate) || 0) / 1200;
  if (!P || !r || !v.loan_start) return 0;
  const start = mIndex(monthOf(v.loan_start)), n = Number(v.loan_months) || 0;
  const k = mIndex(m) - start;
  if (k < 0 || (n && k >= n)) return 0;
  let emi = Number(v.loan_emi) || 0;
  if (!emi) { if (!n) return P * r; emi = P * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1); }
  let bal = P;
  for (let i = 0; i < k; i++) { bal -= emi - bal * r; if (bal <= 0) return 0; }
  return bal * r;
}

/* ---------- spread an amount over a validity period, by days ---------- */
function spread(amount, from, to, m) {
  const a = new Date(from + 'T00:00:00Z'), b = new Date(to + 'T00:00:00Z');
  const total = Math.round((b - a) / dayMs) + 1;
  if (total <= 0) return 0;
  const s = Math.max(a, mStart(m)), e = Math.min(b, mEnd(m));
  const days = Math.round((e - s) / dayMs) + 1;
  return days > 0 ? amount * days / total : 0;
}
function docValidFrom(d) {
  if (d.issue_date) return d.issue_date;
  const e = new Date(d.expiry_date + 'T00:00:00Z');
  const back = d.doc_type === 'Pollution (PUC)' ? 6 : 12;
  const s = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth() - back, e.getUTCDate() + 1));
  return s.toISOString().slice(0, 10);
}

/**
 * P/L for months from..to (inclusive). Returns
 * { months, vehicles:[{id,reg_no,...}], heads, cell(vid, head, month), totals per vehicle, kpi per vehicle/month, notes }
 */
export async function buildPnl({ from, to, vehicleIds = null }) {
  const sql = getSql(), cfg = await loadConfig();
  const months = monthsBetween(from, to);
  const d1 = months[0] + '-01', d2 = mEnd(months[months.length - 1]).toISOString().slice(0, 10);
  let vehicles = await sql`SELECT id, reg_no, vtype, active, purchase_date::text AS purchase_date, purchase_value::float8 AS purchase_value,
      residual_value::float8 AS residual_value, dep_method, dep_rate::float8 AS dep_rate, loan_amount::float8 AS loan_amount,
      loan_rate::float8 AS loan_rate, loan_start::text AS loan_start, loan_months, loan_emi::float8 AS loan_emi FROM fl_vehicles ORDER BY active DESC, reg_no`;
  if (vehicleIds && vehicleIds.length) vehicles = vehicles.filter(v => vehicleIds.includes(v.id));
  const data = {};    // vid -> head -> month -> value
  const kpi = {};     // vid -> month -> {trips, km, mt, litres}
  const detail = {};  // vid -> head -> month -> source notes (for the drill-down)
  for (const v of vehicles) { data[v.id] = {}; kpi[v.id] = {}; detail[v.id] = {}; for (const h of HEADS) data[v.id][h.k] = {}; for (const m of months) kpi[v.id][m] = { trips: 0, km: 0, mt: 0, litres: 0, odo: 0 }; }
  const add = (vid, head, m, val, note) => {
    if (!data[vid] || !months.includes(m) || !val) return;
    data[vid][head][m] = (data[vid][head][m] || 0) + Number(val);
    if (note) { ((detail[vid][head] ||= {})[m] ||= []).push(note); }
  };

  // trips → income + activity
  for (const r of await sql`SELECT vehicle_id, to_char(trip_date, 'YYYY-MM') AS m, purpose, COUNT(*)::int AS n, COALESCE(SUM(amount_earned), 0)::float8 AS amt,
      COALESCE(SUM(distance_km), 0)::float8 AS km, COALESCE(SUM(tonnage), 0)::float8 AS mt
      FROM fl_trips WHERE trip_date BETWEEN ${d1} AND ${d2} GROUP BY 1, 2, 3`) {
    const head = r.purpose === 'Customer delivery' ? 'inc_del' : r.purpose === 'Purchase pickup' ? 'inc_pick' : 'inc_oth';
    if (head !== 'inc_pick' || cfg.pickupsInIncome) add(r.vehicle_id, head, r.m, r.amt);
    const k = kpi[r.vehicle_id]?.[r.m];
    if (k) { k.trips += r.n; k.km += r.km; k.mt += r.mt; }
  }
  // diesel
  for (const r of await sql`SELECT vehicle_id, to_char(fill_date, 'YYYY-MM') AS m, COALESCE(SUM(COALESCE(amount, litres * rate)), 0)::float8 AS amt,
      COALESCE(SUM(litres), 0)::float8 AS l, (MAX(odometer) - MIN(odometer))::float8 AS odo
      FROM fl_diesel WHERE fill_date BETWEEN ${d1} AND ${d2} GROUP BY 1, 2`) {
    add(r.vehicle_id, 'diesel', r.m, r.amt);
    const k = kpi[r.vehicle_id]?.[r.m];
    if (k) { k.litres += r.l; k.odo = r.odo || 0; }
  }
  // driver salary / beta (by the month they are for)
  const salaryBooked = new Set();
  for (const r of await sql`SELECT vehicle_id, COALESCE(period, to_char(exp_date, 'YYYY-MM')) AS m, exp_type, COALESCE(SUM(amount), 0)::float8 AS amt
      FROM fl_driver_exp WHERE COALESCE(period, to_char(exp_date, 'YYYY-MM')) BETWEEN ${months[0]} AND ${months[months.length - 1]} GROUP BY 1, 2, 3`) {
    if (r.exp_type === 'Salary') { add(r.vehicle_id, 'drv_sal', r.m, r.amt); salaryBooked.add(r.vehicle_id + '|' + r.m); }
    else add(r.vehicle_id, 'drv_exp', r.m, r.amt);
  }
  if (cfg.autoSalary) {
    const thisMonth = new Date().toISOString().slice(0, 7);
    const drivers = await sql`SELECT vehicle_id, name, monthly_salary::float8 AS s FROM fl_drivers WHERE active AND vehicle_id IS NOT NULL AND COALESCE(monthly_salary, 0) > 0`;
    for (const dr of drivers) for (const m of months)
      if (m <= thisMonth && !salaryBooked.has(dr.vehicle_id + '|' + m)) add(dr.vehicle_id, 'drv_sal', m, dr.s, `${dr.name}: standard monthly salary`);
  }
  // toll
  for (const r of await sql`SELECT vehicle_id, to_char(txn_time, 'YYYY-MM') AS m, COALESCE(SUM(amount), 0)::float8 AS amt
      FROM fl_tolls WHERE txn_time >= ${d1} AND txn_time < (${d2}::date + 1) GROUP BY 1, 2`) add(r.vehicle_id, 'toll', r.m, r.amt);
  // maintenance / tyres
  for (const r of await sql`SELECT vehicle_id, to_char(svc_date, 'YYYY-MM') AS m, category, COALESCE(SUM(amount), 0)::float8 AS amt
      FROM fl_maintenance WHERE svc_date BETWEEN ${d1} AND ${d2} GROUP BY 1, 2, 3`) add(r.vehicle_id, r.category === 'Tyre change' ? 'tyre' : 'maint', r.m, r.amt);
  // other expenses, by the P/L head chosen on each row
  const OTHER_MAP = { 'Diesel / fuel': 'diesel', 'Toll': 'toll', 'Driver': 'drv_exp', 'Repairs': 'maint', 'Unclassified (check)': 'unclassified' };
  for (const r of await sql`SELECT vehicle_id, to_char(exp_date, 'YYYY-MM') AS m, head, COALESCE(SUM(amount), 0)::float8 AS amt
      FROM fl_other_exp WHERE exp_date BETWEEN ${d1} AND ${d2} GROUP BY 1, 2, 3`) add(r.vehicle_id, OTHER_MAP[r.head] || 'other_exp', r.m, r.amt);
  // documents – spread over validity (or in the month paid)
  for (const d of await sql`SELECT vehicle_id, doc_type, doc_no, amount::float8 AS amount, issue_date::text AS issue_date, expiry_date::text AS expiry_date, source
      FROM fl_documents WHERE COALESCE(amount, 0) <> 0 AND expiry_date >= ${d1} AND (issue_date IS NULL OR issue_date <= ${d2}) OR
      (COALESCE(amount, 0) <> 0 AND issue_date BETWEEN ${d1} AND ${d2})`) {
    const head = DOC_HEAD[d.doc_type] || 'other_docs';
    const fromD = docValidFrom(d);
    for (const m of months) {
      const val = cfg.docSpread ? spread(d.amount, fromD, d.expiry_date, m) : (monthOf(fromD) === m ? d.amount : 0);
      add(d.vehicle_id, head, m, val, val ? `${d.doc_type}${d.doc_no ? ' ' + d.doc_no : ''}: ₹${Math.round(d.amount)} for ${fromD} to ${d.expiry_date}` : null);
    }
  }
  // other fixed costs
  for (const f of await sql`SELECT vehicle_id, cost_type, description, amount::float8 AS amount, frequency, start_date::text AS s, end_date::text AS e FROM fl_fixed_costs`) {
    for (const m of months) {
      if (m < monthOf(f.s) || (f.e && m > monthOf(f.e))) continue;
      const val = f.frequency === 'Month' ? f.amount : f.frequency === 'Year' ? f.amount / 12 : (monthOf(f.s) === m ? f.amount : 0);
      add(f.vehicle_id, 'other_fixed', m, val, `${f.cost_type}${f.description ? ' – ' + f.description : ''}`);
    }
  }
  // depreciation & interest from the vehicle master
  for (const v of vehicles) for (const m of months) {
    add(v.id, 'depreciation', m, depreciationFor(v, m));
    add(v.id, 'interest', m, interestFor(v, m));
  }
  // totals
  for (const v of vehicles) for (const m of months) {
    const g = (h) => data[v.id][h][m] || 0;
    const inc = INC_HEADS.reduce((a, h) => a + (h === 'inc_pick' && !cfg.pickupsInIncome ? 0 : g(h)), 0);
    const exp = EXP_HEADS.reduce((a, h) => a + g(h), 0);
    data[v.id].income[m] = inc; data[v.id].expense[m] = exp; data[v.id].net[m] = inc - exp;
    const k = kpi[v.id][m];
    if (!k.km && k.odo) k.km = k.odo;
  }
  // round
  for (const v of vehicles) for (const h of HEADS) for (const m of Object.keys(data[v.id][h.k])) data[v.id][h.k][m] = Math.round(data[v.id][h.k][m] * 100) / 100;
  return { months, vehicles, heads: HEADS, data, kpi, detail, cfg };
}
