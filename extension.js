import GObject from 'gi://GObject';
import St from 'gi://St';
import Shell from 'gi://Shell';
import Meta from 'gi://Meta';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import { capturePng, readImage } from './ocrProcessor.js';
import { LensHandoff } from './lens.js';
import { qrKind, buildSearchUrl } from './text.js';
import * as log from './log.js';

// GNOME's bottom row is a BinLayout: shot/cast (START), capture (centre) and
// the show-pointer row (END) overlap in one cell, so the panel is only as wide
// as the type row, and our extra buttons grow left into the capture button.
// This BinLayout asks for enough width to keep the capture button centred
// with `gap` clear on both sides of it. It measures the children at layout
// time, when their styles are resolved, so there's no stale measurement.
// gap = 12px, the native .screenshot-ui-panel spacing.
const BottomRowLayout = GObject.registerClass(
class BottomRowLayout extends Clutter.BinLayout {
    vfunc_get_preferred_width(container, forHeight) {
        const [min, nat] = super.vfunc_get_preferred_width(container, forHeight);
        const ui = Main.screenshotUI;
        const width = actor => actor?.visible ? actor.get_preferred_width(forHeight)[1] : 0;
        const gap = 12 * St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const side = Math.max(width(ui._shotCastContainer), width(ui._showPointerButtonContainer));
        const needed = 2 * (side + gap) + width(ui._captureButton);
        return [Math.max(min, needed), Math.max(nat, needed)];
    }
});

const OcrIndicator = GObject.registerClass(
class OcrIndicator extends PanelMenu.Button {
    // items: [mode, label, gicon] - onActivate(mode) runs that capture.
    _init(gicon, items, onActivate) {
        super._init(0.0, 'Native Screenshot UI OCR Extended');

        this.add_child(new St.Icon({
            gicon,
            style_class: 'system-status-icon',
        }));

        this._items = {};
        for (const [mode, label, icon] of items) {
            const item = new PopupMenu.PopupImageMenuItem(label, icon);
            item.connect('activate', () => onActivate(mode));
            this.menu.addMenuItem(item);
            this._items[mode] = item;
        }
    }

    setItemVisible(mode, visible) {
        this._items[mode].visible = visible;
    }
});

export default class OcrToClipboardExtension extends Extension {
    enable() {
        this._icon = Gio.icon_new_for_string(
            GLib.build_filenamev([this.path, 'icons', 'extract-text-symbolic.svg'])
        );

        this._settings = this.getSettings();

        this._lens = new LensHandoff();

        this._updatePanelIcon();
        this._settings.connectObject(
            'changed::enable-lens', () => this._updateLens(),
            'changed::show-panel-icon', () => this._updatePanelIcon(),
            'changed::show-overlay-button-in-type-row', () => this._rebuildScreenshotUiButton(),
            this);

        this._addShortcut('capture-ocr-shortcut', 'extract');
        this._addShortcut('search-ocr-shortcut', 'search');
        this._updateLens();
        this._hookScreenshotUiOpen();
    }

    _addShortcut(key, mode) {
        Main.wm.addKeybinding(
            key,
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL,
            () => this._runCapture(mode)
        );
    }

    // Lens uploads the picture to Google, so its shortcut and button only
    // exist once the user has opted in.
    _updateLens() {
        Main.wm.removeKeybinding('lens-shortcut');
        if (this._settings.get_boolean('enable-lens'))
            this._addShortcut('lens-shortcut', 'lens');
        else
            this._lens.stop();
        this._indicator?.setItemVisible('lens', this._settings.get_boolean('enable-lens'));
        this._rebuildScreenshotUiButton();
    }

    disable() {
        Main.wm.removeKeybinding('capture-ocr-shortcut');
        Main.wm.removeKeybinding('search-ocr-shortcut');
        Main.wm.removeKeybinding('lens-shortcut');
        this._lens.stop();
        this._lens = null;
        this._settings.disconnectObject(this);
        // A mode switch may be waiting for 'closed' to reopen the overlay.
        Main.screenshotUI.disconnectObject(this);
        // Closing ends a capture in progress, which restores what it patched.
        if (this._capturing)
            Main.screenshotUI.close(true);

        if (this._idleSourceId) {
            GLib.source_remove(this._idleSourceId);
            this._idleSourceId = null;
        }
        if (this._menuIdleId) {
            GLib.source_remove(this._menuIdleId);
            this._menuIdleId = null;
        }

        this._indicator?.destroy();
        this._indicator = null;

        if (this._notifSource) {
            this._notifSource.disconnectObject(this);
            this._notifSource.destroy();
        }
        this._notifSource = null;

        this._teardownScreenshotUI();
        this._unhookScreenshotUiOpen();
        this._lastMode = null;

        this._settings = null;
        this._icon = null;
    }

    // ScreenshotUI emits nothing when it starts opening ('closed' is the only
    // lifecycle signal), so the only way to catch a PrtSc / Quick Settings
    // open before the plain UI flashes up is to wrap the instance's open().
    // Only plain screenshot opens (mode 0, UIMode.SCREENSHOT - the enum isn't
    // exported) are redirected: screencast (1) and the portal's
    // SCREENSHOT_ONLY (2) must stay untouched, and a UI that is already
    // visible is just being re-entered, not freshly opened.
    _hookScreenshotUiOpen() {
        const ui = Main.screenshotUI;
        if (!ui || this._originalOpen)
            return;

        const original = ui.open;
        this._originalOpen = original;
        const extension = this;
        this._openWrapper = function (mode = 0, ...args) {
            const remembered = extension._takeRememberedMode();
            if (remembered && mode === 0 && !this.visible && !extension._ownCapture) {
                extension._lastModeTime = GLib.get_monotonic_time();
                extension._runCapture(remembered);
                return Promise.resolve();
            }
            return original.call(this, mode, ...args);
        };
        ui.open = this._openWrapper;
    }

    _unhookScreenshotUiOpen() {
        const ui = Main.screenshotUI;
        // Only undo our own wrapper, in case something else wrapped on top.
        if (ui && ui.open === this._openWrapper)
            ui.open = this._originalOpen;
        this._originalOpen = null;
        this._openWrapper = null;
    }

    // The remembered mode, or null. Lens is opt-in, so a remembered 'lens' is
    // dropped once it gets disabled rather than silently uploading anything.
    _takeRememberedMode() {
        if (this._lastMode === 'lens' && !this._settings?.get_boolean('enable-lens'))
            this._lastMode = null;

        // Checked lazily on open rather than with a timer: nothing needs to
        // happen at the moment it expires.
        const minutes = this._settings?.get_int('remember-mode-minutes') ?? 0;
        const idleMicros = GLib.get_monotonic_time() - (this._lastModeTime ?? 0);
        if (minutes > 0 && idleMicros > minutes * 60 * GLib.USEC_PER_SEC)
            this._lastMode = null;

        return this._lastMode ?? null;
    }

    _teardownScreenshotUI() {
        try {
            for (const button of Object.values(this._buttons ?? {})) {
                button.disconnectObject(this);
                button.destroy();
            }
            this._screenshotUiDivider?.destroy();
            if (this._nativeBottomRowLayout) {
                Main.screenshotUI._bottomRowContainer.layout_manager = this._nativeBottomRowLayout;
                this._nativeBottomRowLayout = null;
            }
        } catch (e) {
            log.warn('failed to remove buttons from screenshot UI', e);
        }
        this._buttons = null;
        this._screenshotUiDivider = null;
    }

    _rebuildScreenshotUiButton() {
        this._teardownScreenshotUI();
        try {
            this._patchScreenshotUI();
        } catch (e) {
            log.warn('failed to add button to screenshot UI', e);
        }
    }

    _updatePanelIcon() {
        const shouldShow = this._settings.get_boolean('show-panel-icon');
        if (shouldShow && !this._indicator) {
            const icon = name => Gio.icon_new_for_string(
                GLib.build_filenamev([this.path, 'icons', `${name}.svg`]));
            this._indicator = new OcrIndicator(this._icon, [
                ['extract', 'Extract Text', this._icon],
                ['search', 'Search Text', Gio.ThemedIcon.new('system-search-symbolic')],
                ['qr', 'Scan QR Code', icon('qr-code-symbolic')],
                ['lens', 'Search with Google Lens', Gio.ThemedIcon.new('image-x-generic-symbolic')],
            ], mode => {
                // Let the menu close and drop its grab before the screenshot
                // UI takes its own.
                if (this._menuIdleId)
                    GLib.source_remove(this._menuIdleId);
                this._menuIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._menuIdleId = null;
                    this._runCapture(mode);
                    return GLib.SOURCE_REMOVE;
                });
            });
            this._indicator.setItemVisible('lens', this._settings.get_boolean('enable-lens'));
            this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._indicator.menu.addAction('Settings', () => this.openPreferences());
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!shouldShow && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    // GNOME's native PrtSc overlay (Main.screenshotUI) has no extension API,
    // so this adds buttons directly to private overlay internals. They go in
    // _showPointerButtonContainer (next to "show pointer"), a plain
    // non-homogeneous box. Extract Text can opt into _typeButtonContainer
    // (next to Screen/Window/Selection) instead. Search and Lens always stay in
    // the bottom row, so the top row's three native buttons only ever get one
    // labelled neighbour.
    // Private API - if a container is missing on a future Shell version, skip
    // gracefully rather than breaking the rest of the extension.
    _patchScreenshotUI() {
        const ui = Main.screenshotUI;
        const useTypeRow = this._settings.get_boolean('show-overlay-button-in-type-row');
        const row = ui?._showPointerButtonContainer;

        if (!row || (useTypeRow && !ui._typeButtonContainer)) {
            log.warn('screenshot UI containers not found; skipping PrtSc integration');
            return;
        }

        this._buttons = {};

        // A thin divider visually separates our toggles from the native
        // show-pointer button - same row, but reads as our own actions.
        this._screenshotUiDivider = new St.Widget({
            style: 'background-color: rgba(255, 255, 255, 0.18); width: 1px; height: 16px; margin: 0 6px;',
            y_align: Clutter.ActorAlign.CENTER,
        });
        row.add_child(this._screenshotUiDivider);

        // Reuse the show-pointer button's own style class so ours match its
        // icon-only, no-label look instead of the bigger type-button style.
        const addIconButton = (mode, name, icon) => {
            this._buttons[mode] = new St.Button({
                style_class: 'screenshot-ui-show-pointer-button',
                toggle_mode: true,
                can_focus: true,
                accessible_name: name,
                child: new St.Icon(icon),
            });
            row.add_child(this._buttons[mode]);
        };

        if (useTypeRow) {
            // icon-label-button-container is the same style class the native
            // Selection/Screen/Window buttons use - their icon's size/stroke
            // weight comes from CSS keyed off this class, not icon properties.
            const box = new St.BoxLayout({
                style_class: 'icon-label-button-container',
            });
            // St.BoxLayout's 'vertical' property is gone in newer Shells; the
            // layout manager's orientation works on every supported version.
            box.layout_manager.orientation = Clutter.Orientation.VERTICAL;
            // 32px variant drawn like the native Selection/Screen/Window icons
            // (2px strokes on a 32px grid, rounded), so it matches at that size.
            box.add_child(new St.Icon({
                gicon: Gio.icon_new_for_string(
                    GLib.build_filenamev([this.path, 'icons', 'extract-text-large-symbolic.svg'])),
            }));
            box.add_child(new St.Label({ text: 'Extract Text' }));

            this._buttons.extract = new St.Button({
                style_class: 'screenshot-ui-type-button',
                toggle_mode: true,
                x_expand: true,
                child: box,
            });
            ui._typeButtonContainer.add_child(this._buttons.extract);
        } else {
            addIconButton('extract', 'Extract Text', { gicon: this._icon });
        }

        addIconButton('search', 'Search Text or QR Code', { icon_name: 'system-search-symbolic' });
        if (this._settings.get_boolean('enable-lens'))
            addIconButton('lens', 'Search with Google Lens', { icon_name: 'image-x-generic-symbolic' });

        for (const [mode, button] of Object.entries(this._buttons))
            button.connectObject('clicked', () => this._onOverlayButtonClicked(mode), this);


        // The native Screen/Selection/Window buttons are x_expand, but the
        // panel's computed expand starts out false and GNOME never recomputes
        // it. Removing our button from the top row (disable(), which also runs
        // when the screen locks on suspend) makes Clutter recompute it: the
        // native buttons' expand propagates up and the panel fills the whole
        // monitor. Setting x_expand explicitly stops the propagation. It is
        // left set on disable() on purpose: false is the value GNOME already
        // has, and unsetting it would trigger the same recompute.
        if (ui._panel)
            ui._panel.x_expand = false;
        else
            log.warn('screenshot UI panel not found; overlay may stretch');

        const bottomRow = ui._bottomRowContainer;
        if (bottomRow?.layout_manager instanceof Clutter.BinLayout) {
            this._nativeBottomRowLayout = bottomRow.layout_manager;
            bottomRow.layout_manager = new BottomRowLayout();
        } else {
            log.warn('screenshot UI bottom row not as expected; keeping its layout');
        }
    }

    _onOverlayButtonClicked(mode) {
        const ui = Main.screenshotUI;
        // toggle_mode flips .checked before 'clicked' fires, so this tells us
        // whether the user just turned this mode on or off.
        const entering = this._buttons[mode].checked;
        // Remember it for the next plain open; toggling off goes back to
        // normal screenshots. Shortcuts and the panel icon skip this on purpose.
        this._lastMode = entering ? mode : null;
        this._lastModeTime = GLib.get_monotonic_time();

        // Wait for 'closed' before reopening - close() doesn't reset the UI's
        // internal state synchronously, so calling open() right away gets
        // ignored (the UI thinks it's still open/closing). Defer with idle_add
        // too, since we're still on the same call stack as _finishClosing()
        // while the 'closed' handler runs.
        ui.connectObject('closed', () => {
            ui.disconnectObject(this);
            this._idleSourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._idleSourceId = null;
                if (entering) {
                    this._runCapture(mode);
                } else {
                    // Turned off mid-session: reopen a plain screenshot session.
                    ui.open();
                }
                return GLib.SOURCE_REMOVE;
            });
        }, this);
        ui.close();
    }

    // mode: 'extract' | 'search' | 'qr' | 'lens'
    async _runCapture(mode) {
        // One at a time: stacked _saveScreenshot patches restore in the wrong
        // order and would leave ours in place.
        if (this._capturing)
            return;

        // checked stays true for the whole capture, as a visible "this mode is
        // active" indicator, however the capture was triggered.
        if (this._buttons?.[mode])
            this._buttons[mode].checked = true;

        try {
            // capturePng() calls ui.open() synchronously; the flag keeps our
            // open() wrapper from redirecting that call back into here.
            this._ownCapture = true;
            let pending;
            try {
                const button = this._buttons?.[mode];
                pending = capturePng({
                    hideSelectionHighlight:
                        button?.get_parent() === Main.screenshotUI._typeButtonContainer,
                });
            } finally {
                this._ownCapture = false;
            }
            this._capturing = true;
            let image;
            try {
                image = await pending;
            } finally {
                this._capturing = false;
            }
            // this._settings is null if the extension got disabled meanwhile.
            if (!this._settings)
                return;

            if (mode === 'lens') {
                this._lens.open(image);
                return;
            }

            const { text, isQr } = await readImage(image.bytes, { qrOnly: mode === 'qr' });
            if (!this._settings)
                return;

            if (mode === 'qr' || (isQr && mode !== 'search')) {
                this._showQr(text);
            } else if (!text) {
                this._notify('No text found', 'The selected area did not contain recognizable text.');
            } else if (mode === 'search') {
                this._search(text, isQr);
            } else {
                this._copy(text);
                this._notify('OCR Complete', text.slice(0, 100));
            }
        } catch (err) {
            if (err.code === 'CANCELLED')
                return; // silent abort, expected UX

            if (err.code === 'ZBAR_NOT_FOUND') {
                this._notify('zbar not installed', 'Install zbar to scan QR codes.', { always: true });
                return;
            }

            if (err.code === 'TESSERACT_NOT_FOUND') {
                this._notify('Tesseract not installed', 'Install tesseract to use this extension.', { always: true });
                return;
            }

            this._notify('Capture Failed', err.message);
            log.error(err);
        } finally {
            if (this._buttons?.[mode])
                this._buttons[mode].checked = false;
        }
    }

    // Scan QR and Extract Text: always copy, and offer links behind an Open button.
    _showQr(text) {
        if (!text) {
            this._notify('No QR code found', 'The selected area did not contain a QR code.');
            return;
        }
        this._copy(text);
        if (qrKind(text) === 'link') {
            this._offerLink('QR code link copied', text);
        } else {
            this._notify('QR Code Copied', text.slice(0, 100));
        }
    }

    _search(text, isQr) {
        const kind = isQr ? qrKind(text) : 'text';

        if (kind === 'link') {
            this._offerLink('QR code link', text);
        } else if (kind === 'other') {
            this._copy(text);
            this._notify('QR content copied', 'Not searched, as it may contain private data.');
        } else {
            const url = buildSearchUrl(
                this._settings.get_string('search-engine'),
                this._settings.get_string('custom-search-url'),
                text);
            if (url)
                this._openUrl(url);
            else
                this._notify('Invalid search URL', 'The custom URL needs http(s) and %s.', { always: true });
        }
    }

    // Never open a QR link unasked. Shown even with notifications off, since
    // the Open button is the only way to open it.
    _offerLink(title, url) {
        this._notify(title, url, { always: true, action: ['Open', () => this._openUrl(url)] });
    }

    _copy(text) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    }

    _openUrl(url) {
        Gio.AppInfo.launch_default_for_uri(url, global.create_app_launch_context(0, -1));
    }

    _notify(title, body, { always = false, action = null } = {}) {
        if (!always && !this._settings.get_boolean('show-notifications'))
            return;

        // GNOME 45 has the older positional MessageTray API.
        const legacy = !MessageTray.Source.prototype.addNotification;
        const sourceTitle = 'Native Screenshot UI OCR Extended';

        if (!this._notifSource) {
            if (legacy) {
                const icon = this._icon;
                this._notifSource = new MessageTray.Source(sourceTitle);
                this._notifSource.getIcon = () => icon;
            } else {
                this._notifSource = new MessageTray.Source({ title: sourceTitle, icon: this._icon });
            }
            this._notifSource.connectObject('destroy', () => {
                this._notifSource = null;
            }, this);
            Main.messageTray.add(this._notifSource);
        }

        const notification = legacy
            ? new MessageTray.Notification(this._notifSource, title, body)
            : new MessageTray.Notification({ source: this._notifSource, title, body });
        // A notification with a button has to stay until the user sees it.
        if (legacy)
            notification.setTransient(!action);
        else
            notification.isTransient = !action;
        if (action)
            notification.addAction(...action);
        if (legacy)
            this._notifSource.showNotification(notification);
        else
            this._notifSource.addNotification(notification);
    }
}
