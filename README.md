# Rookie Pool

[**Play Rookie Pool in your browser ↗**](https://rookie-pool.pages.dev/)

Rookie Pool (ROOKIE27 in the game) is a vibecoded 3D American 8-ball and snooker game by Dijedon Tahiri. Play a rack against the computer, share a table with a friend on the same screen, or pick **Pocket Run** for a three-shot challenge. The next shot or retry lines up automatically after the result. You get two tries at each called pocket and a personal best to beat.

![Rookie Pool clubhouse at Meridian Arena, with the American 8-ball match selected](docs/screenshots/rookie-pool-clubhouse.webp)

## Game screenshots

| **American 8-ball · Opening break** | **Snooker · Foundry Hall** |
| --- | --- |
| [![The cue lined up on a full rack of numbered pool balls](docs/screenshots/rookie-pool-american-8-ball.webp)](docs/screenshots/rookie-pool-american-8-ball.webp) | [![Overhead view of the reds and colours at the start of a snooker frame](docs/screenshots/rookie-pool-snooker-foundry-hall.webp)](docs/screenshots/rookie-pool-snooker-foundry-hall.webp) |

**Pocket Run · Corner opener**  
Pot the 1 in the marked corner. A first-try pot earns two points.

[![The cue ball and yellow 1 lined up for the first Pocket Run challenge](docs/screenshots/rookie-pool-pocket-run.webp)](docs/screenshots/rookie-pool-pocket-run.webp)

## At the table

Choose **Enter clubhouse → Play**, pick a sport and opponent, then **Start match**. The game works with a mouse and keyboard. Use the left and right arrows to aim, the up and down arrows for power, and Space to shoot. The cue power meter shows the current percentage and lets you drag to change it. In **Settings → Controls → Cue power meter**, choose whether it stays visible in the Score only layout. Hold Shift for fine aim. Press **H** for table controls, **P** to replay a stroke, or **Escape** for the match menu.

Both sports have three venues, practice drills and a Cup Tour. The browser stores your profile, cup results and replay library on your device. Use **Settings → Save for offline** to download the game before disconnecting.

The Cloudflare Pages demo includes computer matches and same-screen singles and doubles. Quick match, invitations, spectators, phone cue and TV pairing use the separately hosted match or pairing service. The full local build includes their controls. [Private match server](apps/server/README.md) · [Phone and TV setup](docs/PHONE_CUE.md)

## Run locally

Use the Node version in `.nvmrc` and pnpm 11.28.7. The game ships with its compiled Rust physics module, venue assets and sounds.

```sh
git clone https://github.com/dijedontahiri/rookie-pool.git
cd rookie-pool
npm install --global pnpm@11.28.7
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite (normally http://127.0.0.1:4175). The browser game runs without API keys or a database. For private network matches, build the full client with `pnpm build` and follow the server instructions above.

## Build and verify

| Command | What it does |
| --- | --- |
| `pnpm test:physics` | Runs the shot solver against its physics fixtures |
| `pnpm test:rules` | Checks the pool and snooker referee decisions |
| `pnpm test:drills` | Plays the saved drill solutions |
| `pnpm build` | Type-checks and builds the full web client |
| `pnpm build:demo` | Builds the static edition and its offline manifest in `apps/web/dist` |
| `pnpm preview --port 4176` | Serves the last build locally |
| `node tests/e2e/pocket-run.mjs` | Plays Pocket Run in installed Chrome against the preview on port 4176 |

To publish your own demo, deploy the **contents** of `apps/web/dist` at the root of a static site after running `pnpm build:demo`. The live game uses Cloudflare Pages Direct Upload. Serve it over HTTPS for offline installation. GitHub Actions runs the checks and verifies the release manifest on every push and pull request.

To update an existing Cloudflare Pages Direct Upload project, authenticate to Wrangler, build the demo, and run the following from the repository root. Substitute your own Pages project name if you fork the game.

```sh
pnpm build:demo
npx wrangler pages deploy apps/web/dist --project-name rookie-pool --branch main
```

To check offline play on a deployment, run `ROOKIE_URL=https://your-host.example node tests/e2e/offline-demo.mjs`. It saves the game, disconnects Chrome from the network, reloads and plays a same-screen snooker stroke.

## How it works

React handles menus and scoring. Babylon.js renders the rooms and tables. The Rust solver compiles to WebAssembly, so the browser worker and the optional Node match server simulate shots using the same module. The match server uses PostgreSQL to save accepted shots and match state.

- [Physics source](packages/sim-core/) and [browser and Node adapters](packages/physics/)
- [Rules engine](packages/rules/) and [practice modes](packages/practice/)
- [Renderer and venue assets](packages/renderer/) and [asset credits](docs/ASSETS.md)
- [macOS app](apps/macos/) and [iPhone cue companion](apps/ios-cue/)

## Contributing and license

Bug reports are welcome. For a shot or scoring issue, include the sport, game mode, expected ruling and what happened. A short sequence of shots or a screenshot helps reproduce it. Please run the checks above before opening a pull request.

Rookie Pool's original code is available under the [MIT License](LICENSE). Third-party libraries, fonts, artwork and voice resources retain their respective notices. [Third-party notices](apps/web/public/NOTICE.txt)
