// Telegram messages to Tony from the app itself (red-flag check-ins). The bot token and chat id
// reach the app through systemd's EnvironmentFile=/etc/anxietycoach/telegram.env, which only root
// can read; they are never written to the database, the logs, or the change history.
export function telegramNotifier(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  return function notify(text) {
    if (!token || !chat) {
      console.error('notify: Telegram is not configured; an alert was not sent.');
      return;
    }
    const body = new URLSearchParams({ chat_id: chat, text: `AnxietyCoach: ${text}` });
    fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', body, signal: AbortSignal.timeout(20_000) })
      .then((r) => { if (!r.ok) console.error(`notify: Telegram answered ${r.status}`); })
      .catch(() => console.error('notify: could not reach Telegram'));
  };
}
