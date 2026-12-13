# Implementation plan

| Phase | Content | Exit criteria | Status |
|---|---|---|---|
| 1 Core | scaffold, fake receiver, protocol, state, discovery, reconnect | tests pass | built |
| 2 UI | screen and states, devbridge | browser run, UI review | built |
| Amp test | check the assumptions in `protocol-notes.md` | checklist below | done 2026-12-11 |
| Network Control (added after the test) | read the setting, warn, set Always On | tests, review | built |
| 3 iOS | Swift plugin, device build | acceptance table in `requirements.md` | not started |
| 4 Zones | Zone 2 (built, M1 PR1), speaker A/B | | |
| 5 Audio | tone, subwoofer, M-DAX, sleep timer, display, ECO, auto standby (built, M1 PR2); speaker A/B built; Smart Select built (muted recall, volume read back) | | |
| 6 Setup | settings the receiver reports: framework and first settings built (M3 PR); more to add from `settings-inventory.md` | | |
| 7 Media | HEOS now-playing and transport | | |
| 8 Android | Kotlin plugin | | |
| 9 Watch | volume and source through the iPhone (`apple-watch.md`); after phase 3 | | designed |

Release 1 = phases 1–3. One PR per phase, `/code-review medium` on each.

## Amp test (2026-12-11)
Done on the NR1200; results in `protocol-notes.md`. Starting state restored afterwards. Network Control was changed to Always On at the owner's request.

Not covered: power-cycle at the mains (the owner switched to standby instead), the official app alongside (it did not connect), and a new IP address.

## Known gaps
- Not tried: real touch, VoiceOver, Safari/WKWebView, iOS text sizing.
- The devbridge does not get the receiver's Bonjour answer; first discovery then relies on the address sweep and took over 16 s (target 5 s). Check Bonjour with the iOS transport first; if it also fails, the sweep must get faster.
- The new settings request over HTTPS has not run through the app against the real receiver.
- `npm audit` reports `tar` inside `@capacitor/cli` (build tool only, not shipped); `npm audit fix` did not change it.
- No volume change is shown until the receiver confirms it.
- Minor review findings left open:
  - a swipe that starts on a volume key and scrolls the page still sends one step;
  - with Zone 2 on, Turn off still asks although the receiver would stay on the network;
  - with two receivers where only one answers Bonjour, that one is chosen without asking;
  - after raising the volume limit to 98, the 5-step buttons skip 60;
  - "Not turned off. Try again." can be hidden by the reconnecting status;
  - closing the Receiver sheet while a manual address is being checked does not cancel it;
  - a receiver without the settings page would ask "could not check" on every Turn off;
  - turn-off timing needed several review rounds: keep its rule (send without asking only on a fresh "Always On");
  - the receiver's setting is still changed if "Turn off?" is closed while "Changing…" is shown;
  - a closed sheet can drop keyboard focus if its opener is gone or disabled;
  - a limit hint can outlive a disconnect, and says "Tap +" to keyboard users too;
  - the status can stay "Searching…" after a different device at the saved address goes offline;
  - the first-reply timer assumes no data arrives before the connect call returns (check in the phase 3 transport), and has no test.

## Before phase 3 (owner)
- Free at least 50 GB (estimate; 17 GB free on 2026-12-11).
- Update macOS 15.1 to the latest Sequoia. The Mac (MacBookPro15,1) is believed unable to run macOS 26.
- Install Xcode 26.3 (reported as the last 26.x for Sequoia; secondary source).
- Enable Developer Mode on the iPhone and hold iOS 27.

If Xcode 26 cannot install or reach the iPhone: build on another Mac, or do Android first.

## Phase 3 state (2026-12-13)
Built: the plugin, the phone transport, stored settings, haptics, `Info.plist`, a dark launch screen. Builds for simulator and device (unsigned). In the iOS 26.3 simulator against the fake: connects, shows state, drops the socket in the background and reconnects on return; Bonjour results arrive.

Verified on the iPhone 15 Pro (iOS 26.6.2) with the receiver on a network cable: install (free personal team, expires after 7 days), discovery, name and state shown, a volume step, a source change, following the volume knob, reconnecting after a minute in the background.

Not verified: a denied local-network permission, the self-signed settings pages on port 10443, haptics, the 20 cold launches and launch time. Known fault: the "Choose receiver" button sits against the checklist text. The app icon is still Capacitor's.

With the receiver on Wi-Fi, the phone (and at times the Mac) could not reach it although the router listed it; the cause was not found.

## Phase 3 tasks
1. Spike on the iPhone: Bonjour browse and one TCP connection.
2. `Info.plist`: `NSLocalNetworkUsageDescription`; `NSBonjourServices` listing exactly the four browsed types (a missing one fails silently). Confirm cleartext HTTP to port 8080 is allowed.
3. `plugins/marantz-net` implementing `Transport` (including the self-signed exception for port 10443); report a denied permission as `permission-denied`; local subnet for the sweep.
4. Replace the devbridge transport in `src/main.tsx`; Capacitor Preferences instead of `localStorage`; haptics.
5. Keep Capacitor on 8.x (9 needs Xcode 27).

## Risks
| Risk | Response |
|---|---|
| Standby makes the receiver unreachable | show the checklist; document the setting |
| Pushes do not arrive | poll `MV?`/`PW?` on a short interval |
| Free-account install expires weekly | accept, or buy the developer account |
| Toolchain cannot reach the iPhone | fallback above |
