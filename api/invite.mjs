export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({message: 'POST required.'});
  const {SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, TS_PORTAL_URL, TS_RESEND_API_KEY, TS_INVITATION_FROM} = process.env;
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
    if (TS_RESEND_API_KEY && TS_INVITATION_FROM) {
      const generate = type => {
        const url = new URL('/auth/v1/admin/generate_link', base);
        url.searchParams.set('redirect_to', redirect.href);
        const headers = {apikey: SUPABASE_SECRET_KEY, 'Content-Type': 'application/json'};
        if (SUPABASE_SECRET_KEY.startsWith('eyJ')) headers.Authorization = 'Bearer ' + SUPABASE_SECRET_KEY;
        return fetch(url, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), headers,
          body: JSON.stringify({type,email})
        });
      };
      let generated = await generate('invite');
      let data = await generated.json();
      if (!generated.ok && ['email_exists', 'user_already_exists'].includes(data.error_code || data.code)) {
        generated = await generate('magiclink');
        data = await generated.json();
      }
      if (!generated.ok || !data.action_link) {
        return res.status(502).json({message: 'Supabase could not prepare the reviewer link. Reviewer access is saved.'});
      }
      const link = new URL(data.action_link);
      if (link.origin !== base.origin || link.pathname !== '/auth/v1/verify' ||
          new URL(link.searchParams.get('redirect_to')).href !== redirect.href) {
        return res.status(502).json({message: 'Supabase returned an unexpected invitation redirect. Reviewer access is saved.'});
      }
      const sent = await fetch('https://api.resend.com/emails', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        headers: {Authorization: 'Bearer ' + TS_RESEND_API_KEY, 'Content-Type': 'application/json'},
        body: JSON.stringify({
          from: TS_INVITATION_FROM,
          to: [email],
          subject: 'Your Temporal Standing Studio invitation',
          text: 'You have been authorized to review an examination in Temporal Standing Studio.\n\n' +
            'Use this private sign-in link to open the Studio and view your assigned examination.\n\n' +
            link.href + '\n\nIf this link expires, ask the examination owner to resend it.'
        })
      });
      if (!sent.ok) return res.status(502).json({message: 'The mail provider could not send the invitation. Reviewer access is saved.'});
      return res.status(200).json({message: 'The mail provider accepted the reviewer invitation.'});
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
