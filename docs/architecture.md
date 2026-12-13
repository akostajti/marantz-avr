# Architecture

```
src/core/          pure TypeScript: protocol, state, volume guard, connection, discovery, controller
src/transport/     Transport interface; Node implementation; browser-to-devbridge client; phone (Capacitor)
src/ui/            React: one screen and bottom sheets
tools/simulator/   fake NR1200 (telnet + HTTP, fault injection)
tools/devbridge/   Node process giving the browser build network access (development only)
plugins/marantz-net/  Swift (NWBrowser, NWConnection, URLSession); Kotlin later
ios/                  Capacitor 8 project (Swift Package Manager)
```

The core only knows `Transport` (`browse`, `connectTcp`, `httpGet`, `localSubnet`). On the phone `src/transport/capacitor.ts` calls the plugin. It holds a socket's events until `connectTcp` has returned, and the plugin passes on complete CR-terminated lines only. Settings are kept in Capacitor Preferences, read once at start (`src/transport/storage.ts`); if they cannot be read, the lowest volume limit applies. A new page first closes whatever an earlier one left open (`reset`).

## Discovery
In parallel:
1. The saved receiver is verified and connected to straight away.
2. Bonjour browse of `_airplay._tcp`, `_http._tcp`, `_raop._tcp`, `_spotify-connect._tcp`.
3. While not connected, or while the receiver list is open, a sweep of the local /24 on port 8080: first after 4 s (at once when the list is opened), then every 20 s. A receiver found only by the sweep is chosen automatically once a pass has finished; until then the screen offers it.
4. Manual IP.

Every candidate must return a valid `Deviceinfo.xml`. **Identity is that file's `MacAddress`.** Never compare it with a MAC from Bonjour or HEOS: those report another interface.

## Connection
`connecting → connected ⇄ reconnecting`. "Connected" starts with the first recognised reply, not with the TCP handshake.
- Commands are paced 60 ms apart.
- 5 s of silence sends a heartbeat; 2 s without an answer drops the socket.
- Backoff 0.25, 0.5, 1, 2, 4 s.
- Before every attempt, first connect and reconnects alike, the receiver at the address is verified over HTTP. No telnet socket is opened to an unverified or different device.
- Volume and mute are cleared on disconnect, so a stale level is never used.
- The app disconnects in the background or offline, and re-reads everything on return.

HTTP polling as a state fallback was planned and is **not built**: telnet delivers state and commands. Revisit if the amp test shows telnet to be unreliable.

## Security
- The receiver's interfaces are unauthenticated cleartext, so the app only accepts private IPv4 addresses and `.local` names.
- Device replies are untrusted: size limits, no XML entity expansion, names are length-limited and rendered as text.
- The receiver's settings pages (port 10443) use a self-signed certificate. It is accepted only for that port on a LAN address (`src/transport/node.ts`, `HttpGet.swift`). Someone on the LAN could impersonate the receiver there, as they already can on the cleartext ports.
- `src/core/setup.ts` reads Network Control and can set it to Always On; it writes nothing else.
- The devbridge listens on 127.0.0.1, accepts only the dev server's origin, and only reaches port 23, `Deviceinfo.xml` and the two Network Control requests on LAN hosts. With `--sim` it reaches only the fake. It is never shipped.

## Run
Node 24 (`nvm use`).
```
npm install
npm run sim     # devbridge with the fake receiver
npm run dev     # http://127.0.0.1:5173
npm run bridge  # instead of sim: the real network
npm test && npm run typecheck && npm run build
(cd plugins/marantz-net && xcodebuild test -scheme MarantzNet -destination 'platform=iOS Simulator,name=iPhone 17')
npm run build && npx cap sync ios   # then build in Xcode 26.3 (ios/App/App.xcodeproj)
```
The phone build never accepts the fake on 127.0.0.1. To try the app against it in the simulator, build the web part with `NODE_ENV=development npx vite build`, and rebuild with `npm run build` afterwards.
Fault controls for the fake: `curl 127.0.0.1:8765/sim/standby` (also `drop`, `silent/on`, `silent/off`, `volume/50`, `log`).
