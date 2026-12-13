# Apple Watch app: design

Status: design only, nothing built. Scope: **volume and source** (no power, mute, Zone 2 or settings).

## The one constraint
The watch cannot talk to the receiver itself. Apple's TN3135 allows a normal watchOS app only URLSession-level networking: no telnet (raw TCP) and no Bonjour. For plain HTTP to a LAN address, an Apple engineer answered that it "won't work by default" ([forum 785846](https://developer.apple.com/forums/thread/785846)). The simulator does allow it, so only a real watch counts.

So the watch is a second screen of the iPhone app:

```
watch (SwiftUI) <-- WatchConnectivity --> iPhone app (the one controller) <-- telnet/HTTP --> receiver
```

It needs the iPhone nearby and reachable. It is not a standalone remote.

## Screens
Mockups: private design canvas "Marantz remote for Apple Watch".

| State | Shows | Controls |
|---|---|---|
| Volume (main) | source name, confirmed level | crown, − and +, source button |
| Source | renamed names, unused ones hidden, current one ticked | tap a row; returns to main |
| At the limit | "Limit 60. Tap + to go higher" | crown stops; + goes on, deliberately |
| Muted | dimmed level, "Muted · a step unmutes" | as main |
| Muted above the limit | "Lower it on the receiver" | volume off |
| Connecting | dimmed, last level not shown | off |
| iPhone not reachable | message | none |
| Receiver off | message | none |

## Volume rules
The phone app's guard decides every step; the watch has no volume logic that could disagree with it.
- The watch sends only `up` or `down`, never a level.
- The crown uses detents: one detent is one step (0.5), one step in flight at a time. Detents turned meanwhile are **discarded**, so a fast spin cannot add up to a jump or keep going after the hand stops.
- The crown never goes above the limit. Only separate taps on + do, under the phone's existing rule (warning first, then a tap at least 300 ms later).
- The watch shows only the level the receiver confirmed. A haptic marks the limit.
- Muted: a step unmutes on this receiver, so the screen says so. Muted above the limit, or mute not yet known: no steps.

## Messages
Watch to phone: `hello`, `step {up|down, fromCrown}`, `source {code}`, each with an id and send time.
Phone to watch: `{link, receiverName, power, volume, muted, ceiling, source, sources[]}`, as the reply and as a push on change.

- Commands use `sendMessage` only. Never `transferUserInfo` or application context, which deliver later: commands are never queued.
- The phone drops a command older than 1 s. No reply in 2 s: the watch shows "Connecting" and does not resend.
- `source` accepts only a code from the phone's current list, and nothing in standby.
- Input names are device input: shown as plain text, truncated.
- The watch stores nothing.

## Open risk: does the phone answer from the background?
A message from the watch can wake the iPhone app in the background. Our controller is TypeScript inside the Capacitor web view, and nothing shows that it runs, connects and verifies in that wake window. **Spike this first**, with the phone locked in a pocket:
1. Web view runs when woken: keep one controller (preferred).
2. It does not: a small native Swift controller on the phone for volume and source. That duplicates the safety rules, so both must pass the same test cases.
3. Separately, try HTTP to port 8080 from the watch itself. If it works on real hardware, a standalone mode becomes possible (`MainZoneXmlStatusLite` reads state, `formiPhoneAppDirect` sends commands). Do not design around it.

Until the spike passes, the honest behaviour is "Open the remote on iPhone" whenever the phone side is not live.

## Order of work
1. Upgrade, then iOS phase 3 (the watch app depends on the phone's native network plugin).
2. Spike above.
3. Watch target (SwiftUI) and the bridge on the phone.

To check once Xcode is installed: the watch's watchOS version is supported by that Xcode; a free Apple ID installs the watch app (expect the same 7-day expiry).
