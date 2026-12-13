import {createHash, timingSafeEqual} from 'node:crypto';

function matches(value, expected) {
  const digest = text => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(value), digest(expected));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({message: 'POST required.'});
  }

  const {SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, TS_ADMIN_EMAIL, TS_ADMIN_PASSWORD} = process.env;
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !TS_ADMIN_EMAIL?.trim() || !TS_ADMIN_PASSWORD) {
    return res.status(503).json({message: 'Admin sign-in has not been configured.'});
  }

  const {email, password} = req.body || {};
  const invalid = () => res.status(401).json({message: 'Admin sign-in failed. Check your email and password.'});
  if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 1024) {
    return invalid();
  }
  const adminEmail = TS_ADMIN_EMAIL.trim().toLowerCase();
  const emailMatches = matches(email.trim().toLowerCase(), adminEmail);
  const passwordMatches = matches(password, TS_ADMIN_PASSWORD);
  if (!emailMatches || !passwordMatches) return invalid();

  try {
    const url = new URL('/auth/v1/token?grant_type=password', SUPABASE_URL);
    if (url.protocol !== 'https:') throw Error('HTTPS required');
    const auth = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: {apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json'},
      body: JSON.stringify({email: adminEmail, password})
    });
    if (auth.status === 429) return res.status(429).json({message: 'Too many sign-in attempts. Try again later.'});
    if (auth.status >= 500) throw Error('Upstream unavailable');
    if (!auth.ok) return invalid();
    const {access_token, user} = await auth.json();
    if (!access_token || user?.email?.toLowerCase() !== adminEmail ||
        !user.email_confirmed_at || String(user.app_metadata?.ts_admin) !== 'true') {
      return res.status(403).json({message: 'This account needs verified Studio administrator access in Supabase.'});
    }
    return res.status(200).json({access_token, user});
  } catch {
    return res.status(502).json({message: 'Admin sign-in is temporarily unavailable.'});
  }
}
