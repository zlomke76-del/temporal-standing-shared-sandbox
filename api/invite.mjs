export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({message: 'POST required.'});
  const {SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, TS_PORTAL_URL} = process.env;
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !SUPABASE_SECRET_KEY || !TS_PORTAL_URL) {
    return res.status(503).json({message: 'Invitation delivery has not been configured.'});
  }
  const {exam, email} = req.body || {};
  const bearer = req.headers.authorization;
  if (!bearer?.startsWith('Bearer ') || typeof exam !== 'string' ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(exam) ||
      typeof email !== 'string' || email !== email.toLowerCase() ||
      email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({message: 'A signed-in owner and valid reviewer email are required.'});
  }
  try {
    const base = new URL(SUPABASE_URL);
    const redirect = new URL(TS_PORTAL_URL);
    if (base.protocol !== 'https:' || redirect.protocol !== 'https:') throw Error('HTTPS required');

    // Membership is readable under RLS only by the examination owner.
    const membership = new URL('/rest/v1/ts_members', base);
    membership.search = new URLSearchParams({select: 'email', examination_id: 'eq.' + exam, email: 'eq.' + email});
    const allowed = await fetch(membership, {headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: bearer
    }});
    if (!allowed.ok || !(await allowed.json()).some(row => row.email === email)) {
      return res.status(403).json({message: 'The examination owner must authorize this reviewer first.'});
    }
    const send = (path, key) => {
      const url = new URL(path, base);
      url.searchParams.set('redirect_to', redirect.href);
      const headers = {apikey: key, 'Content-Type': 'application/json'};
      if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
      return fetch(url, {
        method: 'POST', headers,
        body: JSON.stringify({email, ...(path.endsWith('/otp') ? {create_user: false} : {})})
      });
    };
    let sent = await send('/auth/v1/invite', SUPABASE_SECRET_KEY);
    if (!sent.ok) {
      const error = await sent.json().catch(() => ({}));
      if (['email_exists', 'user_already_exists'].includes(error.error_code || error.code)) {
        sent = await send('/auth/v1/otp', SUPABASE_PUBLISHABLE_KEY);
      }
    }
    if (!sent.ok) {
      return res.status(502).json({message: 'Supabase could not send the email. Reviewer access is saved. Check the Auth email settings before resending.'});
    }
    return res.status(200).json({message: 'Supabase accepted the reviewer email request.'});
  } catch {
    return res.status(502).json({message: 'Invitation delivery could not be confirmed. Reviewer access is saved.'});
  }
}
