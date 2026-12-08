import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

// Lens has no public upload API, and uploading from the Shell doesn't give a
// results page the browser can show. So a one-time loopback server hands the
// screenshot to the default browser, which posts it to Lens itself. The
// no-referrer policy is required: Lens answered 403 without it. Undocumented
// endpoint - if Google changes it, this is the code that breaks.
const SERVE_TIMEOUT_SECONDS = 120;
const SHUTDOWN_DELAY_SECONDS = 5;

// The browser needs a page to submit the form from; keep it to one quiet line.
function page(width, height) {
    return `<!doctype html><meta charset="utf-8"><title>Google Lens</title>
<meta name="color-scheme" content="light dark">
<style>
body { margin: 0; height: 100vh; display: grid; place-items: center;
    font: 15px system-ui, sans-serif; opacity: .6; }
</style>
<p id="s">Opening Google Lens…</p>
<form id="f" method="post" enctype="multipart/form-data">
<input type="file" name="encoded_image" hidden>
<input type="hidden" name="processed_image_dimensions" value="${width},${height}">
</form>
<script>
(async () => {
    const blob = await (await fetch('image.png')).blob();
    const data = new DataTransfer();
    data.items.add(new File([blob], 'screenshot.png', {type: 'image/png'}));
    const form = document.getElementById('f');
    form.elements.encoded_image.files = data.files;
    form.action = 'https://lens.google.com/v3/upload?ep=ccm&s=&st=' + Date.now();
    form.submit();
})().catch(e => document.getElementById('s').textContent = 'Could not send the picture to Google Lens: ' + e);
</script>`;
}

export class LensHandoff {
    open({ bytes, width, height }) {
        this.stop();

        const png = bytes.get_data();
        const html = new TextEncoder().encode(page(width, height));
        const root = `/${GLib.uuid_string_random()}/`;

        this._server = new Soup.Server();
        this._server.add_handler(null, (_server, msg, path) => {
            const isImage = path === `${root}image.png`;
            if (!isImage && path !== root) {
                msg.set_status(404, null);
                return;
            }
            msg.set_status(200, null);
            const headers = msg.get_response_headers();
            headers.append('Cache-Control', 'no-store');
            headers.append('Referrer-Policy', 'no-referrer');
            headers.set_content_type(isImage ? 'image/png' : 'text/html', null);
            msg.get_response_body().append(isImage ? png : html);
            if (isImage)
                this._stopAfter(SHUTDOWN_DELAY_SECONDS);
        });
        this._server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
        this._stopAfter(SERVE_TIMEOUT_SECONDS);

        const url = `${this._server.get_uris()[0].to_string().replace(/\/$/, '')}${root}`;
        Gio.AppInfo.launch_default_for_uri(url, global.create_app_launch_context(0, -1));
    }

    _stopAfter(seconds) {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timeoutId = null;
            this.stop();
            return GLib.SOURCE_REMOVE;
        });
    }

    stop() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = null;
        this._server?.disconnect();
        this._server = null;
    }
}
