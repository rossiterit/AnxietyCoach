# Setting up Mom's tablet (Samsung Galaxy Tab A11+, Fully Kiosk Browser Plus)

## 1. The tablet itself

- Update Android and Samsung apps, join the home WiFi.
- Settings > Display: brightness high, adaptive off; font size default (the app sets its own large type).
- Settings > Notifications > App notifications: turn off everything you can, and turn on Do not disturb.
- Settings > Display > Screen timeout: 10 minutes. This, not Fully, decides when the screen goes dark.
- Remove or disable apps she doesn't need.

## 2. Install Fully Kiosk Browser and buy Plus

Install **Fully Kiosk Browser** from the Play Store, open it, and allow each permission it asks for. Then buy the Plus license ($10.99, one-time for this device). Plus is what gives kiosk lock and remote admin.

The purchase is in Fully's **side menu** (swipe in from the left edge), not inside Settings. You can pay through Google Play or Paddle. It activates right away, tied to the device ID, with no key to enter. You can also buy it on a laptop from [Fully's license page](https://www.fully-kiosk.com/docs/en/legal/fully-plus-license) with the tablet's device ID.

## 3. Fully settings (left-edge swipe > Settings)

If a setting has moved, use the search at the top of Fully's Settings.

| Where | Setting | Value |
| --- | --- | --- |
| Web Content | Start URL | `https://care.gotkapp.com/` |
| Advanced Web Settings | Enable JavaScript Interface | **On** (lets the app report battery and charging) |
| Web Browsing | Enable pull to refresh | Off |
| Toolbars and Appearance | Address bar, navigation bar, action bar | Off |
| Web Zoom and Scaling | Enable zoom | Off |
| Device Management | Keep screen on | Off (she wakes it by pressing the button) |
| Device Management | Launch on boot | On |
| Kiosk Mode (Plus) | Enable kiosk mode | On, with a Kiosk exit PIN that only you and Dad know. Set this last. When Android asks for a Home app, pick Fully and tap Always. |
| Kiosk Mode | Disable status bar / volume / power long-press | On |
| Remote Administration (Plus) | Enable remote admin | On, with a strong password; use from home network or Fully Cloud |
| Web Auto Reload | Reload on screen on | Off (the app starts fresh on its own and keeps her offline copy) |

## 4. Pair the tablet with the server

1. On your laptop or phone, sign in at `https://care.gotkapp.com`, tap **Caregiver**, then **Create pairing code** with the name "Mom's tablet". While you're there, set the **caregiver PIN** under Tablet settings. The tablet's Caregiver button won't work until one is set.
2. On the tablet, Fully opens the sign-in page. Tap **Setting up the tablet? Pair it here.** and enter the 6-digit code within 15 minutes.
3. The tablet opens the home screen. From now on it opens straight to the app; no sign-in screens reach Mom.

If the tablet is lost or replaced: Caregiver > Tablets > **Remove**, then pair the new one.

## 5. Check

- Lock and wake the tablet: it returns to the home screen.
- Try the status bar, Home, Back and holding power: each does nothing or returns to the app. Restart (Fully menu > Device Management > Reboot): it starts straight into the app.
- Tap **Caregiver**, enter the PIN, change the welcome message, tap **Done**. Wake again: the new message shows.
- In your Caregiver > Tablets list, the tablet shows "last seen", battery, and "up to date".
- Phase 1 done-test: from home, change the welcome message on your phone; lock and wake the tablet; it shows the new text.

## 6. Balance (on her phone, not the tablet)

As of 12-13, Mom uses Balance on her own phone. The tablet's "A Balance meditation" lifeline shows the steps and has an **I did this** button that logs the session; it no longer opens anything on the tablet.

If Balance was set up on the tablet earlier, you can tidy up (optional, any time):
1. Leave kiosk mode (left-edge swipe, kiosk exit PIN, **Exit**).
2. Fully Settings > Kiosk Mode > **App Whitelist**: remove `com.elevatelabs.geonosis`.
3. Uninstall Balance from the tablet, or leave it; Mom can't reach it from the kiosk either way.
4. Turn kiosk mode back on. If Android asks for a Home app, pick Fully and tap Always.

The navigation bar Buttons setting can stay as it is.

**Check:** Help me feel calmer > A Balance meditation shows the phone steps and **I did this**. Tap it, and Dad's phone shows "Lifeline: A Balance meditation" in today's log.

## 7. Working without WiFi

The tablet keeps its own copy of Mom's side of the app, so it opens and works anywhere. The copy refreshes at each wake on WiFi. In Fully's Settings (use the search at the top), check once:

| Setting | Value | Why |
| --- | --- | --- |
| Wait for Network Connection | **Off** | If on, Fully won't open the app after a restart until there's a connection |
| Load Error URL on Disconnection, Custom Error URL | Off / empty | Would replace the app with an error page |
| Auto Reload on Screen On, Network Reconnect, Internet Reconnect | Off | The app catches up by itself, without losing her place |
| Delete Cache, Webstorage, Cookies on Auto Reload | Off | These would erase the copy, unsent taps, or the pairing |

**Check (do this at home before relying on it):**
1. On WiFi, wake the tablet, wait half a minute, and open **Doctor's mode**. The small print under Current medicines says "Ready to use without WiFi: copy saved today at …".
2. Turn WiFi off (leave kiosk mode, swipe down) and **restart the tablet**. The app should open to Home with "No WiFi. Everything here still works."
3. Open Doctor's mode: the medicines show, with the date of the saved copy. Open Today's pills, check a box, and uncheck it.
4. Turn WiFi back on. Within a minute the note disappears.

**Before an appointment:** wake the tablet at home on WiFi for half a minute, so the copy is fresh.

**Or use a phone's hotspot:** join the tablet to the phone's hotspot once at home, and it can rejoin whenever the hotspot is on. Guest WiFi at an office often needs a sign-in page, which kiosk mode won't show; the saved copy or a hotspot is easier.

If the tablet is lost: Caregiver > Tablets > **Remove**. The copy is erased the next time it connects, or after 14 days without a connection.
