import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed.' }), { status: 405, headers });
  try {
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!jwt) return new Response(JSON.stringify({ error: 'Sign in as an administrator.' }), { status: 401, headers });
    const url = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !user) return new Response(JSON.stringify({ error: 'Sign in as an administrator.' }), { status: 401, headers });
    const { data: caller } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (caller?.role !== 'admin') return new Response(JSON.stringify({ error: 'Administrator access required.' }), { status: 403, headers });
    const { username, full_name, password } = await req.json();
    const cleanUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!/^[a-z0-9._-]{3,32}$/.test(cleanUsername) || typeof full_name !== 'string' || !full_name.trim() || typeof password !== 'string' || password.length < 12) {
      return new Response(JSON.stringify({ error: 'Enter a name, a 3–32 character username, and a password of at least 12 characters.' }), { status: 400, headers });
    }
    const email = `${cleanUsername}@accounts.classroom.invalid`;
    const { data: created, error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (createError) return new Response(JSON.stringify({ error: createError.message }), { status: 400, headers });
    const { error: profileError } = await admin.from('profiles').insert({ id: created.user.id, username: cleanUsername, full_name: full_name.trim(), role: 'teacher' });
    if (profileError) { await admin.auth.admin.deleteUser(created.user.id); return new Response(JSON.stringify({ error: profileError.message }), { status: 400, headers }); }
    return new Response(JSON.stringify({ ok: true }), { status: 201, headers });
  } catch { return new Response(JSON.stringify({ error: 'Could not create teacher account.' }), { status: 400, headers }); }
});
