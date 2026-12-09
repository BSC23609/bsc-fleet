/* Fleet Tracker – fleet.bharatsteels.in (single page; data from /api/fleet) */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (v, dec = 0) => (v == null || v === '' || isNaN(v)) ? '' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
const money = v => (v == null || isNaN(v)) ? '–' : (v < 0 ? '(' + inr(-v) + ')' : inr(v));
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
const thisMonth = () => today().slice(0, 7);
const shiftMonth = (m, n) => { const i = +m.slice(0, 4) * 12 + (+m.slice(5, 7) - 1) + n; return `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`; };
const monthEnd = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
const monthName = m => new Date(m + '-01T00:00:00').toLocaleString('en-IN', { month: 'short', year: 'numeric' });
const fyStart = m => (+m.slice(5, 7) >= 4 ? m.slice(0, 4) : String(+m.slice(0, 4) - 1)) + '-04';
const S = { me: null, specs: {}, vehicles: [], drivers: [], cfg: {}, sync: {}, filt: {} };

async function api(path, body) {
  const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
  const r = await fetch(path, { credentials: 'same-origin', ...opt });
  let j = {}; try { j = await r.json(); } catch { }
  if (r.status === 401 && !path.includes('/api/auth')) { showLogin(); throw new Error('Please sign in'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong (' + r.status + ')');
  return j;
}
function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms); }
function modal(html, cls = '') {
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal-bg"><div class="modal ${cls}">${html}</div></div>`;
  const bg = $('.modal-bg', root);
  bg.addEventListener('mousedown', e => { if (e.target === bg) closeModal(); });
  return $('.modal', root);
}
function closeModal() { $('#modalRoot').innerHTML = ''; }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
const canEdit = () => S.me && (S.me.role === 'admin' || S.me.role === 'staff');
const isAdmin = () => S.me && S.me.role === 'admin';
const vName = id => S.vehicles.find(v => v.id === +id)?.reg_no || '';
// TN04AF6394 -> TN 04 AF 6394, shown as a commercial (yellow) number plate
const plateText = reg => { const m = String(reg || '').match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/); return m ? [m[1], m[2], m[3], m[4]].filter(Boolean).join(' ') : String(reg || ''); };
const plate = (reg, cls = '') => reg ? `<span class="plate ${cls}">${esc(plateText(reg))}</span>` : '';
const vPlate = (id, cls = '') => { const v = S.vehicles.find(x => x.id === +id); return v ? plate(v.reg_no, cls + (v.active ? '' : ' off')) : ''; };
const dName = id => S.drivers.find(d => d.id === +id)?.name || '';
const vehOptions = (sel, all = 'All vehicles') => `<option value="">${all}</option>` + S.vehicles.map(v => `<option value="${v.id}" ${+sel === v.id ? 'selected' : ''}>${esc(v.reg_no)}${v.active ? '' : ' (inactive)'}</option>`).join('');

/* ============================== sign in ============================== */
let HUB = 'https://app.thebharatsteelgroup.com', SSO = false;
function showLogin(msg) {
  $('#shell').classList.add('hidden');
  const el = $('#login'); el.classList.remove('hidden');
  el.innerHTML = `<div class="loginwrap">
    <section class="loginart"><div><img src="/img/bsc-logo.png" alt="" style="height:34px;background:#fff;border-radius:6px;padding:3px 6px"></div>
      <div><h1>Fleet Tracker</h1><p>Trips, diesel, driver costs, documents and the profit or loss of every Bharat Steel vehicle, updated from SAP every 15 minutes.</p></div>
      <div><div class="road"><div class="plates">${['TN04AD3336', 'TN04AE3484', 'TN04AF6394', 'TN04AH1119', 'TN18BM8443', 'TN18BV5968', 'TN18CA0415'].map(r => plate(r, 'lg')).join('')}</div></div>
      <p class="small">Bharat Steel (Chennai) Pvt. Ltd.</p></div></section>
    <section class="loginbox"><img src="/img/bsc-logo.png" alt="Bharat Steel"><h2>Sign in</h2><p class="muted" style="margin:0 0 20px">Use your email or employee code.</p>
    ${msg ? `<div class="banner bad">${esc(msg)}</div>` : ''}
    <form id="lf"><div class="f"><label for="le">Email or employee code</label><input id="le" name="email" autocomplete="username" required></div>
    <div class="f"><label for="lp">Password</label><input id="lp" name="password" type="password" autocomplete="current-password" required></div>
    <div class="err" id="lerr"></div><button class="btn primary" style="width:100%;justify-content:center;margin-top:8px;padding:10px">Sign in</button></form>
    ${SSO ? `<p class="small" style="margin-top:18px">Or <a href="${esc(HUB)}">sign in through the Bharat Steel Group portal</a>.</p>` : ''}</section></div>`;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    try { await api('/api/auth', { action: 'login', email: f.get('email'), password: f.get('password') }); await boot(); }
    catch (err) { $('#lerr').textContent = err.message; }
  };
}
function changePassword(forced) {
  const m = modal(`<h2>${forced ? 'Choose your own password' : 'Change password'}</h2>
    ${forced ? '<div class="banner info">You signed in with the common starting password. Please set your own.</div>' : ''}
    <div class="f"><label>Current password</label><input type="password" id="pc"></div>
    <div class="f"><label>New password (8+ characters, letters and numbers)</label><input type="password" id="pn"></div>
    <div class="err" id="perr"></div><div class="acts">${forced ? '' : '<button class="btn sec" id="px">Cancel</button>'}<button class="btn" id="ps">Save</button></div>`);
  if (!forced) $('#px', m).onclick = closeModal;
  $('#ps', m).onclick = async () => {
    try { await api('/api/auth', { action: 'change_password', current: $('#pc', m).value, next: $('#pn', m).value }); closeModal(); toast('Password changed'); }
    catch (e) { $('#perr', m).textContent = e.message; }
  };
}

async function loadMeta() {
  const j = await api('/api/fleet?r=meta');
  Object.assign(S, { specs: j.specs, vehicles: j.vehicles, drivers: j.drivers, cfg: j.cfg, sync: j.sync, me: j.me, docTypes: j.docTypes });
  $('#nbUncl').textContent = j.unclassified || '';
  $('#nbUncl').title = j.unclassified ? j.unclassified + ' SAP postings to classify' : '';
  const st = $('#sapState'), s = j.sync || {};
  st.className = 'sapst ' + (!s.connected ? '' : s.ok && !s.stale ? 'ok' : 'bad');
  st.innerHTML = `<i></i>${!s.connected ? 'SAP not connected yet' : 'SAP updated ' + esc(s.at || '') + (s.ok ? '' : ' (failed)')}`;
  st.title = !s.connected ? 'The SAP task has not sent data yet' : s.ok ? 'Last SAP update' : s.message || '';
}
function showOffline() {
  $('#shell').classList.add('hidden');
  const el = $('#login'); el.classList.remove('hidden');
  el.innerHTML = `<div class="offline"><img src="/icons/icon-192.png" alt="" width="96" height="96"><h1>You're offline</h1>
    <p class="muted">Fleet Tracker needs the internet to load figures. Check the connection and try again.</p><button class="btn primary" id="retry">Retry</button></div>`;
  $('#retry').onclick = () => location.reload();
}
window.addEventListener('online', () => { if ($('.offline')) location.reload(); });
async function boot() {
  let me;
  try { me = await api('/api/auth', { action: 'me' }); }
  catch (e) { if (!navigator.onLine || e instanceof TypeError) return showOffline(); throw e; }
  HUB = me.hub || HUB; SSO = !!me.sso;
  if (!me.user) return showLogin();
  S.me = me.user;
  $('#login').classList.add('hidden'); $('#shell').classList.remove('hidden');
  $('#who').textContent = (me.user.name || me.user.email || me.user.emp_code) + ' (' + me.user.role + ')';
  $('#navAdmin').classList.toggle('hidden', me.user.role !== 'admin');
  await loadMeta();
  if (me.user.must_change) changePassword(true);
  route();
}
$('#logout').onclick = async () => { await api('/api/auth', { action: 'logout' }); location.hash = '#/'; showLogin(); };
$('#chpw').onclick = () => changePassword(false);

/* ============================== router ============================== */
const MODULES = ['trips', 'driver_exp', 'diesel', 'documents', 'maintenance', 'tolls', 'other_exp'];
window.addEventListener('hashchange', route);
function route() {
  if (!S.me) return;
  const r = (location.hash.replace(/^#\/?/, '').split('?')[0] || 'dash');
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.r === r));
  const main = $('#main');
  main.innerHTML = '<div class="empty">Loading…</div>';
  const go = { dash: pageDash, pnl: pagePnl, tolls: pageTolls, costs: pageCosts, masters: pageMasters, admin: pageAdmin }[r] || (MODULES.includes(r) ? () => pageModule(r) : pageDash);
  Promise.resolve(go(main)).catch(e => { main.innerHTML = `<div class="banner bad">${esc(e.message)}</div>`; });
}

/* ============================== generic module page ============================== */
function fmtCell(c, v, row) {
  if (v == null || v === '') return '';
  if (c.type === 'ref') return c.ref === 'vehicles' ? vPlate(v) : esc(dName(v));
  if (c.k === 'reg_no') return plate(v, row.active === false ? 'off' : '');
  if (c.type === 'num') return inr(v, c.k === 'litres' || c.k === 'tonnage' || c.k === 'rate' ? 2 : 0);
  if (c.type === 'bool') return v ? 'Yes' : 'No';
  if (c.type === 'datetime') return esc(String(v).replace('T', ' '));
  if (c.k === 'source') return `<span class="src ${esc(v)}">${v === 'sap' ? 'SAP' : v === 'fastag' ? 'FASTag' : esc(v)}</span>${row.locked ? ' <span class="src locked" title="Edited by hand – SAP no longer updates it">edited</span>' : ''}`;
  if (c.k === 'expiry_date' || c.k === 'license_expiry' || c.k === 'next_due_date') {
    const d = String(v), t = today(), soon = new Date(Date.now() + (S.cfg.alertDays || 30) * 864e5).toISOString().slice(0, 10);
    return d < t ? `<span class="chip bad">${esc(d)}</span>` : d <= soon ? `<span class="chip warn">${esc(d)}</span>` : esc(d);
  }
  return esc(v);
}
async function pageModule(t, main = $('#main'), opts = {}) {
  const spec = S.specs[t];
  const f = S.filt[t] ||= { vehicle: '', from: spec.dateCol && t !== 'documents' ? thisMonth() + '-01' : '', to: spec.dateCol && t !== 'documents' ? monthEnd(thisMonth()) : '', q: '' };
  if (opts.vehicle !== undefined) f.vehicle = opts.vehicle;
  const listCols = spec.cols.filter(c => c.list);
  if (t === 'vehicles') listCols.splice(listCols.findIndex(c => c.k === 'vtype') + 1, 0, { k: '_driver', label: 'Driver', type: 'text' });
  const head = opts.embedded ? `<h2 style="margin:0 0 12px;font-size:16px;font-weight:700">${esc(spec.label)}</h2>` : `<h1 class="pg">${esc(spec.label)}</h1><p class="pgsub">${moduleHelp(t)}</p>`;
  main.innerHTML = `${head}
    <div class="toolbar">
      ${spec.cols.some(c => c.k === 'vehicle_id') && t !== 'vehicles' ? `<select id="fv">${vehOptions(f.vehicle)}</select>` : ''}
      ${spec.dateCol ? `<label class="small muted">From</label><input type="date" id="ff" value="${esc(f.from)}"><label class="small muted">to</label><input type="date" id="ft" value="${esc(f.to)}">
        <div class="seg" id="qr"><button data-q="m">This month</button><button data-q="pm">Last month</button><button data-q="fy">This FY</button><button data-q="all">All</button></div>` : ''}
      <input type="search" id="fq" placeholder="Search…" value="${esc(f.q)}">
      <span class="sp"></span>
      <button class="btn sec sm" id="fx">Excel</button>
      ${canEdit() && (t === 'vehicles' || t === 'drivers') ? `<button class="btn sec" id="fsw">⇄ Swap driver</button>` : ''}
      ${canEdit() ? `<button class="btn primary" id="fa">+ Add</button>` : ''}
    </div>
    <div id="tb"><div class="empty">Loading…</div></div>`;
  const load = async () => {
    const p = new URLSearchParams({ r: 'list', t });
    for (const k of ['vehicle', 'from', 'to', 'q']) if (f[k]) p.set(k, f[k]);
    const { rows } = await api('/api/fleet?' + p);
    S.lastRows = rows;
    if (t === 'vehicles') rows.forEach(r => { r._driver = S.drivers.filter(d => d.vehicle_id === r.id && d.active).map(d => d.name).join(', '); });
    const nums = listCols.filter(c => c.type === 'num' && !['rate', 'odometer', 'capacity_mt', 'monthly_salary'].includes(c.k));
    $('#tb', main).innerHTML = !rows.length ? `<div class="card empty">Nothing here for this filter${canEdit() ? ' – use + Add' : ''}.</div>` :
      `<div class="tw"><table><thead><tr>${listCols.map(c => `<th class="${c.type === 'num' ? 'n' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
       <tbody>${rows.map(r => `<tr class="click" data-id="${r.id}">${listCols.map(c => `<td class="${c.type === 'num' ? 'n' : ''} ${c.type === 'date' || c.type === 'datetime' || c.type === 'month' ? 'nowrap' : ''}">${fmtCell(c, r[c.k], r)}</td>`).join('')}</tr>`).join('')}</tbody>
       ${nums.length ? `<tfoot><tr>${listCols.map((c, i) => `<td class="${c.type === 'num' ? 'n' : ''}">${i === 0 ? rows.length + ' rows' : nums.includes(c) ? inr(rows.reduce((a, r) => a + (+r[c.k] || 0), 0), c.k === 'litres' || c.k === 'tonnage' ? 2 : 0) : ''}</td>`).join('')}</tr></tfoot>` : ''}
       </table></div>`;
    $$('tr.click', main).forEach(tr => tr.onclick = () => editRow(t, rows.find(r => r.id === +tr.dataset.id), load));
  };
  const fv = $('#fv', main); if (fv) fv.onchange = () => { f.vehicle = fv.value; load(); };
  const ff = $('#ff', main), ft = $('#ft', main);
  if (ff) { ff.onchange = () => { f.from = ff.value; load(); }; ft.onchange = () => { f.to = ft.value; load(); }; }
  $$('#qr button', main).forEach(b => b.onclick = () => {
    const m = thisMonth();
    [f.from, f.to] = b.dataset.q === 'm' ? [m + '-01', monthEnd(m)] : b.dataset.q === 'pm' ? [shiftMonth(m, -1) + '-01', monthEnd(shiftMonth(m, -1))] : b.dataset.q === 'fy' ? [fyStart(m) + '-01', today()] : ['', ''];
    ff.value = f.from; ft.value = f.to; load();
  });
  let qt; $('#fq', main).oninput = e => { clearTimeout(qt); qt = setTimeout(() => { f.q = e.target.value; load(); }, 300); };
  $('#fx', main).onclick = () => exportRows(spec.label, listCols, S.lastRows || []);
  const fsw = $('#fsw', main); if (fsw) fsw.onclick = () => swapDriver(load);
  const fa = $('#fa', main); if (fa) fa.onclick = () => editRow(t, f.vehicle ? { vehicle_id: +f.vehicle } : {}, load);
  await load();
}
function moduleHelp(t) {
  return {
    trips: 'Every trip with the amount it earned. Deliveries on SAP sales invoices come in automatically every 15 minutes (amount = freight billed, else transporter rate × MT, else route rate × MT). Add distance and driver here.',
    driver_exp: 'Driver salary, beta and advances. Driver beta booked in SAP to each vehicle\'s expense account comes in automatically. Months with no salary entry use the driver\'s monthly salary.',
    diesel: 'Every diesel fill. Add the odometer reading to get kilometres per litre.',
    documents: 'Insurance, road tax, FC, PUC, green tax and permits with expiry dates. The amount is spread over the validity period in the P/L. Red = expired, amber = expiring soon.',
    maintenance: 'Service, repairs, spares and tyre changes. SAP postings to each vehicle\'s expense account come in automatically.',
    other_exp: 'Anything else charged to a vehicle. SAP postings the app could not place arrive as "Unclassified (check)" – open each one and choose its P/L head.'
  }[t] || '';
}
function exportRows(name, cols, rows) {
  if (!window.XLSX) return toast('Excel library still loading – try again');
  const data = [cols.map(c => c.label), ...rows.map(r => cols.map(c => c.type === 'ref' ? (c.ref === 'vehicles' ? vName(r[c.k]) : dName(r[c.k])) : c.type === 'num' ? (r[c.k] == null ? '' : +r[c.k]) : (r[c.k] ?? '')))];
  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = cols.map(c => ({ wch: Math.max(10, c.label.length + 2) }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 30));
  XLSX.writeFile(wb, `${name.replace(/[^\w ]/g, '')} ${today()}.xlsx`);
}

/* ============================== add / edit form ============================== */
function inputFor(c, v) {
  const val = v ?? (c.def !== undefined ? c.def : '');
  const req = c.req ? 'required' : '';
  if (c.type === 'textarea') return `<textarea name="${c.k}">${esc(val)}</textarea>`;
  if (c.type === 'bool') return `<label style="font-weight:500;color:var(--ink)"><input type="checkbox" name="${c.k}" ${val ? 'checked' : ''}> ${esc(c.label)}</label>`;
  if (c.type === 'select') return `<select name="${c.k}" ${req}><option value=""></option>${c.opts.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  if (c.type === 'ref') {
    const list = c.ref === 'vehicles' ? S.vehicles.map(x => [x.id, x.reg_no, x.active]) : S.drivers.map(x => [x.id, x.name, x.active]);
    return `<select name="${c.k}" ${req}><option value=""></option>${list.filter(([id, , a]) => a || +val === id).map(([id, n]) => `<option value="${id}" ${+val === id ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  }
  const type = { num: 'number', int: 'number', date: 'date', datetime: 'datetime-local', month: 'month' }[c.type] || 'text';
  return `<input name="${c.k}" type="${type}" ${c.type === 'num' ? 'step="any"' : ''} value="${esc(val)}" ${req} ${c.ro ? 'readonly' : ''}>`;
}
function editRow(t, row = {}, after, { title, groups } = {}) {
  const spec = S.specs[t];
  const isNew = !row.id;
  const ro = !canEdit();
  let lastGroup = null;
  const cols = spec.cols.filter(c => (c.k !== 'source') && c.form !== false && (!c.ro || row[c.k]) && (!groups || groups.includes(c.group || '')));
  const fields = cols.map(c => {
    let g = '';
    if ((c.group || null) !== lastGroup) { lastGroup = c.group || null; if (c.group) g = `<div class="grp-h">${esc(c.group)}</div>`; }
    const wide = c.type === 'textarea' || c.k === 'description' || c.k === 'basis' ? 'style="grid-column:1/-1"' : '';
    return g + `<div class="f" ${wide}>${c.type === 'bool' ? '' : `<label>${esc(c.label)}${c.req ? ' <span class="req">*</span>' : ''}</label>`}${inputFor(c, row[c.k])}${c.help ? `<div class="help">${esc(c.help)}</div>` : ''}</div>`;
  }).join('');
  const m = modal(`<h2>${esc(title || (isNew ? 'Add – ' : 'Edit – ') + spec.label.replace(/s$/, ''))}</h2>
    ${row.source === 'sap' ? `<div class="banner info">This record came from SAP${row.sap_key ? ' (' + esc(row.sap_key) + ')' : ''}. ${row.locked ? 'It has been edited here, so SAP no longer updates it.' : 'If you change it, SAP will stop updating it.'}</div>` : ''}
    ${row.source === 'fastag' ? '<div class="banner info">Imported from a FASTag statement.</div>' : ''}
    <form id="ef"><div class="fg">${fields}</div></form>
    <div class="err" id="eerr"></div>
    <div class="acts">${!isNew && canEdit() ? '<button class="btn danger" id="edel">Delete</button>' : ''}<span class="sp"></span>
      ${row.updated_at ? `<span class="small muted">Last change ${esc(row.updated_at)}${row.updated_by ? ' by ' + esc(row.updated_by) : ''}</span>` : ''}
      <button class="btn sec" id="ex">Close</button>${ro ? '' : '<button class="btn" id="es">Save</button>'}</div>`, 'wide');
  if (ro) $$('input,select,textarea', m).forEach(i => i.disabled = true);
  // driver follows vehicle when the driver is still blank
  const vs = $('[name=vehicle_id]', m), ds = $('[name=driver_id]', m);
  if (vs && ds && t !== 'drivers') vs.addEventListener('change', () => { if (!ds.value) { const d = S.drivers.find(x => x.vehicle_id === +vs.value && x.active); if (d) ds.value = d.id; } });
  if (isNew && vs && ds && vs.value && !ds.value) { const d = S.drivers.find(x => x.vehicle_id === +vs.value && x.active); if (d) ds.value = d.id; }
  $('#ex', m).onclick = closeModal;
  const del = $('#edel', m);
  if (del) del.onclick = async () => {
    if (!confirm('Delete this record?')) return;
    try { await api('/api/fleet', { action: 'delete', t, id: row.id }); closeModal(); toast('Deleted'); if (t === 'vehicles' || t === 'drivers') await loadMeta(); after && after(); }
    catch (e) { $('#eerr', m).textContent = e.message; }
  };
  const save = $('#es', m);
  if (save) save.onclick = async () => {
    const out = { id: row.id };
    for (const c of cols) {
      if (c.ro) continue;
      const el = $(`[name="${c.k}"]`, m); if (!el) continue;
      out[c.k] = c.type === 'bool' ? el.checked : el.value;
    }
    save.disabled = true;
    try { await api('/api/fleet', { action: 'save', t, row: out }); closeModal(); toast('Saved'); if (t === 'vehicles' || t === 'drivers') await loadMeta(); after && after(); }
    catch (e) { $('#eerr', m).textContent = e.message; save.disabled = false; }
  };
}

/* ============================== swap driver ============================== */
function swapDriver(after) {
  const vs = S.vehicles.filter(v => v.active), ds = S.drivers.filter(d => d.active);
  const reg = id => S.vehicles.find(v => v.id === +id)?.reg_no;
  const on = vid => ds.filter(d => d.vehicle_id === +vid);
  const m = modal(`<h2>Swap driver</h2>
    <form id="sf"><div class="fg">
      <div class="f"><label>Vehicle <span class="req">*</span></label><select name="vehicle_id"><option value=""></option>${vs.map(v => `<option value="${v.id}">${esc(plateText(v.reg_no))}</option>`).join('')}</select><div class="help" id="snow"></div></div>
      <div class="f"><label>New driver <span class="req">*</span></label><select name="driver_id"><option value=""></option>${ds.map(d => `<option value="${d.id}">${esc(d.name)} – ${d.vehicle_id && reg(d.vehicle_id) ? 'now on ' + esc(plateText(reg(d.vehicle_id))) : 'no vehicle'}</option>`).join('')}</select></div>
    </div></form>
    <div class="banner info" id="sprev" style="display:none"></div>
    <p class="small muted">Only the regular driver changes. Trips and expenses already entered keep the driver they have.</p>
    <div class="err" id="serr"></div>
    <div class="acts"><span class="sp"></span><button class="btn sec" id="sx">Close</button><button class="btn" id="ss">Swap</button></div>`);
  const sv = $('[name=vehicle_id]', m), sd = $('[name=driver_id]', m), prev = $('#sprev', m);
  const show = () => {
    const cur = on(sv.value);
    $('#snow', m).textContent = sv.value ? 'Now: ' + (cur.map(d => d.name).join(', ') || 'no driver') : '';
    const d = ds.find(x => x.id === +sd.value);
    if (!sv.value || !d) { prev.style.display = 'none'; return; }
    if (d.vehicle_id === +sv.value) { prev.style.display = ''; prev.textContent = `${d.name} already drives this vehicle.`; return; }
    const lines = [`${d.name} moves to ${plateText(reg(sv.value))}.`];
    for (const o of cur.filter(o => o.id !== d.id)) lines.push(d.vehicle_id && reg(d.vehicle_id) ? `${o.name} moves to ${plateText(reg(d.vehicle_id))}.` : `${o.name} will have no vehicle.`);
    prev.style.display = ''; prev.textContent = lines.join(' ');
  };
  sv.onchange = sd.onchange = show;
  $('#sx', m).onclick = closeModal;
  $('#ss', m).onclick = async () => {
    if (!sv.value || !sd.value) { $('#serr', m).textContent = 'Pick a vehicle and a driver'; return; }
    $('#ss', m).disabled = true;
    try { await api('/api/fleet', { action: 'swap_driver', vehicle_id: +sv.value, driver_id: +sd.value }); closeModal(); toast('Driver swapped'); await loadMeta(); after && after(); }
    catch (e) { $('#serr', m).textContent = e.message; $('#ss', m).disabled = false; }
  };
}

/* ============================== dashboard ============================== */
async function pageDash(main) {
  const m = S.filt.dashMonth || thisMonth();
  const j = await api('/api/fleet?r=dash&month=' + m);
  const P = j.pnl, sum = h => P.vehicles.reduce((a, v) => a + (P.data[v.id][h][m] || 0), 0);
  const ytd = h => j.ytd.vehicles.reduce((a, v) => a + j.ytd.months.reduce((b, mm) => b + (j.ytd.data[v.id][h][mm] || 0), 0), 0);
  const k = P.vehicles.reduce((a, v) => { const x = P.kpi[v.id][m]; a.trips += x.trips; a.km += x.km; a.mt += x.mt; a.l += x.litres; return a; }, { trips: 0, km: 0, mt: 0, l: 0 });
  const inc = sum('income'), exp = sum('expense'), net = inc - exp, ytdNet = ytd('net');
  const al = j.alerts;
  $('#nbDocs').textContent = al.filter(a => a.kind === 'doc').length || '';
  const alertsFor = reg => al.filter(a => a.reg_no === reg && a.level !== 'info').length;
  const tiles = P.vehicles.filter(v => v.active).map(v => {
    const i = P.data[v.id].income[m] || 0, e = P.data[v.id].expense[m] || 0, n = i - e, kp = P.kpi[v.id][m];
    const tot = Math.max(1, i + e), na = alertsFor(v.reg_no);
    return `<a class="truck" href="#/pnl" data-v="${v.id}">
      <div class="top">${plate(v.reg_no)}<span class="t">${esc(v.vtype || '')}</span>${na ? `<span class="chip warn al" title="Documents or service due">${na} due</span>` : ''}</div>
      <div class="net ${n < 0 ? 'loss' : ''}">${n < 0 ? '–' : ''}₹${inr(Math.abs(n))}</div>
      <div class="cap">${n < 0 ? 'Loss' : 'Profit'} in ${monthName(m)}</div>
      <div class="split" title="Income ₹${inr(i)} / expenses ₹${inr(e)}"><span class="i" style="width:${i / tot * 100}%"></span><span class="e" style="width:${e / tot * 100}%"></span></div>
      <div class="facts"><span>In <b>₹${inr(i)}</b></span><span>Out <b>₹${inr(e)}</b></span><span><b>${kp.trips}</b> trips</span></div></a>`;
  }).join('');
  main.innerHTML = `<div class="ph"><div><h1 class="pg">Fleet in ${monthName(m)}</h1><p class="pgsub">Click a vehicle for its full P/L.</p></div><span class="sp"></span>
      <div class="stepper"><button id="pm" aria-label="Previous month">‹</button><input type="month" id="dm" value="${m}" aria-label="Month"><button id="nm" aria-label="Next month">›</button></div></div>
    ${!j.sync.connected ? '<div class="banner warn">SAP is not connected yet. Trips and SAP expenses appear once the scheduled task on the SAP server runs (Admin → SAP sync).</div>' : j.sync.stale || !j.sync.ok ? `<div class="banner bad">SAP data is not current: last update ${esc(j.sync.at)}${j.sync.ok ? '' : ' failed: ' + esc(j.sync.message)}.</div>` : ''}
    <div class="ledger">
      <div><div class="l">Income</div><div class="v">₹${inr(inc)}</div><div class="s">₹${inr(ytd('income'))} this financial year</div></div>
      <div><div class="l">Expenses</div><div class="v">₹${inr(exp)}</div><div class="s">₹${inr(ytd('expense'))} this financial year</div></div>
      <div class="net ${net < 0 ? 'loss' : ''}"><div class="l">${net < 0 ? 'Net loss' : 'Net profit'}</div><div class="v">${net < 0 ? '–' : ''}₹${inr(Math.abs(net))}</div><div class="s">${ytdNet < 0 ? '–' : ''}₹${inr(Math.abs(ytdNet))} this financial year</div></div>
      <div class="mini"><span>Trips</span><b>${k.trips}</b><span>Tonnes carried</span><b>${inr(k.mt, 1)}</b><span>Kilometres</span><b>${k.km ? inr(k.km) : '–'}</b><span>Diesel</span><b>${k.l ? inr(k.l) + ' L' : '–'}</b></div>
    </div>
    <div class="fleet">${tiles || '<div class="card empty">No active vehicles. Add them under Vehicles &amp; drivers.</div>'}</div>
    <div class="row">
      <div class="card" style="flex:1 1 100%"><h2>Net profit, last 6 months</h2><div class="tw flat">${trendTable(j.trend)}</div></div>
      <div class="card" style="flex:1 1 100%"><h2>Needs attention<span class="sp"></span><small>documents, licences, service</small></h2>
        ${al.length ? `<ul class="alerts">${al.slice(0, 40).map(a => `<li>${a.kind === 'licence' ? `<b>${esc(a.reg_no)}</b>` : plate(a.reg_no)}<span><i class="flag ${a.level}"></i>${esc(a.text)}${a.est ? ' <span class="small muted">(dates estimated from SAP)</span>' : ''}</span><span class="when">${a.level === 'bad' ? 'Overdue' : a.level === 'warn' ? 'Due soon' : 'Not entered'}</span></li>`).join('')}</ul>` : '<div class="empty">Nothing due. All documents and services are up to date.</div>'}</div>
    </div>
    <p class="small muted">FASTag statements uploaded up to ${j.lastToll ? esc(j.lastToll) : '(none yet)'}. <a href="#/tolls">Upload a statement</a></p>`;
  $('#dm', main).onchange = e => { S.filt.dashMonth = e.target.value; pageDash(main); };
  $('#pm', main).onclick = () => { S.filt.dashMonth = shiftMonth(m, -1); pageDash(main); };
  $('#nm', main).onclick = () => { S.filt.dashMonth = shiftMonth(m, 1); pageDash(main); };
  $$('.truck', main).forEach(a => a.onclick = () => { S.filt.pnl = { from: m, to: m, vehicle: a.dataset.v, mode: 'months' }; });
}
function trendTable(T) {
  const vs = T.vehicles.filter(v => v.active);
  return `<table><thead><tr><th>Vehicle</th>${T.months.map(m => `<th class="n">${monthName(m)}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>
    ${vs.map(v => { const vals = T.months.map(m => T.data[v.id].net[m] || 0); return `<tr><td>${plate(v.reg_no)}</td>${vals.map(x => `<td class="n" style="color:${x < 0 ? 'var(--bad)' : ''}">${money(x)}</td>`).join('')}<td class="n b">${money(vals.reduce((a, b) => a + b, 0))}</td></tr>`; }).join('')}
    </tbody><tfoot><tr><td>All vehicles</td>${T.months.map(m => `<td class="n">${money(vs.reduce((a, v) => a + (T.data[v.id].net[m] || 0), 0))}</td>`).join('')}<td class="n">${money(vs.reduce((a, v) => a + T.months.reduce((b, m) => b + (T.data[v.id].net[m] || 0), 0), 0))}</td></tr></tfoot></table>`;
}

/* ============================== P/L ============================== */
async function pagePnl(main) {
  const f = S.filt.pnl ||= { from: thisMonth(), to: thisMonth(), vehicle: '', mode: 'vehicles' };
  main.innerHTML = `<h1 class="pg">P/L statement</h1><p class="pgsub">Worked out live from every module. Yearly documents are spread over their validity; depreciation and loan interest come from each vehicle's details. Click a figure to see where it comes from.</p>
    <div class="toolbar"><label class="small muted">From</label><input type="month" id="pf" value="${f.from}"><label class="small muted">to</label><input type="month" id="pt" value="${f.to}">
      <div class="seg" id="pq"><button data-q="m">This month</button><button data-q="pm">Last month</button><button data-q="fy">This FY</button></div>
      <select id="pv">${vehOptions(f.vehicle)}</select>
      <div class="seg" id="pmode"><button data-m="vehicles" class="${f.mode === 'vehicles' ? 'on' : ''}">Vehicles side by side</button><button data-m="months" class="${f.mode === 'months' ? 'on' : ''}">Month by month</button></div>
      <span class="sp"></span><button class="btn sec sm" id="px">Excel</button></div><div id="pb"><div class="empty">Working it out…</div></div>`;
  const load = async () => {
    const p = new URLSearchParams({ r: 'pnl', from: f.from, to: f.to }); if (f.vehicle) p.set('vehicle', f.vehicle);
    const P = await api('/api/fleet?' + p);
    S.lastPnl = P;
    $('#pb', main).innerHTML = pnlTable(P, f.mode) + pnlKpis(P);
    $$('#pb td.drill', main).forEach(td => td.onclick = () => drill(P, td.dataset.v, td.dataset.h, td.dataset.m));
  };
  $('#pf', main).onchange = e => { f.from = e.target.value; if (f.to < f.from) f.to = f.from; load(); };
  $('#pt', main).onchange = e => { f.to = e.target.value; if (f.to < f.from) f.from = f.to; load(); };
  $$('#pq button', main).forEach(b => b.onclick = () => { const m = thisMonth(); [f.from, f.to] = b.dataset.q === 'm' ? [m, m] : b.dataset.q === 'pm' ? [shiftMonth(m, -1), shiftMonth(m, -1)] : [fyStart(m), m]; $('#pf', main).value = f.from; $('#pt', main).value = f.to; load(); });
  $('#pv', main).onchange = e => { f.vehicle = e.target.value; load(); };
  $$('#pmode button', main).forEach(b => b.onclick = () => { f.mode = b.dataset.m; $$('#pmode button', main).forEach(x => x.classList.toggle('on', x === b)); load(); });
  $('#px', main).onclick = () => exportPnl(S.lastPnl, f.mode);
  await load();
}
function pnlMatrix(P, mode) {
  // columns: one per vehicle (+ total) summed over the months, or one per month (+ total) summed over the vehicles shown
  const vs = P.vehicles.filter(v => v.active || P.months.some(m => P.data[v.id].income[m] || P.data[v.id].expense[m]));
  const cols = mode === 'months' ? P.months.map(m => ({ key: m, label: monthName(m), vids: vs.map(v => v.id), ms: [m] }))
    : vs.map(v => ({ key: v.id, label: v.reg_no, plate: true, vids: [v.id], ms: P.months }));
  cols.push({ key: 'total', label: 'Total', vids: vs.map(v => v.id), ms: P.months, total: true });
  const val = (col, h) => col.vids.reduce((a, vid) => a + col.ms.reduce((b, m) => b + (P.data[vid][h][m] || 0), 0), 0);
  return { cols, val, vs };
}
function pnlTable(P, mode) {
  const { cols, val } = pnlMatrix(P, mode);
  const row = h => {
    const cls = h.k === 'net' ? 'net' : h.total ? 'tot' : '';
    return `<tr class="${cls}"><td class="first">${esc(h.label)}</td>${cols.map(c => {
      const x = val(c, h.k);
      const can = !h.total && !c.total && x;
      const dv = mode === 'months' ? (P.vehicles.length === 1 ? P.vehicles[0].id : '') : c.key, dm = mode === 'months' ? c.key : '';
      return `<td class="n ${x < 0 ? 'neg' : ''} ${can ? 'drill' : ''}" data-v="${dv}" data-h="${h.k}" data-m="${dm}">${x ? money(x) : '–'}</td>`;
    }).join('')}</tr>`;
  };
  const inc = P.heads.filter(h => h.grp === 'income' || h.k === 'income'), exp = P.heads.filter(h => h.grp === 'exp' || h.k === 'expense');
  return `<div class="card"><div class="tw flat"><table class="pl"><thead><tr><th>${P.months.length > 1 ? monthName(P.months[0]) + ' – ' + monthName(P.months[P.months.length - 1]) : monthName(P.months[0])}</th>${cols.map(c => `<th class="n">${c.plate ? plate(c.label) : esc(c.label)}</th>`).join('')}</tr></thead><tbody>
    <tr class="grp"><td colspan="${cols.length + 1}">Income</td></tr>${inc.map(row).join('')}
    <tr class="grp"><td colspan="${cols.length + 1}">Expenses</td></tr>${exp.map(row).join('')}
    ${row(P.heads.find(h => h.k === 'net'))}</tbody></table></div>
    ${P.cfg.pickupsInIncome ? '' : '<p class="small muted">Purchase pickups are not counted as income (Admin → Settings).</p>'}</div>`;
}
function pnlKpis(P) {
  const vs = P.vehicles.filter(v => v.active);
  const t = v => P.months.reduce((a, m) => { const k = P.kpi[v.id][m]; a.trips += k.trips; a.km += k.km; a.mt += k.mt; a.l += k.litres; return a; }, { trips: 0, km: 0, mt: 0, l: 0 });
  const sumH = (v, h) => P.months.reduce((a, m) => a + (P.data[v.id][h][m] || 0), 0);
  return `<div class="card"><h2>Running figures</h2><div class="tw flat"><table><thead><tr><th>Vehicle</th><th class="n">Trips</th><th class="n">MT carried</th><th class="n">Km</th><th class="n">Diesel (L)</th><th class="n">Km / litre</th><th class="n">Income / km</th><th class="n">Cost / km</th><th class="n">Income / MT</th></tr></thead><tbody>
    ${vs.map(v => { const k = t(v), inc = sumH(v, 'income'), exp = sumH(v, 'expense'); return `<tr><td>${plate(v.reg_no)}</td><td class="n">${k.trips}</td><td class="n">${inr(k.mt, 1)}</td><td class="n">${inr(k.km)}</td><td class="n">${inr(k.l)}</td><td class="n">${k.l && k.km ? inr(k.km / k.l, 2) : '–'}</td><td class="n">${k.km ? inr(inc / k.km, 1) : '–'}</td><td class="n">${k.km ? inr(exp / k.km, 1) : '–'}</td><td class="n">${k.mt ? inr(inc / k.mt) : '–'}</td></tr>`; }).join('')}
    </tbody></table></div><p class="small muted">Km comes from trip distances (or diesel odometer readings when trips have no distance).</p></div>`;
}
const HEAD_MODULE = { inc_del: 'trips', inc_pick: 'trips', inc_oth: 'trips', diesel: 'diesel', drv_sal: 'driver_exp', drv_exp: 'driver_exp', toll: 'tolls', road_tax: 'documents', insurance: 'documents', pollution: 'documents', fitness: 'documents', green_tax: 'documents', other_docs: 'documents', tyre: 'maintenance', maint: 'maintenance', other_exp: 'other_exp', unclassified: 'other_exp', other_fixed: 'costs', depreciation: 'costs', interest: 'costs' };
function drill(P, vid, h, m) {
  const head = P.heads.find(x => x.k === h);
  const vids = vid ? [+vid] : P.vehicles.map(v => v.id), ms = m ? [m] : P.months;
  const notes = [];
  for (const v of vids) for (const mm of ms) for (const n of (P.detail[v]?.[h]?.[mm] || [])) notes.push(`${vName(v)} · ${monthName(mm)}: ${n}`);
  const mod = HEAD_MODULE[h];
  const total = vids.reduce((a, v) => a + ms.reduce((b, mm) => b + (P.data[v][h][mm] || 0), 0), 0);
  const mm = modal(`<h2>${esc(head.label)} – ₹${inr(total)}</h2>
    <p class="muted">${vids.length === 1 ? vPlate(vids[0]) : 'All vehicles'}&nbsp; ${ms.length === 1 ? monthName(ms[0]) : monthName(ms[0]) + ' – ' + monthName(ms[ms.length - 1])}</p>
    ${h === 'depreciation' ? '<p>Worked out from the purchase value, method and rate on the vehicle (Fixed costs page).</p>' : h === 'interest' ? '<p>Worked out from the loan amount, rate, first EMI month and tenure on the vehicle (Fixed costs page).</p>' : ''}
    ${notes.length ? `<ul>${notes.slice(0, 50).map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <div class="acts"><button class="btn sec" id="dx">Close</button>${mod && mod !== 'costs' ? '<button class="btn" id="dg">Open the records</button>' : mod === 'costs' ? '<button class="btn" id="dg">Open fixed costs</button>' : ''}</div>`);
  $('#dx', mm).onclick = closeModal;
  const g = $('#dg', mm);
  if (g) g.onclick = () => {
    closeModal();
    if (mod !== 'costs') {
      const fm = ms[0], tm = ms[ms.length - 1];
      S.filt[mod] = { vehicle: vids.length === 1 ? String(vids[0]) : '', from: mod === 'documents' ? '' : fm + '-01', to: mod === 'documents' ? '' : monthEnd(tm), q: h === 'unclassified' ? 'Unclassified' : '' };
    }
    location.hash = '#/' + mod;
  };
}
function exportPnl(P, mode) {
  if (!P || !window.XLSX) return;
  const { cols, val } = pnlMatrix(P, mode);
  const aoa = [['PROFIT & LOSS OF TRANSPORTATION VEHICLES'], [P.months.length > 1 ? monthName(P.months[0]) + ' – ' + monthName(P.months[P.months.length - 1]) : monthName(P.months[0])], [],
    ['PARTICULARS', ...cols.map(c => c.label)]];
  for (const h of P.heads) aoa.push([h.label, ...cols.map(c => Math.round(val(c, h.k) * 100) / 100)]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 32 }, ...cols.map(() => ({ wch: 14 }))];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'P&L');
  XLSX.writeFile(wb, `Vehicle PL ${P.months[0]}${P.months.length > 1 ? ' to ' + P.months[P.months.length - 1] : ''}.xlsx`);
}

/* ============================== FASTag / tolls ============================== */
async function pageTolls(main) {
  main.innerHTML = `<h1 class="pg">Toll (FASTag)</h1><p class="pgsub">Upload the FASTag statement (Excel or CSV) from your bank's FASTag portal. The app picks out the toll debits, matches each one to a vehicle (by vehicle number, tag ID, or the vehicle you choose) and skips anything already uploaded.</p>
    ${canEdit() ? `<div class="card"><h2>Upload a statement</h2><div class="drop" id="drop">Drop the FASTag statement here or <b>click to choose</b> (.xlsx, .xls, .csv)<input type="file" id="ffile" accept=".xlsx,.xls,.csv" hidden></div><div id="fmap"></div></div>` : ''}
    <div class="card"><h2>Toll per vehicle per month<span class="sp"></span><small>this financial year</small></h2><div id="tsum"><div class="empty">Loading…</div></div></div>
    <div class="card"><h2>Uploads</h2><div id="tup"></div></div>
    <div class="card" id="tlist"></div>`;
  const loadSum = async () => {
    const j = await api('/api/fleet?r=tolls_summary');
    const months = [...new Set(j.byMonth.map(r => r.m))].sort(), regs = [...new Set(j.byMonth.map(r => r.reg_no))].sort();
    const g = (reg, m) => j.byMonth.find(r => r.reg_no === reg && r.m === m);
    $('#tsum', main).innerHTML = !months.length ? '<div class="empty">No toll transactions yet.</div>' : `<div class="tw flat"><table><thead><tr><th>Vehicle</th>${months.map(m => `<th class="n">${monthName(m)}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>
      ${regs.map(reg => `<tr><td>${plate(reg)}</td>${months.map(m => { const x = g(reg, m); return `<td class="n" title="${x ? x.n + ' crossings' : ''}">${x ? inr(x.amt) : '–'}</td>`; }).join('')}<td class="n b">${inr(j.byMonth.filter(r => r.reg_no === reg).reduce((a, r) => a + r.amt, 0))}</td></tr>`).join('')}
      </tbody><tfoot><tr><td>Total</td>${months.map(m => `<td class="n">${inr(j.byMonth.filter(r => r.m === m).reduce((a, r) => a + r.amt, 0))}</td>`).join('')}<td class="n">${inr(j.byMonth.reduce((a, r) => a + r.amt, 0))}</td></tr></tfoot></table></div>`;
    $('#tup', main).innerHTML = !j.uploads.length ? '<div class="muted">None yet.</div>' : `<div class="tw flat"><table><thead><tr><th>When</th><th>File</th><th>By</th><th>Period</th><th class="n">Rows</th><th class="n">Added</th><th class="n">Already there</th><th class="n">Skipped</th></tr></thead><tbody>
      ${j.uploads.map(u => `<tr><td>${esc(u.at)}</td><td>${esc(u.file_name)}</td><td>${esc(u.who)}</td><td>${esc(u.from_date || '')} – ${esc(u.to_date || '')}</td><td class="n">${u.rows_in}</td><td class="n">${u.added}</td><td class="n">${u.duplicates}</td><td class="n">${u.skipped}</td></tr>`).join('')}</tbody></table></div>`;
  };
  if (canEdit()) {
    const drop = $('#drop', main), inp = $('#ffile', main);
    drop.onclick = () => inp.click();
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('on'); };
    drop.ondragleave = () => drop.classList.remove('on');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('on'); if (e.dataTransfer.files[0]) readFastag(e.dataTransfer.files[0], main, loadSum); };
    inp.onchange = () => { if (inp.files[0]) readFastag(inp.files[0], main, loadSum); inp.value = ''; };
  }
  await loadSum();
  await pageModule('tolls', $('#tlist', main), { embedded: true });
}
// Indian statements write dates day-first: 05-11-2026 14:32:10, 05/11/2026, 05-Nov-2026 …
function parseWhen(v, timeV) {
  if (v == null || v === '') return null;
  let d = null;
  if (v instanceof Date) d = new Date(v.getTime() - v.getTimezoneOffset() * 60000);
  else if (typeof v === 'number') d = new Date(Math.round((v - 25569) * 864e5));
  else {
    const s = String(v).trim();
    let m = s.match(/^(\d{1,2})[\/\-. ](\d{1,2}|[A-Za-z]{3,9})[\/\-. ](\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
    if (m) {
      const mon = isNaN(m[2]) ? ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].slice(0, 3).toLowerCase()) + 1 : +m[2];
      let y = +m[3]; if (y < 100) y += 2000;
      let hh = +(m[4] || 0); if (m[7]) { if (/pm/i.test(m[7]) && hh < 12) hh += 12; if (/am/i.test(m[7]) && hh === 12) hh = 0; }
      d = new Date(Date.UTC(y, mon - 1, +m[1], hh, +(m[5] || 0), +(m[6] || 0)));
    } else if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/))) d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
  }
  if (!d || isNaN(d)) return null;
  if (timeV != null && timeV !== '' && d.getUTCHours() === 0 && d.getUTCMinutes() === 0) {
    const t = String(timeV instanceof Date ? timeV.toISOString().slice(11, 19) : typeof timeV === 'number' ? new Date(Math.round(timeV * 864e5)).toISOString().slice(11, 19) : timeV).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (t) d.setUTCHours(+t[1], +t[2], +(t[3] || 0));
  }
  return d.toISOString().slice(0, 19).replace('T', ' ');
}
const GUESS = {
  date: /transaction\s*date|txn\s*date|date\s*(&|and)?\s*time|reader\s*read|travel\s*date|processed|posting\s*date|^date/i,
  time: /^time|txn\s*time|transaction\s*time/i,
  amount: /debit|withdraw|toll\s*amount|txn\s*amount|transaction\s*amount|^amount|amount\s*\(|amt/i,
  credit: /credit|deposit|recharge/i,
  type: /dr\s*\/\s*cr|cr\s*\/\s*dr|txn\s*type|transaction\s*type|^type|activity/i,
  plaza: /plaza|toll\s*name|toll\s*plaza|location|merchant|lane|description|narration|particular|remarks/i,
  txn: /transaction\s*id|txn\s*id|txn\s*no|reference|ref\s*no|rrn|seq|unique/i,
  reg: /vehicle|veh\s*no|reg|v\.?r\.?n/i,
  tag: /tag\s*id|tag\s*no|tid|tag\s*serial|barcode|fastag\s*id/i
};
async function readFastag(file, main, after) {
  const box = $('#fmap', main);
  if (!window.XLSX) return toast('Excel reader still loading – try again in a moment');
  box.innerHTML = '<div class="empty">Reading the file…</div>';
  // CSV: keep every cell as text so 02/11/2026 stays day-first (SheetJS would read it US-style); Excel: real date cells come as dates
  const wb = /\.csv$/i.test(file.name) ? XLSX.read(await file.text(), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  // all sheets, first one that has a header row
  let aoa = null, hdrRow = -1;
  for (const name of wb.SheetNames) {
    const a = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
    const i = a.slice(0, 40).findIndex(r => r.some(c => GUESS.date.test(String(c))) && r.some(c => GUESS.amount.test(String(c)) || /amount/i.test(String(c))));
    if (i >= 0) { aoa = a; hdrRow = i; break; }
  }
  if (!aoa) { box.innerHTML = '<div class="banner bad">Could not find the header row (a row with a Date column and an Amount / Debit column). Please send this statement format to IT.</div>'; return; }
  const hdr = aoa[hdrRow].map(c => String(c).trim()), body = aoa.slice(hdrRow + 1).filter(r => r.some(c => c !== ''));
  const pick = (re, not) => hdr.findIndex(h => re.test(h) && !(not && not.test(h)));
  const map = { date: pick(GUESS.date, /time$/i) >= 0 ? pick(GUESS.date) : pick(GUESS.date), time: pick(GUESS.time, /date/i), amount: pick(/debit|withdraw/i) >= 0 ? pick(/debit|withdraw/i) : pick(GUESS.amount, /credit|balance/i),
    credit: pick(GUESS.credit, /debit/i), type: pick(GUESS.type), plaza: pick(GUESS.plaza), txn: pick(GUESS.txn), reg: pick(GUESS.reg), tag: pick(GUESS.tag) };
  const sel = (k, label) => `<div class="f"><label>${label}</label><select data-k="${k}"><option value="-1">–</option>${hdr.map((h, i) => `<option value="${i}" ${map[k] === i ? 'selected' : ''}>${esc(h || 'Column ' + (i + 1))}</option>`).join('')}</select></div>`;
  box.innerHTML = `<div class="banner info">${esc(file.name)}: ${body.length} rows. Check the columns the app picked, then import.</div>
    <div class="map">${sel('date', 'Date (and time)')}${sel('time', 'Time (if separate)')}${sel('amount', 'Toll amount / debit')}${sel('credit', 'Credit column (recharges – skipped)')}${sel('type', 'Dr / Cr or type')}${sel('plaza', 'Toll plaza / description')}${sel('txn', 'Transaction ID')}${sel('reg', 'Vehicle number')}${sel('tag', 'Tag ID')}
      <div class="f"><label>Vehicle for rows without a vehicle no. / tag</label><select id="fveh">${vehOptions('', '– match by vehicle no. / tag –')}</select></div></div>
    <div id="fprev"></div><div class="err" id="ferr"></div>
    <div class="acts" style="display:flex;gap:8px;justify-content:flex-end"><button class="btn sec" id="fcancel">Cancel</button><button class="btn" id="fgo">Import</button></div>`;
  const build = () => {
    $$('select[data-k]', box).forEach(s => map[s.dataset.k] = +s.value);
    const fveh = $('#fveh', box).value;
    const rows = [], skipped = { credit: 0, nodate: 0, noamt: 0 };
    for (const r of body) {
      const typ = map.type >= 0 ? String(r[map.type]).toLowerCase() : '';
      const desc = map.plaza >= 0 ? String(r[map.plaza]) : '';
      if (/\bcr\b|credit|recharge|refund|revers|top\s*up|load|cashback/.test(typ) || (!typ && /recharge|refund|reversal|top\s*up|cashback/i.test(desc))) { skipped.credit++; continue; }
      if (map.credit >= 0 && map.credit !== map.amount && String(r[map.credit]).trim() !== '' && +String(r[map.credit]).replace(/[,₹\s]/g, '') > 0 && (map.amount < 0 || !(+String(r[map.amount]).replace(/[,₹\s]/g, '')))) { skipped.credit++; continue; }
      const amt = map.amount >= 0 ? Math.abs(+String(r[map.amount]).replace(/[,₹\s]/g, '')) : 0;
      if (!amt) { skipped.noamt++; continue; }
      const when = parseWhen(r[map.date], map.time >= 0 ? r[map.time] : null);
      if (!when) { skipped.nodate++; continue; }
      rows.push({ txn_time: when, amount: amt, plaza: desc, txn_id: map.txn >= 0 ? String(r[map.txn]).trim() : '', reg: map.reg >= 0 ? String(r[map.reg]) : '', tag: map.tag >= 0 ? String(r[map.tag]) : '', vehicle_id: (map.reg < 0 && map.tag < 0) || (!String(r[map.reg] ?? '').trim() && !String(r[map.tag] ?? '').trim()) ? (fveh || null) : null });
    }
    const tot = rows.reduce((a, r) => a + r.amount, 0);
    $('#fprev', box).innerHTML = `<p><b>${rows.length}</b> toll debits, ₹${inr(tot)}${rows.length ? ` (${esc(rows.map(r => r.txn_time).sort()[0].slice(0, 10))} to ${esc(rows.map(r => r.txn_time).sort().pop().slice(0, 10))})` : ''}. Skipped: ${skipped.credit} recharges / credits, ${skipped.noamt} without amount, ${skipped.nodate} without a readable date.</p>
      ${rows.length ? `<div class="tw" style="max-height:220px"><table><thead><tr><th>Date</th><th>Plaza</th><th class="n">Amount</th><th>Vehicle no. / tag</th><th>Txn ID</th></tr></thead><tbody>${rows.slice(0, 8).map(r => `<tr><td>${esc(r.txn_time)}</td><td>${esc(r.plaza)}</td><td class="n">${inr(r.amount, 2)}</td><td>${esc(r.reg || r.tag || vName(r.vehicle_id))}</td><td>${esc(r.txn_id)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
    return rows;
  };
  $$('select', box).forEach(s => s.onchange = build);
  let rows = build();
  $('#fcancel', box).onclick = () => box.innerHTML = '';
  $('#fgo', box).onclick = async () => {
    rows = build();
    if (!rows.length) return $('#ferr', box).textContent = 'Nothing to import.';
    if (rows.some(r => !r.vehicle_id && !r.reg && !r.tag)) return $('#ferr', box).textContent = 'Some rows have no vehicle number or tag – choose the vehicle for them above.';
    $('#fgo', box).disabled = true;
    try {
      const j = await api('/api/fleet', { action: 'tolls_import', rows, file_name: file.name });
      box.innerHTML = `<div class="banner ok">Imported ${j.added} toll transactions${j.duplicates ? `, ${j.duplicates} were already uploaded` : ''}${j.skipped ? `, ${j.skipped} could not be matched to a vehicle (check the vehicle number / FASTag ID on Vehicles & drivers)` : ''}.</div>`;
      await after(); S.filt.tolls = null; await pageModule('tolls', $('#tlist', main), { embedded: true });
    } catch (e) { $('#ferr', box).textContent = e.message; $('#fgo', box).disabled = false; }
  };
}

/* ============================== fixed costs (depreciation, interest, other) ============================== */
async function pageCosts(main) {
  const m = thisMonth();
  const P = await api(`/api/fleet?r=pnl&from=${fyStart(m)}&to=${m}`);
  const { rows: vrows } = await api('/api/fleet?r=list&t=vehicles');
  const thisM = (vid, h) => P.data[vid]?.[h]?.[m] || 0, fy = (vid, h) => P.months.reduce((a, mm) => a + (P.data[vid]?.[h]?.[mm] || 0), 0);
  main.innerHTML = `<h1 class="pg">Fixed costs</h1><p class="pgsub">Depreciation and loan interest for each vehicle are worked out every month from the details below. Insurance, road tax, FC, PUC and green tax come from Documents (spread over their validity). Anything else fixed – permit, GPS, parking – goes under Other fixed costs.</p>
    <div class="card"><h2>Depreciation &amp; loan interest</h2><div class="tw flat"><table><thead><tr><th>Vehicle</th><th>Purchased</th><th class="n">Value</th><th>Method / rate</th><th class="n">Depreciation ${monthName(m)}</th><th class="n">FY to date</th><th>Loan</th><th class="n">Interest ${monthName(m)}</th><th class="n">FY to date</th><th></th></tr></thead><tbody>
    ${vrows.filter(v => v.active).map(v => `<tr><td>${plate(v.reg_no)}</td><td>${esc(v.purchase_date || '')}</td><td class="n">${inr(v.purchase_value)}</td><td>${v.dep_rate ? esc(v.dep_method || 'WDV') + ' ' + v.dep_rate + '%' : '<span class="chip warn">not set</span>'}</td>
      <td class="n">${inr(thisM(v.id, 'depreciation'))}</td><td class="n">${inr(fy(v.id, 'depreciation'))}</td>
      <td>${v.loan_amount ? `₹${inr(v.loan_amount)} @ ${v.loan_rate}%${v.loan_bank ? ' – ' + esc(v.loan_bank) : ''}` : '<span class="muted">no loan</span>'}</td>
      <td class="n">${inr(thisM(v.id, 'interest'))}</td><td class="n">${inr(fy(v.id, 'interest'))}</td>
      <td>${canEdit() ? `<button class="btn sec sm" data-v="${v.id}">Edit</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card" id="fc"></div>`;
  $$('button[data-v]', main).forEach(b => b.onclick = () => editRow('vehicles', vrows.find(v => v.id === +b.dataset.v), () => pageCosts(main), { title: 'Depreciation & loan – ' + vName(b.dataset.v), groups: ['Depreciation', 'Loan / interest'] }));
  S.filt.fixed_costs = S.filt.fixed_costs || { vehicle: '', from: '', to: '', q: '' };
  await pageModule('fixed_costs', $('#fc', main), { embedded: true });
}

/* ============================== masters ============================== */
async function pageMasters(main) {
  const tab = S.filt.mtab || 'vehicles';
  main.innerHTML = `<h1 class="pg">Vehicles &amp; drivers</h1><div class="tabs"><button data-t="vehicles" class="${tab === 'vehicles' ? 'on' : ''}">Vehicles</button><button data-t="drivers" class="${tab === 'drivers' ? 'on' : ''}">Drivers</button></div><div id="mb"></div>`;
  $$('.tabs button', main).forEach(b => b.onclick = () => { S.filt.mtab = b.dataset.t; pageMasters(main); });
  await pageModule(tab, $('#mb', main), { embedded: true });
}

/* ============================== admin ============================== */
async function pageAdmin(main) {
  if (!isAdmin()) { main.innerHTML = '<div class="banner bad">Admins only.</div>'; return; }
  const [{ users }, { rows: aud }] = await Promise.all([api('/api/fleet?r=users'), api('/api/fleet?r=audit')]);
  const c = S.cfg, s = S.sync || {};
  main.innerHTML = `<h1 class="pg">Admin</h1>
    <div class="row"><div class="card"><h2>Users<span class="sp"></span><button class="btn sm" id="ua">+ Add user</button></h2>
      <div class="tw flat"><table><thead><tr><th>Name</th><th>Email / code</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>
      ${users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email || '')}${u.emp_code ? ' · ' + esc(u.emp_code) : ''}</td><td>${esc(u.role)}</td><td>${u.active ? '<span class="chip ok">Active</span>' : '<span class="chip">Off</span>'}${u.must_change ? ' <span class="chip warn">starting password</span>' : ''}</td>
        <td class="nowrap"><button class="btn sec sm" data-e="${u.id}">Edit</button> <button class="btn sec sm" data-r="${u.id}">Reset password</button></td></tr>`).join('')}</tbody></table></div>
      <p class="small muted">People opening Fleet Tracker from the group portal get an account automatically (office staff). Admin = everything incl. users & settings · Staff = add and edit records · Viewer = read only.</p></div>
    <div class="card"><h2>Settings</h2>
      <div class="f"><label>Flag documents and licences expiring within (days)</label><input type="number" id="sd" value="${c.alertDays}"></div>
      <div class="f"><label><input type="checkbox" id="ss" ${c.autoSalary ? 'checked' : ''}>Use the driver's monthly salary for months with no salary entry</label></div>
      <div class="f"><label><input type="checkbox" id="sp" ${c.pickupsInIncome ? 'checked' : ''}>Count purchase pickups as income</label></div>
      <div class="f"><label><input type="checkbox" id="sx" ${c.docSpread ? 'checked' : ''}>Spread insurance / tax / FC / PUC amounts over their validity (off = charge in the month paid)</label></div>
      <button class="btn" id="ssave">Save settings</button></div></div>
    <div class="card"><h2>SAP sync</h2>
      ${s.connected ? `<p>Last update <b>${esc(s.at)}</b> – ${s.ok ? '<span class="chip ok">OK</span>' : '<span class="chip bad">failed</span> ' + esc(s.message)}${s.stale ? ' <span class="chip warn">more than 45 minutes ago</span>' : ''}</p>
        ${s.counts ? `<p class="small muted">${Object.entries(s.counts).map(([k, v]) => esc(k) + ': ' + esc(v)).join(' · ')}</p>` : ''}` : '<p>Not connected yet.</p>'}
      <p class="small muted">The scheduled task <code>C:\\scripts\\refresh_fleet.ps1</code> on the SAP server runs every 15 minutes and sends: deliveries and purchase pickups made by our vehicles (sales invoices / GRPOs with the vehicle number) with the amount earned, and every posting to each vehicle's SAP expense account (driver beta, tyres, repairs, FC, insurance, tax…). Set each vehicle's SAP expense GL account under Vehicles &amp; drivers. Rows edited here are never overwritten by SAP.</p></div>
    <div class="card"><h2>Activity log</h2><div class="tw" style="max-height:360px"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead><tbody>
      ${aud.map(a => `<tr><td class="nowrap">${esc(a.at)}</td><td>${esc(a.who || '')}</td><td>${esc(a.action)}</td><td class="small muted">${esc(JSON.stringify(a.detail || {})).slice(0, 160)}</td></tr>`).join('')}</tbody></table></div></div>`;
  $('#ssave', main).onclick = async () => {
    try { const j = await api('/api/fleet', { action: 'config_save', cfg: { alertDays: +$('#sd', main).value, autoSalary: $('#ss', main).checked, pickupsInIncome: $('#sp', main).checked, docSpread: $('#sx', main).checked } }); S.cfg = j.cfg; toast('Settings saved'); }
    catch (e) { toast(e.message); }
  };
  const userForm = (u = {}) => {
    const m = modal(`<h2>${u.id ? 'Edit user' : 'Add user'}</h2><div class="fg">
      <div class="f"><label>Name</label><input id="un" value="${esc(u.name || '')}"></div><div class="f"><label>Email</label><input id="ue" value="${esc(u.email || '')}"></div>
      <div class="f"><label>Employee code</label><input id="uc" value="${esc(u.emp_code || '')}"></div>
      <div class="f"><label>Role</label><select id="ur">${['admin', 'staff', 'viewer'].map(r => `<option ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></div>
      ${u.id ? `<div class="f"><label><input type="checkbox" id="uact" ${u.active ? 'checked' : ''}>Active</label></div>` : ''}</div>
      <div class="err" id="uerr"></div><div class="acts"><button class="btn sec" id="ux">Cancel</button><button class="btn" id="us">Save</button></div>`);
    $('#ux', m).onclick = closeModal;
    $('#us', m).onclick = async () => {
      try {
        const j = await api('/api/fleet', { action: 'user_save', user: { id: u.id, name: $('#un', m).value, email: $('#ue', m).value, emp_code: $('#uc', m).value, role: $('#ur', m).value, active: u.id ? $('#uact', m).checked : true } });
        closeModal(); if (j.password) alert(`User added. Starting password: ${j.password}\nThey will be asked to change it at first sign-in.`); pageAdmin(main);
      } catch (e) { $('#uerr', m).textContent = e.message; }
    };
  };
  $('#ua', main).onclick = () => userForm();
  $$('button[data-e]', main).forEach(b => b.onclick = () => userForm(users.find(u => u.id === +b.dataset.e)));
  $$('button[data-r]', main).forEach(b => b.onclick = async () => {
    if (!confirm('Reset this user\'s password to the common starting password?')) return;
    const j = await api('/api/fleet', { action: 'user_reset', id: +b.dataset.r }); alert('Password reset to: ' + j.password);
  });
}

boot().catch(e => showLogin(e.message));

/* ============================== installable app (PWA) ============================== */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(e => console.warn('service worker', e)));
}
(() => {
  const btn = document.getElementById('installApp'); let ev = null;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); ev = e; if (btn && !standalone) btn.classList.remove('hidden'); });
  window.addEventListener('appinstalled', () => { ev = null; btn && btn.classList.add('hidden'); toast('Fleet Tracker installed'); });
  if (btn) btn.onclick = async () => { if (!ev) return; ev.prompt(); await ev.userChoice; ev = null; btn.classList.add('hidden'); };
  window.addEventListener('offline', () => toast('You are offline – figures will update when the connection is back', 5000));
  window.addEventListener('online', () => toast('Back online'));
})();
