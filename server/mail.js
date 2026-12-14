// Outgoing email, used only for "Email the log" on the caregiver Log page.
// DigitalOcean blocks SMTP from droplets, so mail goes through Resend's HTTPS API.
// The key reaches the app through systemd's EnvironmentFile=-/etc/anxietycoach/mail.env
// (root-only); it is never written to the database, the logs, or the change history.
export function resendMailer(env = process.env, fetchImpl = fetch) {
  const key = env.RESEND_API_KEY;
  const from = env.MAIL_FROM;
  return {
    ready: Boolean(key && from),
    async send({ to, subject, text, attachments = [] }) {
      if (!key || !from) throw new Error('not configured');
      const r = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from, to, subject, text,
          attachments: attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content, 'utf8').toString('base64') })),
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) {
        let detail = '';
        try { detail = (await r.json()).message || ''; } catch { /* no body */ }
        throw new Error(`Resend answered ${r.status}${detail ? `: ${detail}` : ''}`);
      }
    },
  };
}
