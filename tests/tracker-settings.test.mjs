import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    normalizeTrackerSettings,
    loadTrackerSettings,
    saveTrackerSettings,
} from '../tracker-settings.mjs';

function tempSettingsPath() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'star-cineplex-settings-'));
    return {
        directory,
        filePath: path.join(directory, 'tracker.config.json'),
    };
}

const validSettings = {
    version: 1,
    branches: [
        { branch: 'Bashundhara Shopping Mall, Panthapath', hall: 'Hall 1' },
        { branch: 'Centrepoint, Uttara', hall: 'Hall 2 (Royal)' },
    ],
    movies: ['Test Movie'],
    alerts: ['telegram', 'whatsapp'],
    intervalMinutes: 0.15,
};

test('saveTrackerSettings writes and reloads a normalized setup', () => {
    const { directory, filePath } = tempSettingsPath();

    try {
        const saved = saveTrackerSettings(validSettings, filePath);
        assert.equal(saved.version, 1);
        assert.match(saved.savedAt, /^\d{4}-\d{2}-\d{2}T/);

        const loaded = loadTrackerSettings(filePath);
        assert.deepEqual(loaded.branches, validSettings.branches);
        assert.deepEqual(loaded.movies, ['Test Movie']);
        assert.deepEqual(loaded.alerts, ['telegram', 'whatsapp']);
        assert.equal(loaded.intervalMinutes, 0.15);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('loadTrackerSettings returns null when no saved setup exists', () => {
    const { directory, filePath } = tempSettingsPath();

    try {
        assert.equal(loadTrackerSettings(filePath), null);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

test('normalizeTrackerSettings trims values and removes duplicates', () => {
    const normalized = normalizeTrackerSettings({
        ...validSettings,
        movies: ['  Test Movie  ', 'Test Movie'],
        alerts: ['telegram', ' telegram '],
    });

    assert.deepEqual(normalized.movies, ['Test Movie']);
    assert.deepEqual(normalized.alerts, ['telegram']);
});

test('normalizeTrackerSettings rejects incomplete or invalid setups', () => {
    assert.throws(
        () => normalizeTrackerSettings({ ...validSettings, branches: [] }),
        /at least one branch/
    );
    assert.throws(
        () => normalizeTrackerSettings({ ...validSettings, branches: [{ branch: 'Only Branch' }] }),
        /must include "branch" and "hall"/
    );
    assert.throws(
        () => normalizeTrackerSettings({
            ...validSettings,
            branches: [validSettings.branches[0], validSettings.branches[0]],
        }),
        /more than once/
    );
    assert.throws(
        () => normalizeTrackerSettings({ ...validSettings, movies: [] }),
        /at least one movie/
    );
    assert.throws(
        () => normalizeTrackerSettings({ ...validSettings, alerts: [] }),
        /at least one alert app/
    );
    assert.throws(
        () => normalizeTrackerSettings({ ...validSettings, intervalMinutes: 99 }),
        /invalid intervalMinutes/
    );
    assert.throws(
        () => normalizeTrackerSettings({ ...validSettings, version: 2 }),
        /version 2 is not supported/
    );
});
