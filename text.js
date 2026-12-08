// Pure helpers with no gi:// imports, so tests/text.test.js can run them in Node.

const ENGINES = {
    google: 'https://www.google.com/search?q=%s',
    duckduckgo: 'https://duckduckgo.com/?q=%s',
    bing: 'https://www.bing.com/search?q=%s',
};

// ponytail: fixed cap so a full-screen selection can't build a URL that the
// browser or search engine rejects.
const MAX_QUERY_CHARS = 2000;

// Tesseract emits a single '\n' for line-wraps within a paragraph and '\n\n'
// for actual paragraph breaks. Copying that raw would paste wrapped
// sentences as broken-looking separate lines, so single newlines are
// rejoined into flowing text while real paragraph breaks are kept.
export function reflowText(text) {
    return text
        .split(/\n{2,}/)
        .map(paragraph => paragraph.replace(/\n/g, ' ').replace(/ {2,}/g, ' ').trim())
        .filter(paragraph => paragraph.length > 0)
        .join('\n\n');
}

// 'link' may be offered for opening, 'text' may be searched, 'other' (Wi-Fi,
// otpauth, mailto, vCard, ...) is only ever copied - it can hold secrets.
export function qrKind(data) {
    if (/^https?:\/\/\S+$/i.test(data))
        return 'link';
    // Every line is checked: zbarimg prints one line per code found.
    return /^[a-z][a-z0-9+.-]*:\S/im.test(data) ? 'other' : 'text';
}

/** @returns {string|null} null if the custom URL is not http(s) with a %s */
export function buildSearchUrl(engine, customUrl, text) {
    const template = ENGINES[engine] ?? customUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(template) || !template.includes('%s'))
        return null;

    // Array.from splits by code point, so the cap can't cut an emoji in half.
    const query = Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, MAX_QUERY_CHARS).join('');
    return template.replace('%s', () => encodeURIComponent(query));
}
