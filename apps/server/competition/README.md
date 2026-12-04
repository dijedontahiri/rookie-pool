# Reviewed club event desk

The source match service has an opt-in event desk for a supervised club event. A club must supply its own people, reports, release, and final approval. The ordinary browser and native game can play private matches without opening the desk. No organization, reviewer, event, queue or ranked result has been provisioned for this project.

A reviewed event pins the exact production manifest SHA-256, rules fingerprint, physics artifact, ball/table profiles, grounded shot capabilities, no assistance, identical equipment, opening draw, turn policy, team rules and 45-second observer delay. An event plays one rack or frame per pairing. Its snooker referee policy scores objective strokes and allows supervised result disputes. Intent-sensitive stroke replacement remains a separate domain-review item.

New pool event presets pin the tight rack. A preset approved before pool rack versioning keeps the original spacing and reviewed digest when an official opens its next pairing. Both versions were exercised through synthetic approvals, enrollment, real WebSocket play and a referee correction. The operator can repeat the historical fixture with `ROOKIE_TEST_LEGACY_EVENT=1 node --test apps/server/competition/competition.test.mjs` from the repository root.

## Operator access

Use a dedicated database, the repository's built web game and an operator-controlled source service. Keep the account with PostgreSQL provisioning rights on the host. Each human uses one separately issued role credential. The initial organizer, referee and two reviewers must be four distinct accounts. The two review scopes require different reviewers. The operator must independently verify their identities, experience and lack of conflicts.

```sh
pnpm build
export ROOKIE_COMPETITION_ENABLED=1
export ROOKIE_DATABASE_URL=postgresql://127.0.0.1/rookie_events
node apps/server/main.mjs
```

The database must already exist. Startup initializes the private match and event schemas. The listener stays on loopback. If club participants use an existing operator-managed private HTTPS proxy, configure the exact public origin as described in the parent server guide. Rights holders handle access to the event, secure delivery of each credential, backups and operator staffing.

Use another operator shell with the same explicit enablement and database URI. The following example writes a newly issued secret to an exclusive, mode-0600 file. Supply an existing, private directory outside the repository. Each person gets their own credential. Ordinary participants never receive database credentials.

```sh
node apps/server/competition/operator.mjs provision ACCOUNT_ID organizer /private/path/new-credential.json
ROOKIE_EVENT_TOKEN_FILE=/private/path/new-credential.json node apps/server/competition/operator.mjs action request.json
ROOKIE_EVENT_TOKEN_FILE=/private/path/new-credential.json node apps/server/competition/operator.mjs show EVENT_UUID
```

Role names are `organizer`, `referee`, `reviewer` and `participant`. The provisioning host can `revoke ACCOUNT_ID` or `rotate ACCOUNT_ID NEW_PRIVATE_OUTPUT`. Rotate re-enables the account and invalidates the old desk credential. A previously enrolled match seat has its own short-lived, rotating reconnect credential. The desk uses the same service origin as the game. Set `ROOKIE_EVENT_ORIGIN` when using an alternate port or a private HTTPS route.

The operator CLI posts JSON to `/api/competition/action` with a bearer credential. With desk support disabled the endpoint returns 404. Requests are capped at 24 KB and the desk admits up to a 240-request burst per minute with token-bucket refill. Private match admission has its own budget.

## Create and independently review

Calculate the digest of the exact shipped manifest using `shasum -a 256 apps/web/dist/offline.json`. Request IDs are UUIDs. Keep the same request file for an uncertain retry. The original ID and payload return the original receipt. All later mutations require the current event revision from `show`. A stale request cannot silently override a newer or disputed result.

A create request contains:

```json
{
  "type": "create",
  "id": "REPLACE_WITH_REQUEST_UUID",
  "title": "Club evening singles",
  "sport": "pool",
  "format": "singles",
  "mode": "bracket",
  "season": "club-v1",
  "capacity": 8,
  "deadline": 0,
  "releaseSha256": "REPLACE_WITH_THE_DEPLOYED_MANIFEST_DIGEST",
  "referee": "REFEREE_ACCOUNT",
  "reviewers": ["RULES_REVIEWER_ACCOUNT", "PHYSICS_REVIEWER_ACCOUNT"]
}
```

Set `deadline` to a future Unix timestamp in milliseconds, within 180 days. Supported sports are `pool` and `snooker`. Formats are `singles` and `doubles`. Capacity counts entrants or teams and is limited to 2–32.

Each reviewer reads the actual release evidence, tests the profile, and submits `review` with their own credential, `eventId`, `id`, `expectedRevision`, `fingerprint`, `scope` (`rules` or `physics`), `approved`, `qualification` and a substantive `report`. The desk records the complete report, SHA-256, actor and fingerprint. A rejection prevents opening. Superseded draft reports are retained. Code checks identities, pins and independent scopes. The content, eligibility and quality of each review require human judgment.

The organizer submits `open` only after both scopes approve. A different deployment digest blocks opening, check-in, bracket generation and new room creation. Settings are immutable; a changed preset requires a fresh event and new acknowledgments.

## Run a bracket

| Action | Authorized actor and effect |
| --- | --- |
| `register` with `entry`, `members` | The organizer registers one actual account for singles or two accounts in persistent teammate order for doubles. Accounts cannot occupy multiple entries in the same event. |
| `check-in` with `fingerprint` | Each registered participant acknowledges the exact reviewed preset before the deadline. Every member must check in. |
| `draw` | After the cutoff, the organizer seeds all eligible teams deterministically from the retained seed. Empty slots become byes. At least two teams must be present. |
| `room` with `pair` | The organizer creates the authoritative room for that ready pairing. Repeating the action for the same active pairing returns its existing room. |
| `access` with `eventId`, `pair` | A participant gets an invite for their assigned seat. Open `#room=<matchId>&invite=<inviteToken>` on the game origin. The organizer/referee gets a delayed watch token. |
| `consume` with `pair`, `roomId`, `resultRevision` | The organizer or referee ingests a **finished persisted room**. The server reads the winner itself. The match revision, score reason and last shot reference are recorded. One transaction advances the winner and records the rating outcome. |
| `show`, `ratings`, `audit` | Participants see their event, bracket and season ladder. The assigned staff can inspect reviews, actor, revisions, reasons, effects and timestamps. |
| `replay` with `pair`, `roomId`, `shotId` | The assigned participants and authorized staff can export a read-only fragment for a settled stroke. Its data is held until the persisted spectator-release time. A superseded pairing's old room is accessible to assigned staff. |

A verdict is never accepted from a player payload. Confirm the candidate result through the stored match and replay before sending `consume`. Consumption is an explicit operator action. Official rooms use the standard seat-ready controls and prevent private rematches from reusing an official room.

## Disputes and no-shows

The referee supplies `pair` and a written `reason` for `hold`, `release`, `warning`, `award`, `correct`, `no-show` or `void`. A `warning` identifies a `member`. A hold freezes new play in the affected room and its dependent bracket matches. A previously accepted simulation still settles normally. Holds remove affected provisional ratings. Releasing an unchanged verdict restores the related results.

A `correct` request requires a held, previously decided pairing and the corrected `winner` entry. The original sporting trace and previous verdict remain available. Existing downstream rooms with different entrants are frozen as superseded. Recreate the affected pairings from the updated bracket. Ratings are recomputed in original chronological sequence, including following events in the same ladder.

A pre-start `no-show` can award a pairing only after its published 90-second ready grace expires. Every seat on the winning team must be ready, and at least one opposing seat must be unready. During a started match a disconnected player keeps their seat. An explicitly staffed referee can hold the pairing and issue a reasoned `award` after accepted motion has settled. A `void` requires a held, unawarded room in an actual simulator/version fault. It preserves the old room and opens the pairing for a replacement room. An organizer can explicitly `cancel` the event with a reason, freezing rooms and withdrawing its rating outcomes.

The ladder key includes sport, format, reviewed preset and season. Player and fixed-partner-team records start at 1200 and use Elo K=24. A repeated result has one effect. A corrected or cancelled result produces an auditable reversal in the reconstructed ladder. These are private season ratings under this event profile.

## Featured queue

Create an otherwise reviewed event with `mode: "queue"`. The database permits one open featured queue. The organizer registers real teams and all participants check in. The first listed member can submit `queue.enter` or `queue.cancel`. An empty queue returns `waiting` and real options to cancel, practice offline or use a private invite. A second eligible team creates one official ready room. Waiting reservations expire after 15 minutes and are pruned on activity. There is no polling job. Queue events admit up to 256 pairings before a new reviewed event is required. The current surface is the operator/participant CLI; the released casual menu offers private invitations.

## Evidence and launch status

```sh
node --test apps/server/competition/competition.test.mjs apps/server/competition/operator.test.mjs
```

The test provisions synthetic identities inside its own disposable local database, creates genuine authoritative WebSocket seats, verifies physical play, idempotent advancement, referee awards and corrections, exercises operator credential rotation and revocation, enforces the delay policy and checks the real 90-second no-show boundary. The test reports do not count as independent domain approval. Formal snooker referee-in-stroke adjudication, external account federation, operator rehearsals, a real TLS/WAN trial, sustainable registration, independent player/table calibration and a staffed event remain outstanding. The offer to operate an actual event belongs to its organizers.

[Private match service](../README.md) · [Release, replay and recovery review](../../../docs/COMPETITION_REVIEW.md)
