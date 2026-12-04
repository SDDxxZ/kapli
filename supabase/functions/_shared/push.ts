import webpush from 'npm:web-push@3.6.7';

export interface PushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export function sendPush(subscription: PushSubscription, payload: Record<string, string>) {
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const subject = Deno.env.get('VAPID_SUBJECT');
  if (!publicKey || !privateKey || !subject) {
    throw new Error('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, and VAPID_SUBJECT must be configured.');
  }
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return webpush.sendNotification({
    endpoint: subscription.endpoint,
    keys: { p256dh: subscription.p256dh, auth: subscription.auth },
  }, JSON.stringify(payload));
}
