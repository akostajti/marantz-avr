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
Mockups: private design canvas "Marantz remote for Apple Watch". The table is newer: where they differ (limit wording; checking, recalling and maximum states are not drawn), follow the table.

| State | Shows | Controls |
|---|---|---|
| Volume (main) | source name, confirmed level | crown, − and +, source button |
| Source | scrolling list, renamed names, unused hidden, current one ticked, long names truncated | crown scrolls; a tap picks and returns |
| Source waiting | the new name with "…", dimmed, until the receiver confirms; on failure the old name returns | volume as main |
| Limit reached | "Limit 60 reached · go higher on iPhone" | crown up and + do nothing |
| Above the limit | level and "Above limit 60" in red | crown down and − |
| Muted | dimmed level, "Muted · tap − or + to unmute"; at the limit "tap − to unmute" | − and + only; **crown off** |
| Muted above the limit | "Muted above 60. Lower it at the amp." | volume off |
| Connecting | no level, no source name | off |
| Checking volume (a raise was never confirmed) | last level dimmed, "Checking volume…" | + off until the level is read again; − works |
| Smart Select recall running on the phone | "Recalling preset…" | volume and source off (the phone answers `busy`) |
| Receiver at its own maximum | level, "Maximum" | crown up and + do nothing |
| Open the remote on iPhone | phone reachable, app not serving | none |
| iPhone not reachable | message | none |
| No receiver set up | message | none |
| Receiver off | message | none |

Layout: one number size (56 pt at 46 mm, 44 pt at 41 mm) over a fixed two-line message slot, so nothing jumps between states. Buttons at least 44 pt. In the build: the system navigation bar for the source screen, the bottom-bar placement so the buttons follow the rounded corners, SF Compact for small text, and text that scales down for large Dynamic Type. **40 mm has no room for the message states as drawn**: mock it up before building.

## Volume rules
The phone app's guard decides every step; the watch has no volume logic that could disagree with it.
- The watch sends only `up` or `down`, never a level.
- Crown: react to each detent, never to the accumulated rotation value. One detent is one step (0.5), one step in flight at a time; detents turned meanwhile are **discarded**, so a fast spin cannot add up to a jump or keep going after the hand stops. A small ▲/▼ shows a step is pending. Expect only a few steps a second.
- The crown is for volume on the main screen only. On the source list it scrolls, and any turn left over on returning is thrown away.
- The crown does nothing while muted (a step unmutes, and a sleeve can turn it), while mute is not yet known (the phone refuses a crown step unless mute is confirmed off), while the screen is dimmed (`isLuminanceReduced`) or on the turn that wakes it. The buttons are ignored while dimmed too, and the level is hidden there because it may be old.
- **The watch never goes above the limit.** Going higher is done on the iPhone, with its warning and second tap. So the watch has no warning state and no double-tap timing, and a watch tap never arms or uses the phone's warning.
- Watch buttons do not repeat: one tap is one step.
- The watch shows only the level the receiver confirmed. The crown's own detent haptic is off; a light haptic marks each confirmed step and a different one the limit.
- A watch step is the phone's normal `stepVolume` (connected, main zone on, level known, no unconfirmed raise, no recall, unconfirmed steps counted) with these added: mute is known, a step up ends at or below the limit, a muted level is not above the limit, and, from the crown, mute is off.
- After a step taken while muted the phone asks `MU?`: that the receiver reports the unmute by itself is assumed, not checked (`protocol-notes.md`). Check it on the amp.

## Messages
Watch to phone: `hello`, `ticket`, `step {up|down, fromCrown, ticket}`, `source {code, ticket}`, each with an id.
Phone to watch: `{link, receiverName, standby, volume, volumeMax, volumeStale, muted, ceiling, recalling, source, sources[]}`, as the reply and as a push on change. `standby` is the phone's own `isStandby`, so main zone off with Zone 2 on counts. A reply to a command also carries its id and outcome: `sent`, `limit`, `max`, `muted`, `busy`, `stale`, `unavailable` or `dropped`.

- One command at a time. It ends only with the reply to its own id (a change from elsewhere does not end it), or after 2 s, when the watch drops it, does not resend, and sends `hello`. The phone replies `sent` to a step only once the receiver has confirmed it, or `stale` after 1 s without.
- "Source waiting" ends when a state confirms the chosen source. An outcome other than `sent`, or 2 s without confirmation, brings the old name back.
- When the screen wakes or the iPhone stops being reachable, the watch clears the level and source and disables controls until a fresh `hello` reply arrives: a push may have been missed. While the screen is active it repeats `hello` with backoff until answered, and sends one when the iPhone becomes reachable again.

- Commands use `sendMessage` only. Never `transferUserInfo` or application context, which deliver later: commands are never queued.
- Old commands are not run, and no clocks are compared: before each command the watch asks for a one-time `ticket`, and the phone runs only a command that returns it within 1 s of issuing it. The watch gives up on a ticket that took more than 1 s to arrive. The spike measures both delays.
- `source` accepts only a code from the phone's current list, and nothing in standby.
- Input names are device input: shown as plain text, truncated.
- The watch stores nothing.

## Open risk: does the phone answer from the background?
A message from the watch can wake the iPhone app in the background. Our controller is TypeScript inside the Capacitor web view, and nothing shows that it runs, connects and verifies in that wake window. **Spike this first**, with the phone locked in a pocket:
1. Web view runs when woken: keep one controller (preferred).
2. It does not: a small native Swift controller on the phone for volume and source. That duplicates the safety rules, so both must pass the same test cases.
3. Separately, try HTTP to port 8080 from the watch itself. If it works on real hardware, a standalone mode becomes possible (`MainZoneXmlStatusLite` for state, `formiPhoneAppDirect` for commands). **Both are assumed** (see `protocol-notes.md`), and it would need the same `Deviceinfo.xml` identity check, volume rules and tests as the phone. Do not design around it.

Until the spike passes, the honest behaviour is "Open the remote on iPhone" whenever the phone side is not live.

Also check on a real watch whether a crown turn that wakes the screen reaches the app.

## Changes the phone app needs
Each with tests.
- Lifecycle: today the app stops its controller when hidden (`useController`; `architecture.md`). Any watch message, `hello` included, starts it and keeps it running until 30 s pass without one, even while the app is hidden. A command that arrives before verify, connect and fresh volume and mute readings is answered `unavailable` and discarded, never held.
- A watch step path with the rule above (today `stepVolume` allows a muted step below the limit, and `repeat: true` still arms the warning).
- Ask `MU?` after a step taken while muted.
- Make `volumeStale` and `recalling` visible to the bridge (both are private today).

The spike passes only if a locked phone answers a watch message with the receiver connected.

## Order of work
1. Install Xcode 26.3, then iOS phase 3 (the watch app depends on the phone's native network plugin).
2. Spike above.
3. Watch target (SwiftUI) and the bridge on the phone.

To check once Xcode is installed: the watch's watchOS version is supported by that Xcode; a free Apple ID installs the watch app (expect the same 7-day expiry; the watch target is its own App ID, and free accounts limit App IDs and apps per device, with one forum report of a watch part failing to install).
