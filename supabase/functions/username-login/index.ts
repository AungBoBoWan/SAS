import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// Username lookup is server-side. The password is sent only to Supabase Auth over TLS.
Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers });
  try {
    const { username, password } = await req.json();
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) return new Response(JSON.stringify({ error: 'Enter your username and password.' }), { status: 400, headers });
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: profile, error } = await admin.from('profiles').select('id, active').eq('username', username.trim().toLowerCase()).maybeSingle();
    if (error || !profile || profile.active === false) return new Response(JSON.stringify({ error: 'Incorrect username or password.' }), { status: 401, headers });
    const { data: account, error: userError } = await admin.auth.admin.getUserById(profile.id);
    const email = account.user?.email;
    if (userError || !email) return new Response(JSON.stringify({ error: 'Incorrect username or password.' }), { status: 401, headers });
    const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { auth: { persistSession: false } });
    const { data, error: authError } = await auth.auth.signInWithPassword({ email, password });
    if (authError || !data.session) return new Response(JSON.stringify({ error: 'Incorrect username or password.' }), { status: 401, headers });
    return new Response(JSON.stringify({ access_token: data.session.access_token, refresh_token: data.session.refresh_token, user: data.user }), { status: 200, headers });
  } catch { return new Response(JSON.stringify({ error: 'Unable to sign in right now.' }), { status: 400, headers }); }
});
