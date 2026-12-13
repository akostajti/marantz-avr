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
| Source | scrolling list, renamed names, unused hidden, current one ticked, long names truncated | crown scrolls; a tap picks and returns |
| Source waiting | the new name with "…", dimmed, until the receiver confirms; on failure the old name returns | volume as main |
| Limit reached | "Limit 60 reached" | crown up does nothing; + follows the limit rule below |
| Above the limit | level and "Above limit 60" in red | crown down and −; crown up does nothing |
| Muted | dimmed level, "Muted · tap − or + to unmute" | − and + only; **crown off** |
| Muted above the limit | "Muted above 60. Lower it at the amp." | volume off |
| Connecting | no level, no source name | off |
| Checking volume (a raise was never confirmed) | last level dimmed, "Checking volume…" | + off until the level is read again; − works |
| Smart Select recall running on the phone | "Recalling preset…" | volume off |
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
- Limit rule: a crown step never goes above the limit and never counts as the warning. The first + tap at the limit only warns ("Limit 60 reached"); a second tap at least 300 ms later and within 5 s goes up.
- Watch buttons do not repeat: one tap is one step, sent when the finger lifts, so the 300 ms counts from letting go and no release message is needed.
- The phone guard needs two changes before the watch can use it. A crown path that refuses above the limit and leaves the warning state untouched (today `repeat: true` still arms it). And a separate warning state for the watch, so a warning on the phone never lets a watch tap through, or the reverse.
- The watch shows only the level the receiver confirmed. The crown's own detent haptic is off; a light haptic marks each confirmed step and a different one the limit.
- Muted, or mute not yet known, above the limit: no steps (the phone's `muted` result). No steps during a Smart Select recall.
- After a step taken while muted the phone asks `MU?`: that the receiver reports the unmute by itself is assumed, not checked (`protocol-notes.md`). Check it on the amp.

## Messages
Watch to phone: `hello`, `step {up|down, fromCrown}`, `source {code}`, each with an id and send time.
Phone to watch: `{link, receiverName, power, volume, volumeMax, volumeStale, muted, ceiling, recalling, source, sources[]}`, as the reply and as a push on change. A reply to a command also carries its id and outcome: `sent`, `limit`, `max`, `muted`, `busy`, `stale`, `unavailable` or `dropped`.

- A step is pending until its outcome is not `sent`, or until the level changes; after 2 s the watch drops the mark and sends `hello`.
- "Source waiting" ends when the receiver confirms the source. An outcome other than `sent`, or 2 s without confirmation, brings the old name back.
- When the screen wakes or the iPhone stops being reachable, the watch clears the level and source and disables controls until a fresh `hello` reply arrives: a push may have been missed.

- Commands use `sendMessage` only. Never `transferUserInfo` or application context, which deliver later: commands are never queued.
- The phone drops a command older than 1 s, correcting for the difference between the two clocks (estimated from `hello`; the spike measures it and the delay of a background wake). No reply in 2 s: the watch shows "Connecting" and does not resend.
- `source` accepts only a code from the phone's current list, and nothing in standby.
- Input names are device input: shown as plain text, truncated.
- The watch stores nothing.

## Open risk: does the phone answer from the background?
A message from the watch can wake the iPhone app in the background. Our controller is TypeScript inside the Capacitor web view, and nothing shows that it runs, connects and verifies in that wake window. **Spike this first**, with the phone locked in a pocket:
1. Web view runs when woken: keep one controller (preferred).
2. It does not: a small native Swift controller on the phone for volume and source. That duplicates the safety rules, so both must pass the same test cases.
3. Separately, try HTTP to port 8080 from the watch itself. If it works on real hardware, a standalone mode becomes possible (`MainZoneXmlStatusLite` for state, `formiPhoneAppDirect` for commands). **Both are assumed** (see `protocol-notes.md`). Do not design around it.

Until the spike passes, the honest behaviour is "Open the remote on iPhone" whenever the phone side is not live.

Also check on a real watch whether a crown turn that wakes the screen reaches the app.

## Order of work
1. Install Xcode 26.3, then iOS phase 3 (the watch app depends on the phone's native network plugin).
2. Spike above.
3. Watch target (SwiftUI) and the bridge on the phone.

To check once Xcode is installed: the watch's watchOS version is supported by that Xcode; a free Apple ID installs the watch app (expect the same 7-day expiry; the watch target is its own App ID, and free accounts limit App IDs and apps per device, with one forum report of a watch part failing to install).
