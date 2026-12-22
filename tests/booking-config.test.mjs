import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadBookingConfig } from '../booking-config.mjs';

test('loadBookingConfig reads a booking config file', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'star-cineplex-config-'));
    const configPath = path.join(directory, 'booking.config.json');
    fs.writeFileSync(configPath, JSON.stringify({
        group_size: 3,
        seat_min: 3,
        seat_max: 16,
    }), 'utf8');

    try {
        assert.deepEqual(loadBookingConfig(configPath), {
            group_size: 3,
            seat_min: 3,
            seat_max: 16,
        });
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
