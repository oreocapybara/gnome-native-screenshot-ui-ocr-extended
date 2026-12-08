# Native Screenshot UI OCR Extended

A GNOME Shell extension that adds text extraction (OCR) to GNOME's own
screenshot overlay. Drag over part of the screen and the text lands in your
clipboard. No separate screenshot tool, and no image file left behind.

![Selecting an area of the screen and copying its text](demo.gif)

- [What it does](#what-it-does)
- [Install](#install)
- [Use](#use)
- [Privacy](#privacy)
- [Preferences](#preferences)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)

## What it does

| Action | What you get | Default shortcut |
| --- | --- | --- |
| **Extract Text** | The QR code content or the text, copied to your clipboard | `Super+Shift+O` |
| **Search** | A web search for the QR code content or the text | `Super+Shift+S` |
| **Scan QR Code** | The QR code content only, copied | none (top bar menu) |
| **Google Lens** | A Google Lens search for the picture (off by default) | `Super+Shift+L` |

## Install

Works on **GNOME Shell 45–51**.

### 1. Install the helper programs

[`tesseract`](https://github.com/tesseract-ocr/tesseract) reads text and is
required. [`zbar`](https://github.com/mchehab/zbar) reads QR codes and is
optional. Neither comes with the extension.

```sh
sudo dnf install tesseract zbar               # Fedora
sudo apt install tesseract-ocr zbar-tools     # Debian/Ubuntu
```

### 2. Install the extension

**From a release:** download the `.zip` from
[Releases](https://github.com/oreocapybara/gnome-native-screenshot-ui-ocr-extended/releases),
then run:

```sh
gnome-extensions install ocr-to-clipboard@oreocapybara.shell-extension.zip
```

**From source:**

```sh
git clone https://github.com/oreocapybara/gnome-native-screenshot-ui-ocr-extended.git \
  ~/.local/share/gnome-shell/extensions/ocr-to-clipboard@oreocapybara
cd ~/.local/share/gnome-shell/extensions/ocr-to-clipboard@oreocapybara
glib-compile-schemas schemas/
```

### 3. Turn it on

Log out and back in so GNOME Shell finds the extension, then run:

```sh
gnome-extensions enable ocr-to-clipboard@oreocapybara
```

## Use

Start a capture in any of these ways, then select an area:

- **Keyboard:** press one of the shortcuts in the table above.
- **Top bar:** click the extension's icon and pick an action.
- **Screenshot overlay:** press `PrtSc` and click Extract Text, Search or
  Google Lens. These buttons sit next to Show Pointer.

> **Good to know**
>
> - While you are capturing for this extension, only area selection works.
>   Screen, Window, screen recording and Show Pointer are disabled.
> - If you pick a mode with an overlay button, `PrtSc` reopens in that mode
>   until you turn the button off or leave it unused for 5 minutes (you can
>   change the time). Shortcuts and the top bar menu don't affect this.

## Privacy

| Action | What leaves your computer |
| --- | --- |
| Extract Text, Scan QR Code | Nothing |
| Search | The recognized text or QR code content (first 2000 characters) |
| Google Lens | **The selected picture, uploaded to Google** |

- **No saved screenshots.** The capture goes to a private temporary file that
  is deleted right after reading. Nothing is saved to `~/Pictures`, and only
  text is ever put in your clipboard.
- **QR code links never open by themselves.** You get a notification with an
  **Open** button.
- **Sensitive QR codes are not searched.** Content that isn't a web link or
  plain text, such as Wi-Fi details, is copied instead.
- **Google Lens is opt-in.** Turn it on in Preferences. Your browser fetches
  the picture from a short-lived server on your own computer and uploads it to
  Google. It relies on an undocumented Google endpoint, so it may stop working.

## Preferences

Open them from the top bar menu (**Settings**), from the Extensions app, or
with:

```sh
gnome-extensions prefs ocr-to-clipboard@oreocapybara
```

| Setting | What it does | Default |
| --- | --- | --- |
| Panel icon | Shows the icon in the top bar | On |
| Notifications | Shows a banner after each capture | On |
| Extract Text button | Bottom row (icon only) or top row next to Screen, Window and Selection (with a label) | Bottom row |
| Keep last mode for | Minutes before `PrtSc` goes back to normal screenshots. `0` keeps the mode until you turn it off | 5 |
| Search engine | Google, DuckDuckGo, Bing, or a custom URL containing `%s` | Google |
| Enable Google Lens | Adds the Lens button, menu entry and shortcut | Off |

### Changing shortcuts

The Shortcuts page shows the current keys. To change one, use `gsettings`:

```sh
gsettings --schemadir ~/.local/share/gnome-shell/extensions/ocr-to-clipboard@oreocapybara/schemas \
  set org.gnome.shell.extensions.ocr-to-clipboard search-ocr-shortcut "['<Super><Shift>f']"
```

The keys are `capture-ocr-shortcut`, `search-ocr-shortcut` and `lens-shortcut`.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "Tesseract not installed" | Install `tesseract` (see [Install](#install)) |
| "zbar not installed", or QR codes are read as plain text | Install `zbar` |
| The extension doesn't appear after installing | Log out and back in |
| Something else | Check `journalctl -f /usr/bin/gnome-shell`, then [open an issue](https://github.com/oreocapybara/gnome-native-screenshot-ui-ocr-extended/issues) |

## Contributing

[`AGENTS.md`](AGENTS.md) has the design rules and the GNOME internals the
extension depends on. [`CONTEXT.md`](CONTEXT.md) defines the terms used in the
code and issues. Read both before a larger change.

### Project layout

| File | What's in it |
| --- | --- |
| `extension.js` | Shortcuts, top bar menu, overlay buttons, notifications |
| `ocrProcessor.js` | Screen capture, running `tesseract` and `zbarimg` |
| `text.js` | Pure text, QR and URL logic, testable in Node |
| `lens.js` | One-time local server for the Google Lens upload |
| `prefs.js` | Preferences window |
| `log.js` | Logging helpers |
| `schemas/`, `icons/` | Settings schema and icons |

### Development setup

Clone anywhere, then link the clone into GNOME's extension folder:

```sh
ln -s "$PWD" ~/.local/share/gnome-shell/extensions/ocr-to-clipboard@oreocapybara
glib-compile-schemas schemas/
npm ci
```

Then follow [Turn it on](#3-turn-it-on). On Wayland, changes to extension code
only load after you log out and back in; disabling and re-enabling is not
enough. Changes to Preferences load without a logout.

### Before you commit

```sh
npx eslint .
node --test tests/*.test.js
python3 tests/test_ocr_reflow.py          # needs Pillow and tesseract
glib-compile-schemas --strict schemas/
tests/overlay/run.sh                      # headless GNOME Shell, about 20 seconds
```

### Branches and releases

- Don't commit to `main`. Use a `feat/`, `fix/`, `refactor/` or `hotfix/`
  branch.
- Pushing the branch opens a pull request to `dev`. Merging into `dev` opens a
  release pull request to `main`.
- Merging into `main` publishes a release. Commit prefixes pick the version:
  `fix:`, `perf:` or `refactor:` for a patch, `feat:` for a minor, `!` (as in
  `feat!:`) for a major. Other prefixes alone release nothing.
- If you add a `.js` file, add it to both zip lists in
  `.github/workflows/release.yml`.

## License

[GPL-2.0-or-later](LICENSE).
