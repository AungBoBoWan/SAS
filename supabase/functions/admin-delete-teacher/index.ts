import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  const headers = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Vary': 'Origin' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed.' }), { status: 405, headers });
  try {
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!jwt) return new Response(JSON.stringify({ error: 'Sign in as an administrator.' }), { status: 401, headers });
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !user) return new Response(JSON.stringify({ error: 'Sign in as an administrator.' }), { status: 401, headers });
    const { data: caller } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (caller?.role !== 'admin') return new Response(JSON.stringify({ error: 'Administrator access required.' }), { status: 403, headers });

    const { teacher_id } = await req.json();
    if (typeof teacher_id !== 'string' || teacher_id === user.id) return new Response(JSON.stringify({ error: 'Choose a teacher account to delete.' }), { status: 400, headers });
    const { data: teacher, error: teacherError } = await admin.from('profiles').select('id, role').eq('id', teacher_id).maybeSingle();
    if (teacherError || !teacher || teacher.role !== 'teacher') return new Response(JSON.stringify({ error: 'Teacher account not found.' }), { status: 404, headers });

    const { error: deleteError } = await admin.auth.admin.deleteUser(teacher_id);
    if (deleteError) return new Response(JSON.stringify({ error: deleteError.message }), { status: 400, headers });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
  } catch {
    return new Response(JSON.stringify({ error: 'Could not delete teacher account.' }), { status: 400, headers });
  }
});
