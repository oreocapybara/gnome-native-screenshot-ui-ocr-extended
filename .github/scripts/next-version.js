// Prints the version to release, or nothing if there is nothing to release.
// Usage: node next-version.js <last released version>, with commit messages
// since that release on stdin, NUL-separated.
import {readFileSync} from 'node:fs';
import process from 'node:process';

export function nextVersion(last, declared, commits) {
    const level = Math.max(0, ...commits.map(message => {
        if (/^\w+(\([^)]*\))?!:|^BREAKING CHANGE:/m.test(message))
            return 3;
        if (/^feat(\([^)]*\))?:/.test(message.trim()))
            return 2;
        return /^(fix|perf|refactor)(\([^)]*\))?:/.test(message.trim()) ? 1 : 0;
    }));

    // A higher version-name in metadata.json overrides the commit messages.
    if (declared.localeCompare(last, 'en', {numeric: true}) > 0)
        return declared;
    if (!level)
        return '';

    const [major, minor, patch] = last.split('.').map(Number);
    return [
        `${major}.${minor}.${patch + 1}`,
        `${major}.${minor + 1}.0`,
        `${major + 1}.0.0`,
    ][level - 1];
}

if (import.meta.filename === process.argv[1]) {
    const declared = JSON.parse(readFileSync('metadata.json', 'utf8'))['version-name'];
    const commits = readFileSync(0, 'utf8').split('\0');
    process.stdout.write(nextVersion(process.argv[2], declared, commits));
}
