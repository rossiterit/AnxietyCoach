// My medical plan: reading appointments from a Google calendar's private iCal address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseIcs, upcoming, wallToUtc } from '../server/calendar.js';

const TZ = 'America/New_York';
const ics = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flat(), 'END:VCALENDAR'].join('\r\n');

test('wall times convert across daylight saving', () => {
  assert.equal(new Date(wallToUtc({ y: 2026, mo: 12, d: 15, hh: 9 }, TZ)).toISOString(), '2026-12-15T14:00:00.000Z');
  assert.equal(new Date(wallToUtc({ y: 2026, mo: 7, d: 15, hh: 9 }, TZ)).toISOString(), '2026-07-15T13:00:00.000Z');
});

test('one-off, all-day, and cancelled events; folded lines and escapes', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const events = parseIcs(ics(
    ['BEGIN:VEVENT', 'UID:a', 'DTSTART;TZID=America/New_York:20261216T103000', 'DTEND;TZID=America/New_York:20261216T113000',
      'SUMMARY:Dr. Singu\\, follow-', ' up', 'LOCATION:7558 SW 61st Ave\; Unit 1', 'END:VEVENT'],
    ['BEGIN:VEVENT', 'UID:b', 'DTSTART;VALUE=DATE:20261218', 'DTEND;VALUE=DATE:20261219', 'SUMMARY:Blood work', 'END:VEVENT'],
    ['BEGIN:VEVENT', 'UID:c', 'DTSTART:20261217T150000Z', 'SUMMARY:Cancelled', 'STATUS:CANCELLED', 'END:VEVENT'],
    ['BEGIN:VEVENT', 'UID:d', 'DTSTART:20261201T150000Z', 'DTEND:20261201T160000Z', 'SUMMARY:Past', 'END:VEVENT'],
    ['BEGIN:VEVENT', 'UID:e', 'DTSTART:20270301T150000Z', 'SUMMARY:Too far', 'END:VEVENT'],
  ), TZ);
  const up = upcoming(events, now);
  assert.deepEqual(up.map((e) => e.title), ['Dr. Singu, follow-up', 'Blood work']);
  assert.equal(up[0].start, '2026-12-16T15:30:00.000Z');
  assert.equal(up[0].location, '7558 SW 61st Ave; Unit 1');
  assert.equal(up[1].allDay, true);
  assert.equal(up[1].start, '2026-12-18T05:00:00.000Z');
});

test('a weekday program repeats, skips a cancelled day, and honors a moved one', () => {
  const now = Date.parse('2026-12-14T12:00:00Z'); // Monday 7 AM in Florida
  const events = parseIcs(ics(
    ['BEGIN:VEVENT', 'UID:vine', 'DTSTART;TZID=America/New_York:20261211T090000', 'DTEND;TZID=America/New_York:20261211T123000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'EXDATE;TZID=America/New_York:20261216T090000', 'SUMMARY:The program', 'END:VEVENT'],
    ['BEGIN:VEVENT', 'UID:vine', 'RECURRENCE-ID;TZID=America/New_York:20261217T090000',
      'DTSTART;TZID=America/New_York:20261217T100000', 'DTEND;TZID=America/New_York:20261217T130000', 'SUMMARY:The program (late start)', 'END:VEVENT'],
  ), TZ);
  const up = upcoming(events, now, 7);
  assert.deepEqual(up.map((e) => [e.start, e.title]), [
    ['2026-12-14T14:00:00.000Z', 'The program'],
    ['2026-12-15T14:00:00.000Z', 'The program'],
    ['2026-12-17T15:00:00.000Z', 'The program (late start)'],
    ['2026-12-18T14:00:00.000Z', 'The program'],
  ]);
});

test('monthly "second Tuesday", daily with COUNT, and UNTIL', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const events = parseIcs(ics(
    ['BEGIN:VEVENT', 'UID:m', 'DTSTART;TZID=America/New_York:20261013T140000', 'RRULE:FREQ=MONTHLY;BYDAY=2TU', 'SUMMARY:Monthly', 'END:VEVENT'],
    ['BEGIN:VEVENT', 'UID:d', 'DTSTART:20261201T150000Z', 'RRULE:FREQ=DAILY;COUNT=3', 'SUMMARY:Daily', 'END:VEVENT'],
    ['BEGIN:VEVENT', 'UID:u', 'DTSTART:20261201T160000Z', 'RRULE:FREQ=WEEKLY;UNTIL=20261209T000000Z', 'SUMMARY:Weekly', 'END:VEVENT'],
  ), TZ);
  const up = upcoming(events, now, 30);
  assert.deepEqual(up.filter((e) => e.title === 'Monthly').map((e) => e.start), ['2026-12-08T19:00:00.000Z']);
  assert.equal(up.filter((e) => e.title === 'Daily').length, 3);
  assert.equal(up.filter((e) => e.title === 'Weekly').length, 2);
});

test('only Tony connects the calendar; the address is checked, hidden, and the tablet reads appointments', async () => {
  const http = await import('node:http');
  const { openMemoryDb } = await import('../server/db.js');
  const { createApp } = await import('../server/app.js');
  const { hashSecret, newTotpSecret, totpCode } = await import('../server/security.js');
  const db = openMemoryDb();
  const totp = newTotpSecret();
  db.prepare("INSERT INTO users (username, display_name, role, password_hash, totp_secret) VALUES ('tony','Tony','admin',?,?)").run(hashSecret('correct horse battery'), totp);
  const soon = new Date(Date.now() + 86_400_000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const fetched = [];
  const fakeFetch = async (url) => {
    fetched.push(url);
    if (url.includes('wrong')) return new Response('<html>nope</html>', { status: 200 });
    return new Response(ics(['BEGIN:VEVENT', 'UID:x', `DTSTART:${soon}`, 'SUMMARY:Dr. visit', 'END:VEVENT']), { status: 200 });
  };
  const server = http.createServer(createApp({ db, config: { buildId: 't', cookieSecure: false, origin: '', userSessionDays: 90, caregiverPinMinutes: 15, notify: () => {}, fetch: fakeFetch } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const jar = (store = {}) => async (p, { method = 'GET', body } = {}) => {
    const res = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: Object.entries(store).map(([k, v]) => `${k}=${v}`).join('; ') }, body: body ? JSON.stringify(body) : undefined });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) store[k] = v; else delete store[k]; }
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  try {
    const tony = jar();
    await tony('/api/login', { method: 'POST', body: { username: 'tony', password: 'correct horse battery', code: totpCode(totp) } });
    const { json: { code } } = await tony('/api/devices/pairing-code', { method: 'POST', body: { name: 'tab' } });
    const tablet = jar();
    await tablet('/api/pair', { method: 'POST', body: { code } });

    assert.deepEqual((await tablet('/api/calendar')).json, { configured: false, events: [] });
    assert.equal((await tablet('/api/settings/calendar', { method: 'PUT', body: { url: 'https://calendar.google.com/x.ics' } })).status, 403);
    assert.equal((await tony('/api/settings/calendar', { method: 'PUT', body: { url: 'http://calendar.google.com/x.ics' } })).status, 400);
    assert.equal((await tony('/api/settings/calendar', { method: 'PUT', body: { url: 'https://calendar.google.com/wrong.ics' } })).status, 400);
    assert.equal((await tony('/api/settings/calendar')).json.configured, false);

    const secret = 'https://calendar.google.com/calendar/ical/private-abc123/basic.ics';
    const r = await tony('/api/settings/calendar', { method: 'PUT', body: { url: secret } });
    assert.deepEqual(r.json, { configured: true, upcoming: 1 });
    const cal = (await tablet('/api/calendar')).json;
    assert.equal(cal.events[0].title, 'Dr. visit');
    const hist = JSON.stringify((await tony('/api/history?limit=5')).json);
    assert.ok(!hist.includes('private-abc123'));
    assert.equal((await tony('/api/settings/calendar', { method: 'PUT', body: { url: '' } })).json.configured, false);
    assert.equal((await tablet('/api/calendar')).json.configured, false);
  } finally {
    server.close();
  }
});
