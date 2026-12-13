# Receiver settings inventory (NR1200, read 2026-12-12)

Source: the receiver's own settings web app, HTTPS port 10443, `GET /ajax/<section>/get_config?type=<n>` (read-only requests). Answer 500 or 400 = not on this model: hide it. In the XML, `display` is 1 not available (hide), 2 greyed out (show read-only), 3 selectable. A 423 answer means Setup Lock.

Live controls (changes the receiver pushes) use telnet; setup-only settings use the settings pages. Confirm every command on the receiver before relying on it.

## Never written (shown read-only at most, or not shown)
| Setting | Why |
|---|---|
| Reset, firmware update, Setup Lock, Remote ID | irreversible or lock-out |
| Network connection/IP (network 3, 4), Network Control back to Off In Standby, Crestron, diagnostics | can take the receiver off the network (Network Control = Always On stays the one allowed write) |
| HEOS account section | passwords, accounts |
| Speaker amp assignment, speaker configuration (speakers 2, 3) | changes what drives which terminals |
| Usage data sharing | privacy choice of the owner |

## Telnet (live), answers seen on the amp
| Query | Answer | Notes |
|---|---|---|
| `Z2?` | `Z2ON/OFF`, `Z2<source>`, `Z2<vol>`, `SVOFF` | `PWON` also turns Zone 2 on: use `ZMON` for the main zone |
| `Z2MU?` | `Z2MUOFF` | |
| `PSBAS ?` `PSTRE ?` | `PSBAS 50` | 50 = 0 dB, tone range to be confirmed |
| `PSMDAX ?` | `PSMDAX OFF` | M-DAX (Restorer) |
| `PSDELAY ?` | `PSDELAY 000` | audio delay ms |
| `MS?` | mode plus `PSDRC`, `PSLFE`, `PSBAS`, `PSTRE` | |
| `CV?` | `CVSW ON`, `CVSW 50` | subwoofer channel level, 50 = 0 dB |
| `SLP?` | `SLPOFF` | sleep timer |
| `STBY?` | `STBY15M` | auto standby |
| `ECO?` | `ECOOFF` | |
| `DIM ?` | `DIM BRI` | front display brightness |
| `MSSMART ?` | `MSSMART0` | Smart Select; recall stores a volume |
| `TPAN?` `TMAN?` | tuner preset, mode, frequency | |
| `SD?` `SSINFAISSIG ?` | input mode, audio signal | |
| `PSTONE CTRL ?` `PSSWL ?` `PSLFE ?` `PSDRC ?` `PSMULTEQ: ?` `PSDYNEQ ?` `PSDYNVOL ?` `PSREFLEV ?` `PSFRONT ?` `PSBAL ?` | no answer to the query | `PSMULTEQ`, `PSDYNEQ`, `PSDYNVOL`, `PSREFLEV`, `PSHEQ`, `PSDELAY`, `PSMDAX` are pushed after a source change |

## Settings pages (type: content, state read)
| Section | Type | Content | Class |
|---|---|---|---|
| audio | 2 | center level | loudness |
| audio | 5 | M-DAX (Restorer) off/low/medium/high | safe |
| audio | 6 | audio delay, auto lip sync | safe |
| audio | 7 | volume scale, limit (off/60/70/80), power-on level, mute level | loudness |
| audio | 9 | Audyssey: MultEQ, Dynamic EQ, reference level offset, Dynamic Volume, LFC | loudness (Dynamic Volume, offset) |
| audio | 3, 4, 8, 10, 11, 12 | not on this model | hidden |
| general | 2 | language | safe |
| general | 3 | ECO, power-on default, on-screen display, auto standby | safe |
| general | 4 | Zone 2 setup: bass, treble, high-pass, channel levels, volume limit, power-on volume, mute level | loudness |
| general | 6 | zone names | safe |
| general | 7 | Smart Select names | safe |
| general | 10 | front display dimmer | safe |
| general | 11 | firmware update options | read-only |
| general | 12 | device information | read-only, personal data: never stored or logged |
| general | 17 | auto standby per zone | safe |
| general | 13, 15, 16 | remote id, setup lock, reset | never |
| inputs | 2 | input assignment | read-only |
| inputs | 3, 4 | source rename, hide | safe |
| inputs | 5 | source level | loudness |
| inputs | 6 | input select mode (auto/HDMI/digital/analog) | safe |
| network | 2, 4, 6, 7 | information, settings, name, diagnostics | read-only, personal data |
| network | 5 | Network Control | existing |
| network | 9 | AirPlay on/off | safe |
| speakers | 4 | distances | cut for now |
| speakers | 5 | channel levels | loudness |
| speakers | 6, 7, 10 | crossover, bass/LFE, subwoofer | cut for now |
| speakers | 8 | front speaker | safe |
| video | 3 | HDMI setup (audio out, pass-through, control, ARC, power saving) | safe, but can blank the TV: confirm |
| video | 4, 8, 9 | output, 4K format, TV format | cut for now |
| video | 7 | on-screen display (volume, info, now playing) | safe |

Value meanings come from the receiver's own scripts (for example M-DAX: 1 off, 2 low, 3 medium, 4 high) and are encoded in the catalog code with a test per setting.

## Built so far (receiver settings sheet)
Speakers A/B (main screen), receiver volume limit (only at or below the app limit), on-screen display (volume, info, now playing), auto lip sync (writable), Audyssey MultEQ, Dynamic EQ, Reference level offset and Dynamic Volume (shown read-only on this receiver because the Audyssey measurement was never run; writable on one where it was). Telnet: bass, treble, subwoofer level, M-DAX, sleep timer, display, ECO, auto standby. Everything else in the tables above is still to build, in this order of value: source level and zone names, HDMI/OSD, AirPlay, Smart Select names, speaker levels.

## Loudness rule for all writes
The app never writes an absolute loudness value. A write that can make the receiver louder is clamped to the soft ceiling, or is relative and bounded; lowering is allowed, except by a volume step while muted (or not known to be unmuted) above the ceiling, because a step unmutes. A Smart Select preset's volume cannot be read beforehand, so the recall is muted and unmuted only if the volume then read is at or below the ceiling. After such a write the volume is read back and shown. Every rule has a test, and is tried on the real receiver with main volume at most 15.
