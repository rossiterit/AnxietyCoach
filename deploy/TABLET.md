# Setting up Mom's tablet (Samsung Galaxy Tab A11+, Fully Kiosk Browser Plus)

## 1. The tablet itself

- Update Android and Samsung apps, join the home WiFi.
- Settings > Display: brightness high, adaptive off; font size default (the app sets its own large type).
- Settings > Notifications: turn off for everything you can.
- Remove or disable apps she doesn't need.

## 2. Install Fully Kiosk Browser and buy Plus

Install **Fully Kiosk Browser** from the Play Store, open it, and activate the Plus license (about $11, one-time for this device). Plus is what gives kiosk lock and remote admin.

## 3. Fully settings (Settings inside Fully)

| Where | Setting | Value |
| --- | --- | --- |
| Web Content | Start URL | `https://care.gotkapp.com/` |
| Web Content | Enable JavaScript interface | **On** (lets the app report battery and charging) |
| Web Browsing | Enable pull to refresh | Off |
| Web Browsing | Enable navigation buttons / address bar | Off |
| Web Zoom and Scaling | Enable zoom | Off |
| Device Management | Keep screen on | Off (she wakes it by pressing the button) |
| Device Management | Screen off timer | 10 to 15 minutes, so it doesn't go dark mid-step |
| Device Management | Launch on boot | On |
| Kiosk Mode (Plus) | Enable kiosk mode | On, with a Kiosk exit PIN that only you and Dad know |
| Kiosk Mode | Disable status bar / volume / power long-press | On |
| Remote Administration (Plus) | Enable remote admin | On, with a strong password; use from home network or Fully Cloud |
| Other Settings | Reload on screen on | Off (the app starts fresh on its own and keeps her offline copy) |

## 4. Pair the tablet with the server

1. On your laptop or phone, sign in at `https://care.gotkapp.com`, tap **Caregiver**, then **Create pairing code** with the name "Mom's tablet".
2. On the tablet, Fully opens the sign-in page. Tap **Setting up the tablet? Pair it here.** and enter the 6-digit code within 15 minutes.
3. The tablet opens the home screen. From now on it opens straight to the app; no sign-in screens reach Mom.

If the tablet is lost or replaced: Caregiver > Tablets > **Remove**, then pair the new one.

## 5. Check

- Lock and wake the tablet: it returns to the home screen.
- Tap **Caregiver**, enter the PIN, change the welcome message, tap **Done**. Wake again: the new message shows.
- In your Caregiver > Tablets list, the tablet shows "last seen", battery, and "up to date".
- Phase 1 done-test: from home, change the welcome message on your phone; lock and wake the tablet; it shows the new text.
