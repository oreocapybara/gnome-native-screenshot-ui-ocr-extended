import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextVersion} from '../.github/scripts/next-version.js';

const next = (...commits) => nextVersion('1.2.3', '1.2.3', commits);

test('commit prefixes pick the bump', () => {
    assert.equal(next('fix: a'), '1.2.4');
    assert.equal(next('fix: a', '\nfeat(ui): b'), '1.3.0');
    assert.equal(next('feat: a', 'refactor!: b'), '2.0.0');
    assert.equal(next('fix: a\n\nBREAKING CHANGE: b'), '2.0.0');
});

test('nothing releasable gives no version', () => {
    assert.equal(next('docs: a', 'ci: b', 'chore: c', 'Merge pull request #1'), '');
    assert.equal(next(''), '');
});

test('a higher metadata.json version wins', () => {
    assert.equal(nextVersion('0.9.0', '0.10.0', ['docs: a']), '0.10.0');
    assert.equal(nextVersion('1.0.0', '0.1.2', ['fix: a']), '1.0.1');
});
