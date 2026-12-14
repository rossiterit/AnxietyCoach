# Standing up AnxietyCoach on the droplet

One-time setup, in order. Commands run as root on the droplet unless noted. The app lives at **https://care.gotkapp.com** (Tony's choice, 12-10). Fill in:

| Placeholder | Meaning |
| --- | --- |
| `DROPLET_IP` | the droplet's public IP (SSH/mosh always use this) |
| `YOUR-SPACES-BUCKET` | the DigitalOcean Spaces bucket for backups |

## 1. Droplet and firewall

**Using an existing droplet** (Tony's choice, 12-10): skip creating one, and check before installing:

- Don't upgrade the droplet's shared Node (GOTK uses it). This app gets its own Node 24 side by side in `/opt/node24` (step 1a).
- `ss -ltnp | grep 8790` prints nothing; otherwise pick a free port and set it in `app.env` and the nginx config.
- Install only what's missing: `apt install -y cryptsetup s3cmd gnupg` (nginx, certbot, git, tmux, mosh are likely already there).
- Leave the existing firewall rules and nginx sites alone; in step 5 **do not** remove other sites from `sites-enabled`.
- If the droplet already sends Telegram alerts, reuse that bot in step 7.

For a new droplet:

- Ubuntu 24.04 LTS, smallest Basic size, region near Florida (NYC or ATL). Add your SSH key.
- `apt update && apt upgrade -y && apt install -y git nginx certbot python3-certbot-nginx cryptsetup s3cmd gnupg tmux mosh unattended-upgrades`
- Node: follow step 1a too. The app has **no npm dependencies**; it uses Node's built-in SQLite, which needs Node 22.13 or newer.
- Firewall: `ufw allow OpenSSH && ufw allow 60000:61000/udp && ufw allow 'Nginx Full' && ufw enable`
- SSH: keys only (`PasswordAuthentication no` in `/etc/ssh/sshd_config`).

## 1a. This app's own Node (side by side)

```bash
NODE_VER=v24.24.0   # any Node 24 LTS
curl -fsSLO https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-x64.tar.xz
mkdir -p /opt/node24 && tar -xJf node-$NODE_VER-linux-x64.tar.xz -C /opt/node24 --strip-components=1
/opt/node24/bin/node -v
```

Nothing else on the droplet changes. The app finds this Node through `PATH` in `/etc/anxietycoach/app.env`, and its systemd units start `node` from that `PATH`.

## 2. Encrypted data volume

Create a DigitalOcean Block Storage volume (1 GB is plenty), attach it to the droplet, **unformatted**. Then:

```bash
DEV=/dev/disk/by-id/scsi-0DO_Volume_<volume-name>
install -d -m 700 /etc/anxietycoach
head -c 64 /dev/urandom > /etc/anxietycoach/volume.key && chmod 400 /etc/anxietycoach/volume.key
cryptsetup luksFormat --batch-mode "$DEV" /etc/anxietycoach/volume.key
cryptsetup open "$DEV" acdata --key-file /etc/anxietycoach/volume.key
mkfs.ext4 /dev/mapper/acdata
mkdir -p /mnt/acdata
echo "acdata $DEV /etc/anxietycoach/volume.key luks,discard,nofail" >> /etc/crypttab
echo "/dev/mapper/acdata /mnt/acdata ext4 defaults,nofail,discard 0 2" >> /etc/fstab
systemctl daemon-reload && mount /mnt/acdata
```

Save a copy of `volume.key` in your password manager (`base64 /etc/anxietycoach/volume.key`). Without it, the volume can't be read.

What this protects: the volume, its snapshots, and a detached copy are unreadable without the key. The key lives on the droplet's own disk so the app restarts unattended after a reboot.

## 3. App user, code, and settings

```bash
useradd --system --home /nonexistent --shell /usr/sbin/nologin anxietycoach
install -d -o anxietycoach -g anxietycoach -m 700 /mnt/acdata/data
git clone https://github.com/rossiterit/anxietycoach /opt/anxietycoach
cd /opt/anxietycoach && PATH=/opt/node24/bin:$PATH npm test
cp deploy/app.env.example /etc/anxietycoach/app.env && chmod 600 /etc/anxietycoach/app.env
#  edit app.env: set PUBLIC_ORIGIN=https://care.gotkapp.com
git rev-parse --short HEAD > BUILD_ID
```

## 4. Service

```bash
cp deploy/anxietycoach.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now anxietycoach
curl -s http://127.0.0.1:8790/healthz      # {"ok":true,"build":"..."}
```

When a later change edits a file in `deploy/`, copy it to `/etc/systemd/system/` again and run `systemctl daemon-reload`. `deploy.sh` only updates the app code.

The first install on care.gotkapp.com (12-11) used systemd drop-ins to point at `/opt/node24` and to set the backup time zone. The units in this repo now do both, so once they're copied over, those drop-ins can be deleted (`/etc/systemd/system/anxietycoach*.d/`).

## 5. Domain and HTTPS

1. At the registrar, add an `A` record `care.gotkapp.com -> DROPLET_IP`. Wait until `getent hosts care.gotkapp.com` shows it.
2. `cp deploy/nginx-anxietycoach.conf /etc/nginx/sites-available/gotkapp.com-care`
3. `ln -s /etc/nginx/sites-available/gotkapp.com-care /etc/nginx/sites-enabled/ && nginx -t && systemctl reload nginx`
   Name it `gotkapp.com-care`, not `anxietycoach`: nginx falls back to the first enabled site in alphabetical order for unknown hostnames, and "anxietycoach" would sort ahead of GOTK's site.
   (On a brand-new droplet you can also `rm /etc/nginx/sites-enabled/default`.)
4. `certbot --nginx -d care.gotkapp.com --redirect` and check `systemctl status certbot.timer`.

## 6. Sign-ins (Tony with two-factor, then Dad)

```bash
cd /opt/anxietycoach
install -m 755 deploy/acuser /usr/local/sbin/acuser
acuser add tony "Tony" admin
acuser add dad "Dad" caregiver
acuser list
```

The `admin` add walks you through adding the account to your authenticator app. There is no sign-up page.

Then sign in at `https://care.gotkapp.com`, tap **Caregiver**, and set the caregiver PIN.

## 7. Telegram alerts

If the droplet already has Telegram wiring from another app, reuse that bot and chat. Otherwise create a bot with @BotFather and get your chat id. Then:

```bash
cat > /etc/anxietycoach/telegram.env <<'EOF'
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
EOF
chmod 600 /etc/anxietycoach/telegram.env
/opt/anxietycoach/scripts/notify.sh "Test message"
cp /opt/anxietycoach/deploy/anxietycoach-health.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now anxietycoach-health.timer
```

You'll hear about: app not answering, tablet not checked in for 6 hours, tablet battery under 15% and unplugged, and no good backup in 36 hours. Each alert is sent once, with a follow-up when it clears.

## 8. Nightly encrypted backups

1. Create a Spaces bucket (private) and a Spaces access key.
2. `s3cmd --configure -c /etc/anxietycoach/s3cfg` (endpoint `nyc3.digitaloceanspaces.com` or your region; bucket template `%(bucket)s.nyc3.digitaloceanspaces.com`). `chmod 600 /etc/anxietycoach/s3cfg`.
3. Backup passphrase: `openssl rand -base64 48 > /etc/anxietycoach/backup.key && chmod 400 /etc/anxietycoach/backup.key`. **Save it in your password manager**; backups can't be opened without it.
4. `cp deploy/backup.env.example /etc/anxietycoach/backup.env`, set `SPACES_BUCKET`, `chmod 600`.
5. Run once by hand: `/opt/anxietycoach/scripts/backup.sh`
6. `cp deploy/anxietycoach-backup.{service,timer} /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now anxietycoach-backup.timer`

Each night at about 3:15 AM Eastern (set in the timer, so the droplet's UTC clock stays as is): a consistent copy of the database and files, gzip, encrypted with AES-256, uploaded, and copies older than 30 days pruned. A failure sends a Telegram message.

Restore (also the Phase 4 restore test): `scripts/restore.sh` for the newest, or `scripts/restore.sh <file name>`.

## 9. Publishing a change

After a PR merges to `main`:

```bash
sudo /opt/anxietycoach/scripts/deploy.sh
```

It pulls `main`, runs the tests, restarts, checks health, and rolls back on failure. The tablet keeps the old version until its next wake, then switches before Mom sees anything.

## 10. Pair the tablet

See `deploy/TABLET.md`.

## 11. Email for "Email the log" (optional)

DigitalOcean blocks outgoing mail (SMTP) from droplets, so the app sends through Resend's web API instead. The free plan (100 emails a day) is plenty. Until this is done, the Log page shows **Download** only.

1. Sign up at https://resend.com.
2. **Domains > Add domain**: enter `care.gotkapp.com`. Resend shows three or four DNS records (an MX and a TXT for `send.care`, and a TXT for `resend._domainkey.care`). Add each one in Squarespace under **Domains > gotkapp.com > DNS**, then press **Verify** in Resend. It can take a few minutes up to an hour.
3. **API Keys > Create API key**: permission **Sending access**, domain `care.gotkapp.com`. Copy the key. Don't paste it in chat.
4. On the droplet:

```bash
cat > /etc/anxietycoach/mail.env <<'EOF2'
RESEND_API_KEY=re_...
MAIL_FROM=Care app <log@care.gotkapp.com>
EOF2
chmod 600 /etc/anxietycoach/mail.env
cp /opt/anxietycoach/deploy/anxietycoach.service /etc/systemd/system/
systemctl daemon-reload && systemctl restart anxietycoach
```

Then open Caregiver > See the full log > **Download or email these days**. An **Email it** button appears next to the addresses.
