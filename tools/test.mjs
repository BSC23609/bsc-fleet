// Backend checks against a local Postgres:  DATABASE_URL=postgres://... node tools/test.mjs   (dev server must be running on :3000)
import crypto from 'node:crypto';
const B = 'http://localhost:3000', SECRET = process.env.SAP_PUSH_SECRET, SSO = process.env.GROUP_SSO_SECRET;
let cookie = '';
const call = async (path, body, hdr = {}) => {
  const r = await fetch(B + path, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { 'Content-Type': 'application/json', cookie, ...hdr }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j, h: r.headers };
};
const push = b => call('/api/sap-push', b, { Authorization: 'Bearer ' + SECRET });
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

await call('/api/auth', { action: 'login', email: 'admin@example.com', password: 'Test@1234' });
// 1. SAP row edited by hand is not overwritten
const trip = { Key: 'TEST1', DocDate: '2026-11-15', RegNo: 'TN04AF6394', Purpose: 'Customer delivery', Customer: 'X', DocNum: '9', RouteFrom: 'BHARAT', RouteTo: 'PONNERI', MT: 5, Amount: 2500, Basis: 'Route rate', Driver: 'EALUMALAI' };
await push({ run: 'r1', section: 'trips', rows: [trip] });
let rows = (await call('/api/fleet?r=list&t=trips&q=PONNERI&from=2026-11-15&to=2026-11-15')).j.rows;
const t1 = rows.find(r => r.sap_key === 'T:TEST1');
ok(t1 && t1.amount_earned === 2500, 'SAP trip inserted');
ok(t1 && t1.driver_id, 'driver matched from SAP spelling EALUMALAI');
await push({ run: 'r2', section: 'trips', rows: [{ ...trip, Amount: 3000 }] });
rows = (await call('/api/fleet?r=list&t=trips&q=PONNERI&from=2026-11-15&to=2026-11-15')).j.rows;
ok(rows.find(r => r.id === t1.id).amount_earned === 3000, 'SAP re-send updates an unedited row');
await call('/api/fleet', { action: 'save', t: 'trips', row: { id: t1.id, distance_km: 62 } });
await push({ run: 'r3', section: 'trips', rows: [{ ...trip, Amount: 9999 }] });
rows = (await call('/api/fleet?r=list&t=trips&q=PONNERI&from=2026-11-15&to=2026-11-15')).j.rows;
const t3 = rows.find(r => r.id === t1.id);
ok(t3.amount_earned === 3000 && t3.distance_km === 62 && t3.locked, 'edited SAP row is locked, SAP does not overwrite it');
// 2. classification + period
await push({ run: 'r3', section: 'vehexp', rows: [
  { Key: 'X1', RefDate: '2026-11-10', RegNo: 'TN18BM8443', Account: '50026601', Amount: 20400, Text: 'BEING FOR DAILY BETA PAID TO DRIVER FOR THE MONTH OF OCT-2026', Vendor: 'R.KANAGARAJ' },
  { Key: 'X2', RefDate: '2026-11-12', RegNo: 'TN18BM8443', Account: '50026601', Amount: 42606.78, Text: 'BEING USE FOR COMMERCIAL VEHICLE', Vendor: 'MILLENNIUM TYRES' },
  { Key: 'X3', RefDate: '2026-11-13', RegNo: null, Account: '50026601', Amount: 4600, Text: 'BEING VEHICLE STICKER,POLLUTION RENEWAL', Vendor: 'SRI HI-TECH' },
  { Key: 'X4', RefDate: '2026-11-14', RegNo: 'TN18BM8443', Account: '50026601', Amount: 55000, Text: 'Being SCB Credit card no: Oct-Nov 2026 as per attachment', Vendor: '' }] });
const de = (await call('/api/fleet?r=list&t=driver_exp&q=OCT-2026&vehicle=4')).j.rows;
ok(de.some(r => r.period === '2026-10' && r.amount === 20400 && r.exp_type === 'Beta'), 'beta → Driver expenses, for October');
ok((await call('/api/fleet?r=list&t=maintenance&q=MILLENNIUM')).j.rows.some(r => r.category === 'Tyre change'), 'tyre bill (vendor name) → Tyre change');
ok((await call('/api/fleet?r=list&t=documents&q=POLLUTION')).j.rows.some(r => r.doc_type === 'Pollution (PUC)' && r.expiry_date === '2027-05-12'), 'pollution bill → PUC document valid 6 months (matched by account)');
ok((await call('/api/fleet?r=list&t=other_exp&q=SCB&from=2026-11-01&to=2026-11-30')).j.rows.some(r => r.head === 'Unclassified (check)'), 'credit-card statement → Unclassified (check)');
// 3. done removes SAP rows no longer sent, keeps locked rows
await push({ run: 'r4', section: 'trips', rows: [] });
const done = await push({ run: 'r4', section: 'done', window: { from: '2026-11-15', to: '2026-11-15' }, sections: ['trips'] });
rows = (await call('/api/fleet?r=list&t=trips&from=2026-11-15&to=2026-11-15')).j.rows;
ok(rows.some(r => r.id === t1.id), 'locked row survives removal of SAP records');
// 4. push secret
ok((await call('/api/sap-push', { run: 'x', section: 'trips', rows: [] }, { Authorization: 'Bearer wrong-secret-0000000' })).s === 401, 'wrong push secret refused');
// 5. hub SSO
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const tok = c => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(c); return `${h}.${p}.${crypto.createHmac('sha256', SSO).update(h + '.' + p).digest('base64url')}`; };
cookie = '';
let r = await call('/api/sso?token=' + tok({ iss: 'bsg-hub', aud: 'fleet', email: 'staff1@bharatsteels.in', name: 'Staff One', exp: Math.floor(Date.now() / 1000) + 60 }) + '&next=/%23/trips');
ok(r.s === 303 && cookie.startsWith('fleet_session='), 'hub SSO signs a new person in (account created)');
const me = (await call('/api/auth', { action: 'me' })).j.user;
ok(me && me.role === 'staff', 'SSO user starts as office staff');
cookie = '';
r = await call('/api/sso?token=' + tok({ iss: 'bsg-hub', aud: 'crm', email: 'staff1@bharatsteels.in', exp: Math.floor(Date.now() / 1000) + 60 }));
ok(r.s === 401, 'token for another app refused');
r = await call('/api/sso?token=' + tok({ iss: 'bsg-hub', aud: 'fleet', email: 'staff1@bharatsteels.in', exp: Math.floor(Date.now() / 1000) - 120 }));
ok(r.s === 401, 'expired token refused');
// 6. viewer can't edit, can't see admin
cookie = '';
await call('/api/auth', { action: 'login', email: 'admin@example.com', password: 'Test@1234' });
await call('/api/fleet', { action: 'user_save', user: { email: 'viewer@bharatsteels.in', name: 'V', role: 'viewer' } });
cookie = '';
await call('/api/auth', { action: 'login', email: 'viewer@bharatsteels.in', password: 'Bsg@1234' });
ok((await call('/api/fleet', { action: 'save', t: 'trips', row: { trip_date: '2026-11-01', vehicle_id: 1 } })).s === 403, 'viewer cannot add records');
ok((await call('/api/fleet?r=users')).s === 403, 'viewer cannot open admin');
ok((await call('/api/fleet?r=pnl&from=2026-11&to=2026-11')).s === 200, 'viewer can read the P/L');
// 7. delete guard
cookie = '';
await call('/api/auth', { action: 'login', email: 'admin@example.com', password: 'Test@1234' });
ok((await call('/api/fleet', { action: 'delete', t: 'vehicles', id: 1 })).s === 400, 'vehicle with records cannot be deleted');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
