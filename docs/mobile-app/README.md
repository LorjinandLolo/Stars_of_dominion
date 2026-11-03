# Shipping Stars of Dominion as a phone app

The app is a shell around starsofdominion.com. The game still runs on the home
server, so game updates reach every phone without a store release, and players
connect over mobile data or wifi.

## 1. Installable web app (built)

- `app/manifest.ts`: name, icons, full-screen mode.
- `public/sw.js`: caches bundles and art, offline page, shows push alerts. It
  never touches `/api` or page HTML.
- `components/pwa/AppInstall.tsx`: registers the worker, offers install on phones.
- `components/pwa/PushToggle.tsx`: "Phone alerts" switch in the notification feed.
- `lib/push/`: urgent notes reach the ruler's phones, at most one buzz per empire
  every 5 minutes. Seat holders are not alerted. Probe: `npx tsx scripts/push-probe.ts`.

To change cached files for everyone, bump the cache names at the top of `sw.js`.

### Turn it on in production

Service workers and push need HTTPS, so test on starsofdominion.com, not a LAN
address. On the server, once:

```bash
npx web-push generate-vapid-keys
```

Put the pair in `.env` as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, then run
`scripts/deploy-server.sh`. Never replace the pair: a new one cuts off every
phone already subscribed.

### Test on real phones

- Android Chrome: install banner appears, app opens full screen, turn on alerts.
- iPhone Safari: Share, Add to Home Screen, open from the icon, turn on alerts.
  iPhones only allow push from the home screen icon, on iOS 16.4 or later.
- Trigger something urgent with the app closed and confirm the phone buzzes.

## 2. Google Play

Wrap the live site as a Trusted Web Activity with Bubblewrap. Needs Node and a
Google Play developer account ($25 once).

```bash
npm install -g @bubblewrap/cli
```

```bash
bubblewrap init --manifest https://starsofdominion.com/manifest.webmanifest
```

```bash
bubblewrap build
```

Then:

1. Run `bubblewrap fingerprint list` and put the SHA-256 value in
   `public/.well-known/assetlinks.json`. Add Play's app signing key from Play
   Console as well. Without this file the app shows a browser address bar.
2. Upload the `.aab` to Play Console.
3. Complete the content rating and data safety forms, and link a privacy policy.
4. New personal accounts must finish a closed test with outside testers before
   production. Check Play Console for the current numbers.

## 3. Apple App Store

Needs Capacitor, a Mac or cloud Mac build, and the Apple Developer Program ($99
per year). Apple can reject a plain website wrapper, so add native push through
APNs and haptics before review.

Required before submitting:

- Delete-account button inside the app.
- Report and block for player chat and messages.
- Privacy policy, and age rating covering player chat.
- If paid hosting is sold in the app, it may have to use Apple in-app purchase.
  Check current rules for your region first.

## Blocking both stores

- The galaxy map, tactical battles and the planet surface work by touch, and
  fleets merge with a button. None of it has been played on a real phone yet,
  so test feel and frame rate there first. Waypoint queuing on the surface and
  ship facing in battle still need a mouse.
- The app is only as available as the home server.
- Multi-galaxy tenancy is still the gate for paid hosting.
