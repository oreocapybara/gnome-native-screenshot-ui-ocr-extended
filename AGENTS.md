## Agent skills

### Issue tracker

Issues are tracked in this repo's GitHub Issues, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.

## Attribution

Don't attribute an AI agent as author or co-author in commits, pull requests, issues, comments, or anything else. No `Co-Authored-By` trailers and no "Generated with" lines.

## Design philosophy

1. **Native first.** The extension adds to GNOME's own screenshot overlay instead of shipping a separate tool. Reuse GNOME's style classes, sizes and spacing, taking values from the Shell's own CSS rather than inventing them. New UI should look like it came with GNOME.
2. **Local by default.** Extract Text and Scan QR Code never leave the computer. Captures stay in memory or in a private file in the user runtime dir that is deleted right after reading. Nothing is saved to `~/Pictures`, and the clipboard only ever gets text.
3. **Nothing leaves without the user asking.** Search sends only the recognized text. Google Lens uploads the picture, so it is off by default, opt-in, and disclosed in Preferences, the README and `metadata.json`. QR links are never opened automatically: they get an **Open** button. QR content that isn't a link or plain text (Wi-Fi, one-time-password codes, contacts) is copied, never searched.
4. **Fail softly.** GNOME's screenshot UI has no extension API, so we patch private internals. If one is missing on a future Shell, skip that integration with a `log.warn` rather than breaking the extension. Missing helper programs produce a notification, not a crash. `zbar` is optional.
5. **Restore everything on disable.** Anything we patch or replace (`ScreenshotUI.open`, `_saveScreenshot`, the bottom row's layout manager, keybindings, timers, signal handlers) must be put back in `disable()`.
6. **Keep it small.** Prefer the smallest change that works, GNOME/GJS built-ins over new code, and no new dependencies. External programs (`tesseract`, `zbarimg`) are run as subprocesses and never bundled.

## Important matters

- **Supported Shells: GNOME 45–51.** Check every API against the oldest version too (for example, `St.BoxLayout`'s `vertical` property is gone in 51, so set `layout_manager.orientation`). When adding a version, update `metadata.json` and the README.
- **Private screenshot UI internals we depend on.** Check them against the target Shell's source with `gresource extract /usr/lib64/gnome-shell/libshell-<N>.so /org/gnome/shell/ui/screenshot.js`:
  - Methods: `Main.screenshotUI.open`, `_saveScreenshot`, `_getSelectedGeometry`.
  - Containers: `_typeButtonContainer`, `_bottomRowContainer`, `_showPointerButtonContainer`, `_shotCastContainer`, `_panel`.
  - Buttons: `_captureButton`, `_selectionButton`, `_screenButton`, `_windowButton`, `_castButton`, `_showPointerButton`.
  - Capture state: `_stageScreenshot`, `_cursor`, `_scale`, `_cursorScale`.
- **Google Lens** has no public API. `lens.js` serves the image from a one-time loopback server and the user's browser posts it to an undocumented endpoint. The page must send `Referrer-Policy: no-referrer`, or Lens answers 403. Expect this to break if Google changes the endpoint.
- **Overlay stretch bug (fixed).** Removing an expanding button from the top row (on `disable()`, which also runs when the screen locks) made Clutter recompute the panel's expand flag. The native buttons' `x_expand` then propagated up and the panel filled the monitor. `_patchScreenshotUI()` pins `Main.screenshotUI._panel.x_expand = false` to prevent it. Don't remove that line. `tests/overlay/run.sh` checks this in a headless GNOME Shell.
- **Icons** follow the [GNOME HIG for UI icons](https://developer.gnome.org/hig/guidelines/ui-icons.html):
  - Reuse an existing GNOME icon first.
  - Otherwise draw a 16×16 symbolic SVG with 2px strokes on the pixel grid, filled `#222222`.
  - The top row displays icons at 32px, so it uses a 32px variant drawn like GNOME's Selection, Screen and Window icons.
- **Testing.**
  - Edited extension code only reloads after logging out and back in (Wayland). Preferences reload without a logout.
  - Before committing, run `npx eslint .`, `node --test tests/*.test.js`, `python3 tests/test_ocr_reflow.py` and `glib-compile-schemas --strict schemas/`.
  - `tests/overlay/run.sh` loads the extension in a headless GNOME Shell (own D-Bus session and throwaway XDG dirs, about 20 seconds) and checks the overlay panel never stretches. Extend its probe for other overlay behavior instead of asking the user to log out to test.
  - Keep decision logic in pure modules like `text.js`, so Node can test it outside GNOME Shell.
- **Releases.** `release.yml` builds two zips (release and extensions.gnome.org), each from an explicit list of `.js` files, so add any new module to both. `icons/` and `schemas/` are included whole. Merging to `main` releases automatically: the commit prefixes since the last tag pick the version (`fix`/`perf`/`refactor` patch, `feat` minor, `!` major; anything else releases nothing). A higher `version-name` in `metadata.json` overrides this.
- **Git.** Never commit to `main`. Work on `feat/`, `fix/`, `refactor/` or `hotfix/` branches. Pushing one opens a PR to `dev`, and `dev` opens a release PR to `main`.
- **extensions.gnome.org.** No bundled binaries, and the Lens upload must stay disclosed in the description.
