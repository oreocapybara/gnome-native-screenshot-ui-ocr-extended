import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { reflowText } from './text.js';
import * as log from './log.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

function ocrError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
}

// Private ScreenshotUI members a capture can't work without.
const REQUIRED_INTERNALS = [
    '_saveScreenshot', '_getSelectedGeometry', '_stageScreenshot', '_cursor',
    '_selectionButton', '_screenButton', '_windowButton', '_castButton', '_showPointerButton',
];

function _setSensitive(widget, sensitive) {
    widget.reactive = sensitive;
    widget.can_focus = sensitive;
    if (sensitive)
        widget.remove_style_pseudo_class('insensitive');
    else
        widget.add_style_pseudo_class('insensitive');
}

// Keep the native overlay's normal layout intact, but make Screen/Window
// capture, switching to screencast, and the cursor-visibility toggle
// unusable while an OCR capture is in progress - Selection-only, no
// recording, cursor forced off (OCR never wants the pointer baked in).
// With hideSelectionHighlight, Selection stays checked (it drives the area
// selector) but isn't drawn as such, so our own button is the only one lit.
function _restrictUiForOcr(ui, hideSelectionHighlight) {
    // The overlay remembers Screen/Window from last time; put it back later.
    const previousType = [ui._screenButton, ui._windowButton].find(button => button.checked);
    ui._selectionButton.checked = true;
    if (hideSelectionHighlight)
        ui._selectionButton.remove_style_pseudo_class('checked');

    // Window is already insensitive with no windows open, Cast without screencast support.
    const disabledButtons = [ui._screenButton, ui._windowButton, ui._castButton, ui._showPointerButton];
    const wasSensitive = disabledButtons.map(button => button.reactive);
    disabledButtons.forEach(button => _setSensitive(button, false));

    const cursorWasChecked = ui._showPointerButton.checked;
    ui._showPointerButton.checked = false;

    // The overlay's C (Screen) and P (pointer) keys don't check reactive.
    const keys = {};
    ui._screenButton.connectObject('notify::checked', () => {
        if (!ui._screenButton.checked)
            return;
        ui._selectionButton.checked = true;
        if (hideSelectionHighlight)
            ui._selectionButton.remove_style_pseudo_class('checked');
    }, keys);
    ui._showPointerButton.connectObject('notify::checked', () => {
        if (ui._showPointerButton.checked)
            ui._showPointerButton.checked = false;
    }, keys);

    return () => {
        ui._screenButton.disconnectObject(keys);
        ui._showPointerButton.disconnectObject(keys);
        disabledButtons.forEach((button, i) => _setSensitive(button, wasSensitive[i]));
        ui._showPointerButton.checked = cursorWasChecked;
        if (ui._selectionButton.checked)
            ui._selectionButton.add_style_pseudo_class('checked');
        if (previousType)
            previousType.checked = true;
    };
}

// ScreenshotUI's own _saveScreenshot() permanently saves to
// ~/Pictures/Screenshots, overwrites the clipboard with the image, and plays
// the shutter sound - none of which we want here. It's an instance method, so
// we can swap it out for the duration of one capture: same pixel-compositing
// logic, but keeping the PNG in memory and handing it to onImage.
function _patchSaveScreenshot(ui, onImage) {
    const original = ui._saveScreenshot;

    ui._saveScreenshot = async function () {
        const content = this._stageScreenshot.get_content();
        if (!content)
            return;

        const texture = content.get_texture();
        const [x, y, w, h] = this._getSelectedGeometry(true);
        let cursorTexture = this._cursor.content?.get_texture();
        if (!this._cursor.visible)
            cursorTexture = null;

        const stream = Gio.MemoryOutputStream.new_resizable();
        const pixbuf = await Shell.Screenshot.composite_to_stream(
            texture, x, y, w, h, this._scale,
            cursorTexture ?? null, this._cursor.x * this._scale,
            this._cursor.y * this._scale, this._cursorScale, stream
        );
        stream.close(null);

        onImage({
            bytes: stream.steal_as_bytes(),
            width: pixbuf.get_width(),
            height: pixbuf.get_height(),
        });
    };

    return () => {
        ui._saveScreenshot = original;
    };
}

// org.gnome.Shell.Screenshot's SelectArea/ScreenshotArea D-Bus methods are
// gated by a sender allow-list (only SettingsDaemon.MediaKeys and the
// screenshot portal backend) with no exemption for extensions, so calling
// them ourselves always returns AccessDenied. Main.screenshotUI captures
// pixels via the Shell.Screenshot GObject directly, in-process, bypassing
// that D-Bus gate entirely - so we drive that UI instead of the D-Bus API.
export function capturePng({ hideSelectionHighlight = false } = {}) {
    return new Promise((resolve, reject) => {
        const ui = Main.screenshotUI;
        const missing = REQUIRED_INTERNALS.filter(name => !ui?.[name]);
        if (missing.length) {
            log.warn('screenshot UI internals not found:', missing.join(', '));
            reject(ocrError('UNSUPPORTED', 'This GNOME version\'s screenshot UI is not supported'));
            return;
        }
        let gotImage = false;
        let done = false;
        let restoreButtons = () => {};
        const restoreSave = _patchSaveScreenshot(ui, image => {
            gotImage = true;
            cleanup();
            resolve(image);
        });

        const tracker = {};
        ui.connectObject(
            'closed', () => {
                cleanup();
                if (!gotImage)
                    reject(ocrError('CANCELLED', 'Screenshot was cancelled'));
            },
            tracker);

        function cleanup() {
            done = true;
            ui.disconnectObject(tracker);
            restoreButtons();
            restoreSave();
        }

        // Apply restrictions after open() resolves, not before - open() sets
        // up the chosen mode's button states itself, which would otherwise
        // clobber our disabling if we did it first.
        ui.open().then(() => {
            // 'closed' already fired, e.g. open() couldn't grab input.
            if (done)
                return;
            // open() returns without showing anything while recording, so
            // 'closed' would never come and our patch would outlive us.
            if (!ui.visible) {
                cleanup();
                reject(ocrError('CANCELLED', 'Screenshot UI did not open'));
                return;
            }
            restoreButtons = _restrictUiForOcr(ui, hideSelectionHighlight);
        }).catch(e => {
            cleanup();
            reject(e);
        });
    });
}

async function _run(argv) {
    const proc = Gio.Subprocess.new(
        argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE
    );
    const [stdout, stderr] = await proc.communicate_utf8_async(null, null);
    return { ok: proc.get_successful(), stdout, stderr };
}

// zbar is optional: if it's missing or finds nothing, fall through to OCR.
// QR-only scans need it, so for those a missing zbar is an error.
async function _readQr(filePath, required) {
    try {
        const { ok, stdout } = await _run(
            ['zbarimg', '--quiet', '--raw', '-Sdisable', '-Sqrcode.enable', filePath]);
        return ok ? stdout.trim() : '';
    } catch (e) {
        if (required && e.matches?.(GLib.SpawnError, GLib.SpawnError.NOENT))
            throw ocrError('ZBAR_NOT_FOUND', 'zbar is not installed');
        if (required)
            throw e;
        return '';
    }
}

async function _runTesseract(filePath) {
    let result;
    try {
        result = await _run(['tesseract', filePath, 'stdout']);
    } catch (e) {
        if (e.matches?.(GLib.SpawnError, GLib.SpawnError.NOENT))
            throw ocrError('TESSERACT_NOT_FOUND', 'tesseract is not installed');
        throw e;
    }

    if (!result.ok)
        throw ocrError('TESSERACT_FAILED', result.stderr.trim() || 'tesseract exited with an error');

    return reflowText(result.stdout);
}

function _cleanupFile(filePath) {
    try {
        Gio.File.new_for_path(filePath).delete(null);
    } catch (e) {
        log.warn('failed to clean up', filePath, e);
    }
}

/**
 * Reads a QR code from the image, or failing that its text (unless qrOnly).
 * @returns {Promise<{text: string, isQr: boolean}>} text is '' if nothing found
 * @throws {Error} tagged with .code: 'TESSERACT_NOT_FOUND' | 'TESSERACT_FAILED' | 'ZBAR_NOT_FOUND'
 */
export async function readImage(bytes, { qrOnly = false } = {}) {
    // The user runtime dir is private to this user, unlike /tmp.
    const filePath = GLib.build_filenamev([
        GLib.get_user_runtime_dir(),
        `ocr-to-clipboard-${GLib.uuid_string_random()}.png`,
    ]);
    Gio.File.new_for_path(filePath).replace_contents(
        bytes.get_data(), null, false, Gio.FileCreateFlags.PRIVATE, null);

    try {
        const qr = await _readQr(filePath, qrOnly);
        if (qr || qrOnly)
            return { text: qr, isQr: true };
        return { text: await _runTesseract(filePath), isQr: false };
    } finally {
        _cleanupFile(filePath);
    }
}
