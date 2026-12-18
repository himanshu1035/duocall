import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  console.error(
    'Missing SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY environment variables.'
  );
  process.exit(1);
}

const users = [
  {
    role: 'user_1',
    displayName: 'Mr Oreo',
    email: 'user_1@duocall.internal',
    pin: process.env.USER_1_PIN || '1234',
  },
  {
    role: 'user_2',
    displayName: 'Miss Pogo',
    email: 'user_2@duocall.internal',
    pin: process.env.USER_2_PIN || '2580',
  },
];

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function ensureUser(u) {
  const { data: existingList, error: listErr } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 50,
  });
  if (listErr) throw listErr;

  let authUser = existingList.users.find((x) => x.email === u.email);
  if (!authUser) {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: u.email,
      email_confirm: true,
      user_metadata: { role: u.role, display_name: u.displayName },
    });
    if (createErr) throw createErr;
    authUser = created.user;
    console.log(`Created auth user for ${u.role}: ${authUser.id}`);
  } else {
    console.log(`Found existing auth user for ${u.role}: ${authUser.id}`);
  }

  const { error: profileErr } = await admin.from('call_users').upsert(
    {
      id: authUser.id,
      role: u.role,
      display_name: u.displayName,
    },
    { onConflict: 'id' }
  );
  if (profileErr) throw profileErr;

  const { error: pinErr } = await admin.rpc('set_user_pin_hash', {
    p_user_id: authUser.id,
    p_pin: u.pin,
  });
  if (pinErr) throw pinErr;

  const { error: presErr } = await admin.from('call_presence').upsert(
    {
      user_id: authUser.id,
      is_online: false,
      is_in_call: false,
    },
    { onConflict: 'user_id' }
  );
  if (presErr) throw presErr;

  console.log(`Configured ${u.role} (${u.displayName}) with hashed PIN.`);
}

async function main() {
  for (const u of users) {
    await ensureUser(u);
  }
  console.log('Seed completed successfully.');
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
