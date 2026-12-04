# ROOKIE for macOS

This target opens the production game in a native, full-screen AppKit window. Double-click `ROOKIE.app` in Finder. The app carries its fonts, venue, sounds, shaders and Rust/Wasm simulator. Its window uses the system WebKit engine. The application runs without Node, a dev server or an internet connection.

The Game menu opens the clubhouse with Command-P. Control-Command-F toggles full screen. Command-Q quits the application. Closing the last window also quits. Placing the app in the Dock or hiding it opens the pause menu. The mouse and keyboard controls remain the same as the web game.

## Build and verify

From the game root, use `pnpm build` followed by `apps/macos/build.sh`. The default output is `/Volumes/External SSD/ROOKIE/ROOKIE.app`. Supply an absolute `.app` path as the first argument to choose another output. The script checks the source manifest, the Wasm fingerprint and the finished code signature. It stages the new bundle beside the destination and atomically replaces an earlier ROOKIE build. A game build that changes during packaging must be built again.

Run `apps/macos/verify.sh` on a Mac with a graphical desktop and macOS 14 or later. It starts two separate full-screen app processes in succession. The first process takes a guided shot through native mouse events and saves the replay. The second process loads the same archived replay and advances its timeline. The probe uses its own persistent WebKit profile. The optional arguments select the application and the evidence directory.

For a window session that cannot receive mouse events, the probe also accepts `--verify-web-activation` with `--persistence-save` and `--persistence-reopen`. It activates the installed game's controls through WKWebView, plays the shot and checks the archive across processes. Its receipt records the input method. The interactive verification script requires the AppKit mouse path.

Builds use the local machine architecture and Xcode's Swift compiler. The tested package is an ad-hoc-signed arm64 app on an Apple M4 running macOS 26.6.2. Intel, older macOS releases, Developer ID signing and distribution notarization require separate testing or signing arrangements.

## Local assets and saves

An in-process listener serves files listed in the bundled manifest over IPv4 loopback. A new installation gets its own `.localhost` hostname and an OS-assigned port. The application remembers the origin so WebKit can reopen local settings, layouts and replay records. If another process owns that saved port, ROOKIE explains the conflict and leaves the original store in place. A new, HttpOnly session cookie allows only the current embedded web view to fetch the installed assets. The native navigation delegate confines page navigations to the game origin. Quitting closes the listener.

## Recorded checks

The installed executable accepts `--verify <evidence-directory> --verify-occlusion` to cover the fullscreen table with a real opaque native window during entry. The check holds it there for 36 seconds, uncovers it and takes the first shot by AppKit mouse. `--verify-background` exercises minimizing during entry, restoring from the Dock and choosing Resume. These checks use an isolated WebKit profile. The regular mouse probe brings its window forward when another fullscreen application entirely covers it.

On the test Mac, a native mouse click entered the title screen, struck the guided shot and potted one object ball. The AppKit Game menu opened and resumed the clubhouse. The 1920 × 1080 game window reported full screen. A second process reused the exact origin and played the saved shot. The page reported zero off-origin resource URLs. An occupied-port test showed the recovery message, unauthenticated asset requests returned 403, unsupported POST returned 405 and the listener disappeared after exit. The game test report and screenshots are written under the selected evidence directory.

## Private match service

Creating a private table on the native title menu starts the bundled Node authority on demand. It uses the local Homebrew Node executable, PostgreSQL on the local Unix socket, a dedicated `rookie_private` database and loopback port 4191. PostgreSQL must be running. The child process accepts the exact origin of the native window and exits with the game. Practice works independently. An already configured private HTTPS service can be selected under Match service.

`node apps/macos/verify-private.mjs` creates an isolated database, starts the packaged game, creates a room through its normal menu and opens the invitation in a separate Chrome session. The native host uses a physical mouse event for its strike. Chrome independently receives that exact settlement over the WebSocket and displays it on its replay control. The test checks the active seat and accepted command against a single durable settlement in PostgreSQL. It then quits the host, checks listener shutdown and removes the invitation and temporary database.

Use `node apps/macos/verify-private.mjs --both` to verify both opening draws. If the Chrome guest opens, it plays a 1% soft break. The native host takes the offered re-rack and then breaks through its own controls. Each draw uses a fresh room and the production random draw. The verified release and seat sequences are in `docs/evidence/native/private.json`.
