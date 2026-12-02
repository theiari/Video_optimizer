import { sse } from './sse.js';
import type { ConversionSettings } from './types.js';

export type NotificationEvent = 'queue_complete' | 'job_failed' | 'test';

export interface NotificationPayload {
  event: NotificationEvent;
  level: 'info' | 'success' | 'warn' | 'error';
  title: string;
  message: string;
}

export class NotificationService {
  async send(settings: ConversionSettings, payload: NotificationPayload): Promise<{
    sentWebhook: boolean;
    error?: string;
  }> {
    if (settings.browserNotifications || payload.event === 'test') {
      sse.emit('notification', {
        ...payload,
        timestamp: new Date().toISOString(),
      });
    }

    if (!settings.notificationsEnabled && payload.event !== 'test') {
      return { sentWebhook: false };
    }

    const url = settings.webhookUrl.trim();
    if (!url) {
      return { sentWebhook: false };
    }

    try {
      await dispatchWebhook(url, payload);
      return { sentWebhook: true };
    } catch (err) {
      return {
        sentWebhook: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
}

export async function dispatchWebhook(
  url: string,
  payload: NotificationPayload
): Promise<void> {
  const lower = url.toLowerCase();
  const isDiscord =
    lower.includes('discord.com/api/webhooks') || lower.includes('discordapp.com/api/webhooks');
  const isSlack = lower.includes('hooks.slack.com');
  const isNtfy = lower.includes('ntfy.sh') || lower.endsWith('/ntfy');

  let body: string;
  const headers: Record<string, string> = {};

  if (isDiscord) {
    const color =
      payload.level === 'error'
        ? 0xef4444
        : payload.level === 'success'
          ? 0x10b981
          : 0x6366f1;
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({
      embeds: [
        {
          title: payload.title,
          description: payload.message,
          color,
          timestamp: new Date().toISOString(),
        },
      ],
    });
  } else if (isSlack) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({
      text: `*${payload.title}*\n${payload.message}`,
    });
  } else if (isNtfy) {
    headers['Title'] = payload.title;
    headers['Priority'] = payload.level === 'error' ? 'high' : 'default';
    body = payload.message;
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({
      event: payload.event,
      level: payload.level,
      title: payload.title,
      message: payload.message,
      timestamp: new Date().toISOString(),
    });
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Webhook returned HTTP ${res.status}`);
  }
}
