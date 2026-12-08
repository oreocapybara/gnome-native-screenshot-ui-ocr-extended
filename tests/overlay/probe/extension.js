// Test probe for tests/overlay/run.sh: checks the screenshot overlay panel
// never stretches to the monitor width, with Extract Text in the top row,
// across disable() and enable() of the extension (what a screen lock does).
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = 'ocr-to-clipboard@oreocapybara';
const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
const report = (...args) => console.log('[PROBE]', ...args);

export default class Probe extends Extension {
    enable() {
        // Runs once; the shell is terminated at the end.
        if (globalThis.__ocrProbeStarted)
            return;
        globalThis.__ocrProbeStarted = true;
        this._run()
            .catch(e => report('FAIL error', e, e.stack))
            .finally(() => global.context.terminate());
    }

    disable() {}

    async _measure(step) {
        const ui = Main.screenshotUI;
        await wait(300);
        ui.open();
        await wait(900);
        const panel = Math.round(ui._panel.width);
        const monitor = Main.layoutManager.primaryMonitor.width;
        const ok = panel < monitor * 0.9;
        report(step, `panel ${panel}px of ${monitor}px`, ok ? 'ok' : 'STRETCHED');
        ui.close();
        await wait(900);
        return ok;
    }

    async _run() {
        await wait(1500);
        const extPath = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', UUID]);
        const schema = Gio.SettingsSchemaSource.new_from_directory(
            GLib.build_filenamev([extPath, 'schemas']), Gio.SettingsSchemaSource.get_default(), false)
            .lookup('org.gnome.shell.extensions.ocr-to-clipboard', false);
        new Gio.Settings({ settings_schema: schema }).set_boolean('show-overlay-button-in-type-row', true);
        await wait(300);

        const results = [await this._measure('enabled')];
        Main.extensionManager.disableExtension(UUID);
        results.push(await this._measure('after disable'));
        Main.extensionManager.enableExtension(UUID);
        results.push(await this._measure('after re-enable'));
        results.push(await this._measure('reopened'));

        report(results.every(Boolean) ? 'PASS' : 'FAIL');
    }
}
