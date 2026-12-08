import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const ENGINES = ['google', 'duckduckgo', 'bing', 'custom'];

const SHORTCUTS = [
    ['capture-ocr-shortcut', 'Extract text', 'Copy the text or QR code content to the clipboard'],
    ['search-ocr-shortcut', 'Search', 'Search the recognized text or QR code content'],
    ['lens-shortcut', 'Google Lens', 'Search the selected picture. Needs Google Lens turned on'],
];

function isValidCustomUrl(url) {
    return /^https?:\/\/\S+$/i.test(url) && url.includes('%s');
}

export default class OcrToClipboardPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const bind = (key, row) =>
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);

        window.set_default_size(600, 640);
        window.add(this._buildGeneralPage(settings, bind));
        window.add(this._buildSearchPage(settings));
        window.add(this._buildLensPage(bind));
        window.add(this._buildShortcutsPage(settings, window));
    }

    _buildGeneralPage(settings, bind) {
        const page = new Adw.PreferencesPage({
            title: 'General',
            icon_name: 'preferences-system-symbolic',
        });

        const appearance = new Adw.PreferencesGroup({ title: 'Appearance' });
        page.add(appearance);

        const panelIconRow = new Adw.SwitchRow({
            title: 'Panel icon',
            subtitle: 'Show the OCR icon in the top panel',
        });
        bind('show-panel-icon', panelIconRow);
        appearance.add(panelIconRow);

        const notifRow = new Adw.SwitchRow({
            title: 'Notifications',
            subtitle: 'Show a banner after each capture',
        });
        bind('show-notifications', notifRow);
        appearance.add(notifRow);

        const overlay = new Adw.PreferencesGroup({
            title: 'Screenshot overlay',
            description: 'Bottom row: icon only, next to Show Pointer.\n' +
                'Top row: button with a label, next to Screen, Window and Selection.',
        });
        page.add(overlay);

        const key = 'show-overlay-button-in-type-row';
        const placementRow = new Adw.ComboRow({
            title: 'Extract Text button',
            subtitle: 'Where the button appears',
            model: Gtk.StringList.new(['Bottom row, icon only', 'Top row, with label']),
        });
        const sync = () => {
            const selected = settings.get_boolean(key) ? 1 : 0;
            if (placementRow.selected !== selected)
                placementRow.selected = selected;
        };
        sync();
        placementRow.connect('notify::selected', () => {
            settings.set_boolean(key, placementRow.selected === 1);
        });
        settings.connect(`changed::${key}`, sync);
        overlay.add(placementRow);

        const rememberRow = new Adw.SpinRow({
            title: 'Keep last mode for',
            subtitle: 'Minutes before Print Screen goes back to normal screenshots. 0 keeps it until you turn it off',
            adjustment: new Gtk.Adjustment({ lower: 0, upper: 120, step_increment: 1, page_increment: 5 }),
        });
        settings.bind('remember-mode-minutes', rememberRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        overlay.add(rememberRow);

        return page;
    }

    _buildSearchPage(settings) {
        const page = new Adw.PreferencesPage({
            title: 'Search',
            icon_name: 'system-search-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Search engine',
            description: 'Used when you search recognized text. A QR code link is never ' +
                'opened without asking first.',
        });
        page.add(group);

        const engineRow = new Adw.ComboRow({
            title: 'Search engine',
            model: Gtk.StringList.new(['Google', 'DuckDuckGo', 'Bing', 'Custom']),
        });
        group.add(engineRow);

        const customRow = new Adw.EntryRow({ title: 'Custom URL' });
        settings.bind('custom-search-url', customRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(customRow);

        const hint = new Gtk.Label({
            label: 'Must start with http:// or https:// and contain %s, which is replaced ' +
                'by the search text.',
            wrap: true,
            xalign: 0,
            css_classes: ['dim-label', 'caption'],
            margin_top: 6,
            margin_start: 12,
            margin_end: 12,
        });
        group.add(hint);

        const refreshCustom = () => {
            const custom = ENGINES[engineRow.selected] === 'custom';
            customRow.visible = custom;
            hint.visible = custom;
            const url = customRow.text.trim();
            if (custom && url !== '' && !isValidCustomUrl(url))
                customRow.add_css_class('error');
            else
                customRow.remove_css_class('error');
        };
        const syncEngine = () => {
            const index = Math.max(0, ENGINES.indexOf(settings.get_string('search-engine')));
            if (engineRow.selected !== index)
                engineRow.selected = index;
            refreshCustom();
        };
        syncEngine();
        engineRow.connect('notify::selected', () => {
            settings.set_string('search-engine', ENGINES[engineRow.selected]);
            refreshCustom();
        });
        customRow.connect('notify::text', refreshCustom);
        settings.connect('changed::search-engine', syncEngine);

        return page;
    }

    _buildLensPage(bind) {
        const page = new Adw.PreferencesPage({
            title: 'Google Lens',
            icon_name: 'camera-photo-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Google Lens',
            description: 'Off by default. When you use it, the selected picture is ' +
                'uploaded to Google. It relies on an undocumented Google endpoint, so ' +
                'it may stop working at any time.',
        });
        page.add(group);

        const lensRow = new Adw.SwitchRow({
            title: 'Enable Google Lens',
            subtitle: 'Adds a button to the screenshot overlay and a shortcut',
        });
        bind('enable-lens', lensRow);
        group.add(lensRow);

        return page;
    }

    _buildShortcutsPage(settings, window) {
        const page = new Adw.PreferencesPage({
            title: 'Shortcuts',
            icon_name: 'input-keyboard-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: 'Keyboard shortcuts',
            // The description is Pango markup, so the key names must be escaped.
            description: GLib.markup_escape_text('To change a shortcut, set its key with gsettings, for example:\n' +
                `gsettings --schemadir ${GLib.build_filenamev([this.path, 'schemas'])} ` +
                'set org.gnome.shell.extensions.ocr-to-clipboard ' +
                'search-ocr-shortcut "[\'<Super><Shift>f\']"', -1),
        });
        page.add(group);

        const labels = [];
        for (const [key, title, subtitle] of SHORTCUTS) {
            const label = new Gtk.ShortcutLabel({
                accelerator: settings.get_strv(key).join(' '),
                disabled_text: 'Not set',
                valign: Gtk.Align.CENTER,
            });
            const row = new Adw.ActionRow({ title, subtitle });
            row.add_suffix(label);
            group.add(row);

            const id = settings.connect(`changed::${key}`, () => {
                label.accelerator = settings.get_strv(key).join(' ');
            });
            labels.push(id);
        }

        window.connect('close-request', () => {
            labels.forEach(id => settings.disconnect(id));
            return false;
        });

        return page;
    }
}
