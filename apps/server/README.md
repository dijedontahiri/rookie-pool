# ROOKIE private match service

One event-driven Node process owns rooms in one dedicated PostgreSQL database. It binds to 127.0.0.1 by default, serves the built browser game and accepts quick-match searches, private singles, doubles and spectators. It uses the browser's pinned Rust/Wasm billiards artifact in reusable Node workers. No services run for offline practice.

## Start on this Mac

Install the repository's pinned dependencies and build from the `rookie` directory. The native app can start its own private room process from **Create table**. For a standalone service, start Homebrew PostgreSQL 18 if needed and create a dedicated database once.

```sh
brew services start postgresql@18
/opt/homebrew/opt/postgresql@18/bin/createdb rookie_matches
pnpm install --frozen-lockfile
pnpm build
ROOKIE_DATABASE_URL=postgresql://127.0.0.1/rookie_matches node apps/server/main.mjs
```

Open [ROOKIE on this Mac](http://127.0.0.1:4191) in separate browser profiles or private windows. Choose **Multiplayer → Invite a friend**, select the sport, format and observer policy, and create the table. Each guest opens a player invitation and confirms Ready. In doubles, guests can choose unoccupied seats. The game starts when all required seats have acknowledged the locked configuration. All players must vote for a rematch. Both partners must confirm their team's concession.

**Multiplayer → Quick match** pairs two connected search tickets for the same sport. Seats and their tokens are allocated together inside a PostgreSQL transaction. Both players receive the usual lobby, confirm Ready and use the same authoritative stroke pipeline. A displaced connection can recover its seat with its original search ticket during the handoff.

**Open table on my Wi-Fi** opens a temporary listener on the private interface. The host keeps its game open while guests use the displayed address. Guest devices can join the table, watch a released replay or search for an opponent. The owner closing the window revokes the LAN listener. Across networks, use the explicitly configured HTTPS ingress described below.

Ctrl-C shuts the process down. On restart use the same dedicated database to resume existing rooms. The native launcher normally uses a dedicated `rookie_private` database and the exact origin of its bundled game window.

For a separate development or native UI, add its **exact** origin, including port, before starting the process. Separate multiple explicitly permitted origins with commas. An optional `ROOKIE_PORT` changes the default 4191. The service always allows its own loopback browser origin. The service uses port 4191 for compatibility with browser and Node Fetch clients.

```sh
ROOKIE_DATABASE_URL=postgresql://127.0.0.1/rookie_matches \
ROOKIE_ORIGINS=http://127.0.0.1:4175 \
node apps/server/main.mjs
```

The source-preview service reloads the build manifest when its HTML stamp changes. Concurrent missing-asset lookups share a bounded refresh. During the brief interval when Vite is replacing the files, an incomplete shell returns a retryable 503. Native resources serve from the packaged game directory.

## Private HTTPS reverse proxy

An operator can place an existing TLS reverse proxy in front of the loopback service. Set `ROOKIE_PUBLIC_ORIGIN` to exactly the private HTTPS origin users will open. The proxy must forward ordinary HTTPS requests and WebSocket upgrades to `127.0.0.1:4191`, retain the configured `Host` (including a non-default port), and preserve the browser's `Origin`. Only the configured HTTPS origin and explicitly authorized local origins are accepted. An arbitrary forwarded host header never grants access. Open the game through this HTTPS origin before creating an invitation so the invitation uses the same address.

```sh
ROOKIE_DATABASE_URL=postgresql://127.0.0.1/rookie_matches \
ROOKIE_PUBLIC_ORIGIN=https://table.example.invalid \
node apps/server/main.mjs
```

Replace the example domain with an operator-owned address. This option does not start a proxy, arrange remote access or issue a TLS certificate. The service URL determines which users can connect. Loopback invitations work on the same computer. Tests exercise the origin/Host boundary through a loopback socket. WAN latency, TLS deployment and cross-network reachability require testing on the intended route.

## Access and playback

Playing seats can negotiate the `rookie.trace.v1` WebSocket subprotocol. For a compressed shot of up to 128 KiB, a seat with send-buffer headroom receives the persisted gzip once alongside its schedule. The client checks the byte length and SHA-256 before decoding. Larger shots, older clients and a failed attachment use the authenticated replay read. Reconnects retain the original stroke ID and start time. Observer sockets use their own release policy and authenticated reads.

The authority measures seated players’ WebSocket round trips at binding, ready-up and stroke submission. Each published schedule includes a bounded lead for the ready message, authenticated HTTP trace read and decode. The preparation budget includes 180 ms for trace verification, decode and audio queuing plus the measured transport allowance. A typical loopback shot keeps the 220 ms baseline. An unexpectedly late reader samples the elapsed trace.

Player, spectator and replay invitations have separate purposes. The browser keeps their 256-bit credentials in the URL fragment, outside the HTTP request. A guest uses the fragment to enroll, then binds the seat or spectator socket using a 24-hour renewable reconnect credential. It rotates on each successful resume. A lost rotation response has a bounded 90-second grace period using the previous token, until `session.confirm` acknowledges the new one. A newer binding replaces the previous socket. Missing players retain their seats and pause further shooting. Already-accepted shots can settle while someone is away. Practice and private rooms use the declared grounded digital rules profile and an unlimited turn clock.

| Request | Purpose |
| --- | --- |
| `POST /api/rooms` | Create a room with `sport`, optional `format` and optional `observerPolicy`. Defaults are singles and disabled observers. |
| `POST /api/rooms/:id/join` | Use a player invite token and optional seat to join. |
| `POST /api/rooms/:id/watch` | Use a separate spectator token to enroll as a read-only observer. |
| `WS /ws` | Resume a credential, confirm its rotation, synchronize time, exchange snapshots and commands. |
| `GET /api/rooms/:id/observation?at=<unix-ms>` | Return the observer projection released by that time, or `observer.wait`. Requires the room's spectator bearer token. |
| `GET /api/rooms/:id/replays/:shot` | Return the checksum-protected gzip trace to an eligible seat, spectator or scoped replay grant. |
| `GET /api/rooms/:id/replays/:shot/meta` | Return eligible version, sport, profile, declaration, checksum, size and relative trace URL. |
| `GET /api/rooms/:id/replays/:shot/chunks/:index` | Return a bounded 48 KiB chunk and checksums for the chunk and complete trace. |

`shot.commit` locks the turn. The authority validates revision, turn, role, declaration and grounded cue parameters, reserves one of six bounded jobs, then records the command and simulation input in the same transaction. Two native workers handle the accepted queue. Retrying the same ID and payload returns the original acknowledgment. Time zero and settlement times are durable. Clients receive one official trace and cannot unlock the following turn until the authority settles the matching expected revision. The server's ready-up and rematch votes can arrive together using the same lobby/result revision. Positional and scoring commands retain strict revision validation.

A seated player can request `replay.share` for a settled shot. The read-only link uses `#replay=<shot>&room=<id>&grant=<token>`; repeated sharing preserves the link. Observer and replay readers never receive seat input authority. For 45-second delayed viewing, the entire trace and its identifying metadata stay private until its **last** authoritative sample clears the delay. The spectator score changes after that spectator's playback. Reconnect, historical seek, metadata, chunks and private replay grants use the persisted release boundary. Private live observers receive current playback. The initial room cap is 20 credentialed spectators.

## Recover a suspended shot

New pool rooms publish `rookie-pool-tight-rack-v2` in `matchConfig.poolRackProfile`. The authority uses that setup and the room’s original seed for subsequent racks. Deployed pool rooms and reviewed event presets that predate this field retain their 80 μm spacing, original configuration fingerprint and seeded numbering, including for rematches. Stored accepted strokes replay from their exact persisted starting balls. An unfamiliar rack version suspends the room until a compatible authority is available.

Normal restarts automatically recover accepted work or restore the already-persisted playback timing. A simulator fault retains the original table and score. Stop the process before selecting a recovery action. The maintenance command acquires the same exclusive database lease as the live authority. Provide the room and accepted shot IDs from the match event log. Use **retry** to replay the original immutable command using installed, matching profiles. Use **void** to record a no-penalty cancellation. Then restart the service.

```sh
ROOKIE_DATABASE_URL=postgresql://127.0.0.1/rookie_matches \
node apps/server/recover.mjs retry ROOM_UUID ACCEPTED_SHOT_ID
```

Replace `retry` with `void` for an explicit cancellation. A profile-version mismatch remains suspended until the matching build is restored. A lost PostgreSQL authority lease shuts down the listener. A rate-limited transient persistence failure leaves the previously committed ledger available at the next start.

## Local maintenance with a live match

Tell both players before the maintenance window that the match will reconnect and any accepted shot will retain its input and outcome. Ask both to keep their original game tabs open until play resumes. Each tab holds its seat credential and pending command in session storage.

For a planned restart on this Mac, send SIGTERM to the specific authority process you started. Allow that process to exit and release its PostgreSQL lease. Restart the same release on the same port with the same database and allowed origin. Keep the game windows open while restarting the service. Each player reconnects to the same seat. An acknowledged stroke still waiting on a worker resumes from its stored input. A stroke already scheduled retains its trace, start time and settlement deadline. If the acceptance reply was interrupted, the client queries or resends the original command ID. The next player can act after the accepted shot settles and both seats reconnect.

For supervised play, run the service from the instructions above in its own terminal so the official can restart it independently of the two game windows. This procedure covers the local authority process boundary. A native application quit also destroys its embedded window and tab-scoped credentials.

Run the Mac rehearsal against the packaged child with `ROOKIE_DRAIN_APP="/Volumes/External SSD/ROOKIE/ROOKIE.app" node --test apps/server/tests/drain.mjs`. The test uses its own disposable database and ephemeral port. Two isolated Chrome contexts play a break, reconnect across SIGTERM before scheduling and again during playback, fetch the same trace and check exactly one settlement.

## Verify

The integration suites connect to a local PostgreSQL 18 cluster with a role that can create databases. Each run creates a uniquely named test database and drops only that database in cleanup. `ROOKIE_TEST_ADMIN_URL` can select a different **local** cluster. The Chromium transport uses installed Chrome.

```sh
pnpm --filter @rookie/server test
node --test apps/server/tests/full-matches.mjs
ROOKIE_MATCH_FORMAT=singles ROOKIE_MATCH_TRANSPORT=browser node --test apps/server/tests/full-matches.mjs
```

Full matches use a test-only shot selector, actual real-time acceptance and four independent socket seats for doubles or two browser contexts per singles room. Every stroke's replay and exact final positions are compared. Set `ROOKIE_MATCH_SPORT=pool` or `ROOKIE_MATCH_SPORT=snooker` to run one sport. The Chromium protocol test drives browser sockets directly. The visible HUD, controls and rendered playback have a separate end-to-end suite in `tests/e2e/online.mjs`. The application never runs the test shot selector.

To exercise the built game through its normal invitation, aiming, replay and rematch controls, set `ROOKIE_ONLINE_EVIDENCE` to the destination for the screenshots and result JSON. Run `node tests/e2e/online.mjs --local` from the repository root. The suite starts its own loopback match service and disposable database. Set `ROOKIE_TEAM_ROOMS=1` for four independently controlled seats and an invited spectator.

The optional [reviewed club event desk](competition/README.md) has separate access, review, bracket and season-rating controls. Independent human sign-offs, retention at scale, slow networks, real-device clock accuracy and internet-scale capacity require further evidence.
