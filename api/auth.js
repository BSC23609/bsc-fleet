// POST {action: login | logout | me | change_password}
import { route, send, readBody, getSql, checkPassword, hashPassword, setSession, clearSession, currentUser, audit, findUser, passwordProblem, who } from './_lib.js';

const pub = u => ({ id: u.id, email: u.email, emp_code: u.emp_code, name: u.name, role: u.role, must_change: !!u.must_change });

export default route(async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  const b = await readBody(req);
  const sql = getSql();

  if (b.action === 'login') {      // email or employee code
    const u = await findUser(b.email);
    if (!u || !u.active || !checkPassword(b.password || '', u.pw_hash)) return send(res, 401, { error: 'Wrong login or password' });
    setSession(req, res, u.id);
    await audit(who(u), 'login');
    return send(res, 200, { user: pub(u) });
  }
  if (b.action === 'logout') { clearSession(req, res); return send(res, 200, { ok: true }); }

  const me = await currentUser(req);
  if (b.action === 'me') return send(res, 200, { user: me ? pub(me) : null, hub: process.env.GROUP_HUB_URL || 'https://app.thebharatsteelgroup.com', sso: !!process.env.GROUP_SSO_SECRET });
  if (!me) return send(res, 401, { error: 'Please sign in again' });

  if (b.action === 'change_password') {
    const [row] = await sql`SELECT pw_hash FROM fl_users WHERE id = ${me.id}`;
    if (!checkPassword(b.current || '', row.pw_hash)) return send(res, 400, { error: 'Current password is wrong' });
    const p = passwordProblem(b.next); if (p) return send(res, 400, { error: p });
    await sql`UPDATE fl_users SET pw_hash = ${hashPassword(b.next)}, must_change = false WHERE id = ${me.id}`;
    return send(res, 200, { ok: true });
  }
  return send(res, 400, { error: 'Unknown action' });
});
