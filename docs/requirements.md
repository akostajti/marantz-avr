# Requirements

## Scope
A LAN-only remote for one household's Marantz receiver. Reference device: NR1200 (stereo, 2 zones, speaker A/B, HEOS).

## Functional

### Release 1 (must)
| Id | Requirement |
|---|---|
| F1 | Find receivers automatically; list only devices that serve the receiver API |
| F2 | Remember the last receiver by its identity, not its address; connect to it on launch |
| F3 | Add a receiver by IP address |
| F4 | Main-zone power on/off |
| F5 | Volume up/down in 0.5 steps, shown on the receiver's 0–98 scale; mute |
| F6 | Select source, shown with the names set on the receiver; unused inputs hidden |
| F7 | Select sound mode (Stereo, Direct, Pure Direct) |
| F8 | Follow changes made by the physical remote or other apps |
| F9 | Soft volume ceiling (default 60, adjustable 30–98) |
| F10 | If the receiver would leave the network in standby: say so, ask before turning it off, and offer to set Network Control to Always On |
| F11 | Zone 2: power, volume (own steps and guard), mute, source (only those the receiver accepts) |
| F12 | Apple Watch: volume and source through the iPhone app (`apple-watch.md`; later, not built) |

### Later
Zone 2 and speaker A/B; tone, balance, subwoofer; Smart Select; sleep timer; setup settings; HEOS now-playing and transport; Android.

## Rules
- Volume is only changed by relative steps. A held button stops at the ceiling; that stop is the warning, and going higher takes separate taps, the first at least 300 ms after letting go.
- After a raise that was never confirmed, the level is read again before the next raise.
- Nothing is changed while the main zone is in standby, except turning it on.
- At most two volume steps may be unconfirmed at a time.
- Commands are dropped, never queued, while not connected.
- The app writes only settings on an allowlist (`docs/settings-inventory.md` names the classes). Network Control = Always On is written only when the user asks, after checking the receiver's identity; it may be set while the main zone is in standby, which is when it matters. Reset, firmware update, Setup Lock, Remote ID, network/IP settings, HEOS account and speaker assignment are never written.
- Nothing that changes loudness is written as an absolute value: it is clamped to the soft ceiling, or relative and bounded. Zone 2 uses its own steps (1) and the same ceiling, and is turned on only when its stored level is known and within the ceiling.
- Zone 2 works while the main zone is off, but not while the whole receiver is in standby.
- The app never switches by itself from the saved receiver to a different one.

## Non-functional (proposed targets, not yet measured on a phone)
| Case | Target |
|---|---|
| Launch to controllable, known receiver | ≤ 2 s |
| First discovery | ≤ 5 s, 20 of 20 cold launches |
| Recovery after foregrounding, Wi-Fi return, receiver restart | ≤ 5 s, no user action |
| Receiver gets a new IP | found again automatically |
| External change shows in the app | ≤ 2 s |
| 7 days of normal use | no manual refresh or forced restart |

In standby with Always On, waking from the app took 0.4 s in the amp test.

## Constraints
- iOS install with a free Apple ID expires every 7 days.
- SSDP needs Apple's multicast entitlement, which a free account lacks; the NR1200 did not answer SSDP anyway.
- No accounts, cloud, analytics or health data. Stored on the device: receiver identity, address, volume ceiling.

## Parity inventory
Features the NR1200 reports in its capability XML, which is what "everything the Marantz app does" means here. The official app was not examined screen by screen: do that before phase 4.

| Feature | Phase |
|---|---|
| Power, volume, mute, input select, sound mode | release 1 |
| Zone 2 power/volume/source, All Zone Stereo, speaker A/B | 4 |
| Tone control, balance, subwoofer, M-DAX (Restorer), DRC, audio delay | 5 |
| Smart Select 1–4, sleep timer, tuner presets, CD/Blu-ray transport | 5 |
| ECO, front display dimmer, Bluetooth transmitter, source rename/hide, zone rename, video select, HDMI setup, network info, firmware, setup lock | 6 |
| Network/HEOS playback | 7 |
