# Protocol notes

## Observed on an NR1200, 2026-12-11 (status queries only)
- Bonjour: `_airplay`, `_raop`, `_spotify-connect`, `_http`. No SSDP reply, no `_heos-audio`.
- Open ports: 23 (telnet), 80, 1255 (HEOS), 8080, 10443, 60006.
- `http://<ip>:8080/goform/Deviceinfo.xml` and `formMainZone_MainZoneXmlStatusLite.xml` work; port 80 answers 403.
- Telnet replies, CR-terminated: `PW? ZM? MV? MU? SI? MS? Z2? NSFRN ? SSFUN ? SSSOD ?`. `MV?` also sends `MVMAX 98`; `SI?` also sends `SVOFF`.
- A second telnet connection was accepted.
- The capability XML does **not** list sound modes (its `SoundModeList` belongs to All Zone Stereo).


## Observed in the amp test, 2026-12-11
- `MVUP`/`MVDOWN` step 0.5 and also unmute (assumed, not checked: that the receiver then sends `MUOFF`, as the fake does); half steps read as `MV115`. `MUON`/`MUOFF` work and mute holds across source changes.
- `SI<code>` works for BD, SAT/CBL, MPLAY, GAME, AUX1, CD, PHONO, TUNER, NET and TV.
- `SIBT` is accepted from another source, but the receiver then reports `SINET`; from NET it gets no reply. Pressing Bluetooth on the physical remote also gives `SINET` (display "HEOS Music", 2026-12-11), so this amp has no Bluetooth source to select; the app does not offer one.
- Sound modes `STEREO`, `DIRECT`, `PURE DIRECT` work and the physical remote produced only these. `MSAUTO` gets no reply.
- `MS?` also returns `PSDRC`, `PSLFE`, `PSBAS`, `PSTRE`.
- Replies to one connection's queries reach every connection. Changes made with the physical remote are pushed.
- `ZMOFF` with Zone 2 off puts the receiver in `PWSTANDBY`; `ZMON` wakes it.
- With Network Control "Off In Standby" the receiver reports standby, then leaves the network (no ping) within about 15 s.
- With "Always On", telnet and port 8080 answer in standby.
- It was reachable again, and the app connected, about 2 s after its port 8080 came up.
- Settings pages: HTTPS on port 10443, self-signed. `GET /ajax/network/get_config?type=5` returns `<NetworkControl><Control>1|2</Control></NetworkControl>` (1 Always On, 2 Off In Standby); `set_config?type=5&data=<Control>1</Control>` changes it.
- The official Marantz app did not connect, with or without this app running.
- A source change sent about 11 s after waking did not stick; the same command worked later. Cause unknown.
- The devbridge's Bonjour library got no answer from the receiver although the Mac's resolver lists it.

## Zone 2 (observed 2026-12-12)
- `PWON` turns Zone 2 on as well (`ZMON`, `PWON`, `Z2ON`); the app uses `ZMON`/`ZMOFF` for the main zone and `Z2ON`/`Z2OFF` for Zone 2.
- `Z2?` answers `Z2ON|OFF`, source, volume and `SVOFF`, also while Zone 2 is off (the stored level). `Z2MU?` gives mute.
- `Z2UP`/`Z2DOWN` step by 1 and answer `Z2<level>`; a step also unmutes. `Z2MUON` does nothing while Zone 2 is off.
- Zone 2 accepts sources SAT/CBL, BD, CD, PHONO, TUNER, NET and `SOURCE` (follow main). It ignores TV, AUX1, MPLAY and GAME (no reply, source unchanged).
- Answers can arrive one query late when commands are sent at 0.7 s intervals; the app reads pushes, not replies in sequence.
- With Zone 2 on, `ZMOFF` keeps the receiver on (`PWON`, `Z2ON`); only the main zone goes off. A Zone 2 step does nothing while Zone 2 is off, so its level cannot be changed then.

## Live settings (observed 2026-12-12)
- `PSBAS UP|DOWN`, `PSTRE UP|DOWN` step by 1 and answer `PSBAS 51`; range 44-56 (50 = 0 dB). At 56 `UP` gets no reply.
- `CVSW UP|DOWN` steps by 0.5 (`CVSW 505`) and the receiver then sends a block of `CVSW`, `PSCLV`, `SSLEVC` lines.
- `PSMDAX OFF|LOW|MED|HI`, `SLPOFF|SLP010..SLP120`, `DIM BRI|DIM|DAR|OFF`, `ECOON|ECOAUTO|ECOOFF`, `STBYOFF|STBY15M|30M|60M` all work, are answered with the new value, and can be queried (`PSMDAX ?`, `SLP?`, `DIM ?`, `ECO?`, `STBY?`).
- `PSDRC AUTO|OFF` gets no reply in Stereo: not offered. `PSDELAY 010` works (audio delay), not offered yet.
- Speaker A/B: `PSFRONT SPA`, `PSFRONT SPB` and `PSFRONT A+B` switch the front speakers; the receiver answers `SSFRSDST <x>` and `PSFRONT <x>` and pushes them when the remote changes it. `PSFRONT ?` gets no answer, so the current choice is read once from the setup page (`speakers`, type 8: 1 A, 2 B, 3 A+B; the same page also accepts a write). `AppCommand.xml` answers an empty `<rx>` to everything tried.
- Smart Select: `MSSMART?` answers `MSSMART0`; see the Smart Select section below.

## Setup pages: writes (observed 2026-12-12)
- A write is `GET /ajax/<section>/set_config?type=<n>&data=<Tag>value</Tag>` with the tags the page script uses (for Audyssey: `<MultEQ>3</MultEQ>`, no outer element). It answers 200 with an empty body; the new value shows in the next read.
- Auto lip sync (`audio`, type 6, `<AutoLipSync>1|2</AutoLipSync>`): changed from the app and read back.
- Audyssey (`audio`, type 9): while `<Setup>` is 2 (measurement never run) a change answers 500 and nothing changes; Dynamic EQ and Dynamic Volume are also marked `display="2"` (greyed out). The app shows these rows read-only with that reason.
- Elements carry `display`: 1 not available (hidden), 2 greyed out (read-only), 3 selectable.

## Smart Select (observed 2026-12-12)
- `MSSMART1`..`MSSMART4` recall a preset; `MSSMART ?` answers the last one. A recall pushes a block of state (source, Audyssey, delay, `MVMAX`...). On this amp, with the amp muted, all four presets left the volume at 11.5 and mute on; they changed only the source. A preset may still carry a volume, so the app mutes first, recalls, reads the volume, and unmutes only within its limit. It asks the volume twice, because a pushed line can be an early one; volume keys and unmute are refused while it runs.

## Setup pages in standby (observed 2026-12-12)
- In standby (it went there by itself after 15 minutes idle) a setup-page write answers 200 or 500 and changes nothing. The app refuses setup changes while the main zone is off, for this reason; an earlier speaker test in standby wrongly looked like "no effect".
- Written and read back with the amp on, then restored: `audio` type 7 `<Limit>` (1 Off, 2 60, 3 70, 4 80), `video` type 7 on-screen display (`<OnScreenDisplay><Volume>` 1 Bottom, 2 Top, 3 Off; `<Info>` 0/1; `<NowPlaying>` 1 Always on, 2 Auto off), `speakers` type 8.
- The receiver's own volume limit is Off on this amp. The app offers only limits at or below its own volume limit.

## HTTP command and state paths (queries only, 2026-12-13)
- `goform/formiPhoneAppDirect.xml?MV%3F` answers 200 with an empty body. No command was sent this way, so its effect is unverified.
- `MainZoneXmlStatusLite` once reported Power OFF, TV, -31.0 dB while the last telnet state seen was NET at 11.5. Not investigated: check it against telnet before relying on it.

## Still assumed
| Assumption | Where it matters |
|---|---|
| `formiPhoneAppDirect` commands take effect | possible standalone watch mode |
| `MainZoneXmlStatusLite` reports the current state (one reading did not match) | possible standalone watch mode, HTTP cross-check |
| Setup Lock answers 423 to the settings pages (from the page's own script) | Network Control |
| The official app can be connected at the same time | coexistence (not testable: it did not connect) |
| Behaviour of a receiver without the settings pages: the app hides the setting | other models |
