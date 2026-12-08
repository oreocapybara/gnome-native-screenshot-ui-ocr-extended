// Run: node --test tests/text.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reflowText, qrKind, buildSearchUrl } from '../text.js';

test('reflow joins wrapped lines and keeps paragraphs', () => {
    assert.equal(reflowText('a long\nline\n\nnext\n'), 'a long line\n\nnext');
});

test('QR payloads: only http(s) is a link, secrets are never searched', () => {
    assert.equal(qrKind('https://example.com/a?b=1'), 'link');
    assert.equal(qrKind('HTTP://EXAMPLE.COM'), 'link');
    for (const data of ['WIFI:T:WPA;S:home;P:secret;;', 'otpauth://totp/x?secret=ABC',
        'mailto:a@b.c', 'BEGIN:VCARD\nFN:A\nEND:VCARD', 'javascript:alert(1)'])
        assert.equal(qrKind(data), 'other', data);
    assert.equal(qrKind('Note: bring snacks'), 'text');
    assert.equal(qrKind('4006381333931'), 'text');
    // zbarimg prints one code per line: a secret in any of them counts.
    assert.equal(qrKind('hello\nWIFI:T:WPA;S:home;P:secret;;'), 'other');
});

test('search URL encodes the query for each engine', () => {
    assert.equal(buildSearchUrl('google', '', 'a b&c\n\nd'),
        'https://www.google.com/search?q=a%20b%26c%20d');
    assert.match(buildSearchUrl('duckduckgo', '', 'x'), /^https:\/\/duckduckgo\.com\/\?q=x$/);
    assert.match(buildSearchUrl('bing', '', 'x'), /^https:\/\/www\.bing\.com\/search\?q=x$/);
    assert.equal(buildSearchUrl('custom', 'https://s.test/?q=%s', '$&'), 'https://s.test/?q=%24%26');
});

test('invalid custom URL gives null, long emoji text does not throw', () => {
    assert.equal(buildSearchUrl('custom', 'https://s.test/', 'x'), null);
    assert.equal(buildSearchUrl('custom', 'file:///tmp/%s', 'x'), null);
    assert.equal(buildSearchUrl('custom', 'https://s.test/a b?q=%s', 'x'), null);
    assert.equal(buildSearchUrl('custom', ' https://s.test/?q=%s ', 'x'), 'https://s.test/?q=x');
    assert.ok(buildSearchUrl('google', '', `a${'😀'.repeat(3000)}`));
});
