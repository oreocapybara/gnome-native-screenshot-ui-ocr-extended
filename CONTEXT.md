# Context

Shared vocabulary for this extension. Use these terms in code, issues and docs.

- **Overlay**: GNOME's native screenshot UI (`Main.screenshotUI`), opened with `PrtSc`.
- **Top row**: the overlay row with Selection, Screen and Window (`_typeButtonContainer`). Extract Text can optionally go here, with a label.
- **Bottom row**: the overlay row with the shot/cast switch, the capture button and Show Pointer (`_bottomRowContainer`). Our icon-only toggles go here by default.
- **Mode**: what a capture does with the selected area:
  - **Extract** (`extract`): copy the QR content, or else the text.
  - **Search** (`search`): search the QR content or text with the chosen engine.
  - **Scan QR** (`qr`): QR codes only, copied.
  - **Lens** (`lens`): upload the picture to Google Lens.
- **Remembered mode**: the last mode picked with an overlay toggle. `PrtSc` reopens in it until the toggle is turned off or it goes unused for `remember-mode-minutes`. Shortcuts and the top bar menu don't change it.
- **Lens handoff**: the one-time loopback server in `lens.js` that lets the browser upload the picture to Lens.
- **Top bar menu**: the panel icon's menu, with one entry per mode plus Settings.
