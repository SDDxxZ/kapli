import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendPush } from '../_shared/push.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function respond(body: Record<string, string>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed.' }, 405);

  let requestBody: { endpoint?: unknown } | null;
  try {
    requestBody = await request.json();
  } catch {
    return respond({ error: 'Invalid request body.' }, 400);
  }
  if (!requestBody || typeof requestBody !== 'object' || typeof requestBody.endpoint !== 'string' || requestBody.endpoint.length === 0) {
    return respond({ error: 'A push endpoint is required.' }, 400);
  }

  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.replace(/^Bearer\s+/i, '');
  if (!token || token === authorization) return respond({ error: 'Authentication required.' }, 401);

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!url || !anonKey) return respond({ error: 'Supabase function configuration is incomplete.' }, 500);

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await userClient.auth.getUser(token);
  if (authError || !userData.user) return respond({ error: 'Invalid or expired session.' }, 401);

  const { data: subscription, error: queryError } = await userClient
    .from('push_subscriptions')
    .select('endpoint,p256dh,auth')
    .eq('user_id', userData.user.id)
    .eq('endpoint', requestBody.endpoint)
    .maybeSingle();
  if (queryError) return respond({ error: `Could not load push subscription: ${queryError.message}` }, 500);
  if (!subscription) return respond({ error: 'No push subscription is enabled for this account.' }, 404);

  try {
    await sendPush(subscription, {
      title: 'Тестовое уведомление',
      body: 'Push-напоминания настроены.',
    });
    return respond({ message: 'Test notification sent.' });
  } catch (error) {
    const statusCode = Number((error as { statusCode?: number }).statusCode);
    if (statusCode === 404 || statusCode === 410) {
      const { error: deleteError } = await userClient.from('push_subscriptions').delete()
        .eq('user_id', userData.user.id)
        .eq('endpoint', subscription.endpoint);
      if (deleteError) console.error('Could not delete expired test subscription:', deleteError);
      return respond({ error: 'Push subscription expired. Enable reminders again on this device.' }, 410);
    }
    console.error('Test push delivery failed:', error);
    return respond({ error: 'Push delivery failed.' }, 502);
  }
});
