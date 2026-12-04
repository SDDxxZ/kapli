import { createClient } from 'npm:@supabase/supabase-js@2';
import { sendPush } from '../_shared/push.ts';
import { buildReminderPayload } from '../_shared/reminder.ts';

interface Drop {
  id: string;
  name: string;
  kind?: string;
  times: string[];
  start?: string;
  end?: string;
  created?: string;
  note?: string;
}

interface LogEntry {
  slot?: string | null;
}

interface AccountData {
  drops?: Drop[];
  logs?: LogEntry[];
}

interface Subscription {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  time_zone: string;
  hide_name: boolean;
}

function constantTimeEqual(left: string, right: string) {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) difference |= (a[i] || 0) ^ (b[i] || 0);
  return difference === 0;
}

function localDateTime(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

function validSchedule(data: unknown): data is AccountData & { drops: Drop[]; logs: LogEntry[] } {
  if (!data || typeof data !== 'object') return false;
  const account = data as AccountData;
  return Array.isArray(account.drops) && Array.isArray(account.logs);
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Method not allowed.', { status: 405 });
  const expectedSecret = Deno.env.get('PUSH_CRON_SECRET');
  const suppliedSecret = request.headers.get('x-cron-secret') || '';
  if (!expectedSecret || !constantTimeEqual(suppliedSecret, expectedSecret)) {
    return new Response('Unauthorized.', { status: 401 });
  }

  const url = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) return new Response('Supabase service configuration is incomplete.', { status: 500 });
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const now = new Date();
  const [{ data: subscriptions, error: subscriptionsError }, { data: accounts, error: accountsError }] = await Promise.all([
    admin.from('push_subscriptions').select('id,user_id,endpoint,p256dh,auth,time_zone,hide_name'),
    admin.from('eyedrops_data').select('user_id,data'),
  ]);
  if (subscriptionsError) return new Response(`Could not load subscriptions: ${subscriptionsError.message}`, { status: 500 });
  if (accountsError) return new Response(`Could not load schedules: ${accountsError.message}`, { status: 500 });

  const accountByUser = new Map((accounts || []).map((row: { user_id: string; data: unknown }) => [row.user_id, row.data]));
  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const subscription of (subscriptions || []) as Subscription[]) {
    let local: { date: string; time: string };
    try {
      local = localDateTime(now, subscription.time_zone || 'UTC');
    } catch (error) {
      console.error(`Invalid timezone for subscription ${subscription.id}:`, error);
      failed++;
      continue;
    }
    const data = accountByUser.get(subscription.user_id);
    if (!validSchedule(data)) {
      skipped++;
      continue;
    }

    for (const drop of data.drops) {
      if (!drop || typeof drop.id !== 'string' || typeof drop.name !== 'string' || !Array.isArray(drop.times)) continue;
      if ((drop.created && local.date < drop.created) || (drop.start && local.date < drop.start) || (drop.end && local.date > drop.end)) continue;
      if (!drop.times.includes(local.time)) continue;
      const slot = `${drop.id}|${local.date}|${local.time}`;
      if (data.logs.some(log => log && log.slot === slot)) {
        skipped++;
        continue;
      }

      const { data: claimed, error: claimError } = await admin.rpc('claim_push_reminder', {
        p_subscription_id: subscription.id,
        p_slot_key: slot,
      });
      if (claimError) {
        console.error(`Could not claim reminder ${subscription.id}/${slot}:`, claimError);
        failed++;
        continue;
      }
      if (claimed !== true) {
        skipped++;
        continue;
      }

      try {
        await sendPush(subscription, buildReminderPayload(
          subscription.hide_name,
          drop.kind,
          drop.name,
          local.time,
          drop.note,
        ));
        const { error: updateError } = await admin.from('push_reminder_deliveries')
          .update({ status: 'sent', sent_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('subscription_id', subscription.id)
          .eq('slot_key', slot);
        if (updateError) console.error(`Push sent but delivery status update failed for ${subscription.id}/${slot}:`, updateError);
        sent++;
      } catch (error) {
        const statusCode = Number((error as { statusCode?: number }).statusCode);
        if (statusCode === 404 || statusCode === 410) {
          const { error: deleteError } = await admin.from('push_subscriptions').delete().eq('id', subscription.id);
          if (deleteError) console.error(`Could not delete expired subscription ${subscription.id}:`, deleteError);
          skipped++;
          continue;
        }
        const { error: updateError } = await admin.from('push_reminder_deliveries')
          .update({ status: 'failed', updated_at: new Date().toISOString() })
          .eq('subscription_id', subscription.id)
          .eq('slot_key', slot);
        if (updateError) console.error(`Could not record failed push for ${subscription.id}/${slot}:`, updateError);
        console.error(`Push delivery failed for ${subscription.id}/${slot}:`, error);
        failed++;
      }
    }
  }

  return Response.json({ sent, skipped, failed });
});
