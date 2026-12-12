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

## 6. Balance on the tablet

The "A Balance meditation" lifeline has an **Open Balance** button that starts the Balance app on the tablet (package `com.elevatelabs.geonosis`, through Fully's JavaScript interface, which is already on from step 3). Opening it is logged. When she presses Home, she's back at the app's home screen. Until Balance is installed, the button says it didn't open and logs nothing.

1. **Leave kiosk mode for a moment.** Swipe in from the left edge, enter the kiosk exit PIN, and tap **Exit** (or turn off Kiosk Mode > Enable kiosk mode).
2. **Install Balance.** Open the Play Store and install **Balance: Meditation & Sleep** (by Elevate Labs). The tablet needs a Google account for this. Any family account works.
3. **Sign her in once.** Open Balance and sign in with the same account she uses on her phone, so her meditations and subscription carry over. Then open one meditation to check it plays.
4. **Quiet its notifications.** Android Settings > Notifications > App notifications > Balance: off. The app should never nag her.
5. **Allow it in kiosk mode.** Fully Settings > Kiosk Mode > **App Whitelist**: add `com.elevatelabs.geonosis`. Fully usually allows apps it starts on its own, but listing it makes sure.
6. **Show the Home button.** Android Settings > Display > Navigation bar > **Buttons** (not swipe gestures), so there is a real Home button at the bottom. Her steps tell her to press it to come back.
7. **Leave "Regain Focus After Idle Time" off** (Fully Settings, search "regain"). If it's on, Fully can cut into a long meditation.
8. **Turn kiosk mode back on**, the same way as in step 3. If Android asks for a Home app, pick Fully and tap Always.

**Check:**
- On the tablet, tap Help me feel calmer > A Balance meditation > **Open Balance**. Balance opens.
- Start a meditation, then press **Home**. The tablet comes back to the app's home screen, and the status bar and app list stay locked.
- Open Balance again and press **Back** until you leave it. You land on the app's home screen.
- Start a meditation and let the screen go dark (or press power), then wake it. Note what shows (Balance or the home screen) and tell Claude if it's confusing for her.
- On Dad's phone, today's log shows "Lifeline: A Balance meditation" for each open.
