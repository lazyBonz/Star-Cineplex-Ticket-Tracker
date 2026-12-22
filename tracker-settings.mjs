import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseScanInterval } from './scan-interval.mjs';

const PROJECT_DIR = path.dirname(fileURLToPath(import.meta.url));

export const SETTINGS_PATH = path.join(PROJECT_DIR, 'tracker.config.json');
export const SETTINGS_VERSION = 1;

function normalizeTextList(value, fieldName) {
    if (!Array.isArray(value)) {
        throw new Error(`Saved setup is missing "${fieldName}".`);
    }

    const items = value
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean);

    if (items.length === 0) {
        throw new Error(`Saved setup must include at least one ${fieldName} entry.`);
    }

    return [...new Set(items)];
}

export function normalizeTrackerSettings(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Saved setup must be a JSON object.');
    }

    if (raw.version !== SETTINGS_VERSION) {
        throw new Error(`Saved setup version ${raw.version ?? '(missing)'} is not supported.`);
    }

    if (!Array.isArray(raw.branches) || raw.branches.length === 0) {
        throw new Error('Saved setup must include at least one branch.');
    }

    const branches = raw.branches.map((entry, index) => {
        const branch = entry && typeof entry.branch === 'string' ? entry.branch.trim() : '';
        const hall = entry && typeof entry.hall === 'string' ? entry.hall.trim() : '';
        if (!branch || !hall) {
            throw new Error(`Saved setup branch ${index + 1} must include "branch" and "hall".`);
        }
        return { branch, hall };
    });

    const branchNames = new Set();
    for (const entry of branches) {
        if (branchNames.has(entry.branch)) {
            throw new Error(`Saved setup lists "${entry.branch}" more than once.`);
        }
        branchNames.add(entry.branch);
    }

    const intervalMinutes = parseScanInterval(String(raw.intervalMinutes ?? ''));
    if (intervalMinutes === null) {
        throw new Error('Saved setup has an invalid intervalMinutes value.');
    }

    return {
        version: SETTINGS_VERSION,
        savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : null,
        branches,
        movies: normalizeTextList(raw.movies, 'movie'),
        alerts: normalizeTextList(raw.alerts, 'alert app'),
        intervalMinutes,
    };
}

export function loadTrackerSettings(filePath = SETTINGS_PATH) {
    if (!fs.existsSync(filePath)) return null;

    let raw;
    try {
        raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
        throw new Error(`Could not read saved setup at ${filePath}: ${error.message}`, {
            cause: error
        });
    }

    return normalizeTrackerSettings(raw);
}

export function saveTrackerSettings(settings, filePath = SETTINGS_PATH) {
    const normalized = normalizeTrackerSettings({
        ...settings,
        version: SETTINGS_VERSION,
        savedAt: new Date().toISOString(),
    });

    fs.writeFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
    return normalized;
}
