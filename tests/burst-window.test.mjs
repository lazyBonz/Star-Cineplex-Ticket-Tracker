import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatClock,
    getScheduleDelay,
    isBurstActive,
    loadBurstConfig,
    parseClockToMinutes,
} from '../burst-window.mjs';

test('parseClockToMinutes accepts valid HH:MM clocks and rejects invalid ones', () => {
    assert.equal(parseClockToMinutes('16:55'), 16 * 60 + 55);
    assert.equal(parseClockToMinutes('0:05'), 5);
    assert.equal(parseClockToMinutes('23:59'), 23 * 60 + 59);
    assert.equal(parseClockToMinutes('24:00'), null);
    assert.equal(parseClockToMinutes('12:60'), null);
    assert.equal(parseClockToMinutes('noon'), null);
    assert.equal(parseClockToMinutes(1015), null);
});

test('formatClock renders minutes as HH:MM', () => {
    assert.equal(formatClock(16 * 60 + 55), '16:55');
    assert.equal(formatClock(5), '00:05');
});

test('loadBurstConfig applies defaults and validates environment overrides', () => {
    const defaults = loadBurstConfig({});
    assert.equal(defaults.enabled, false);
    assert.equal(defaults.startMinutes, 18 * 60);
    assert.equal(defaults.endMinutes, 19 * 60);
    assert.equal(defaults.intervalMinutes, 0.15);
    assert.equal(defaults.error, null);

    const custom = loadBurstConfig({
        BURST_WINDOW_ENABLED: 'true',
        BURST_WINDOW_START: '09:30',
        BURST_WINDOW_END: '09:45',
        BURST_INTERVAL_MINUTES: '0.5',
    });
    assert.equal(custom.enabled, true);
    assert.equal(custom.startMinutes, 9 * 60 + 30);
    assert.equal(custom.endMinutes, 9 * 60 + 45);
    assert.equal(custom.intervalMinutes, 0.5);

    const disabled = loadBurstConfig({ BURST_WINDOW_ENABLED: 'false' });
    assert.equal(disabled.enabled, false);

    const invalid = loadBurstConfig({ BURST_WINDOW_START: '18:00', BURST_WINDOW_END: '17:00' });
    assert.equal(invalid.enabled, false);
    assert.match(invalid.error, /END must be later/);
});

test('isBurstActive is true only inside the configured window', () => {
    const config = { enabled: true, startMinutes: 16 * 60 + 55, endMinutes: 17 * 60 + 10, intervalMinutes: 0.15 };
    assert.equal(isBurstActive(config, new Date(2026, 11, 14, 16, 54, 59)), false);
    assert.equal(isBurstActive(config, new Date(2026, 11, 14, 16, 55, 0)), true);
    assert.equal(isBurstActive(config, new Date(2026, 11, 14, 17, 9, 59)), true);
    assert.equal(isBurstActive(config, new Date(2026, 11, 14, 17, 10, 0)), false);
    assert.equal(isBurstActive({ ...config, enabled: false }, new Date(2026, 11, 14, 17, 0, 0)), false);
});

test('getScheduleDelay uses the normal interval outside the window and the burst interval inside it', () => {
    const config = { enabled: true, startMinutes: 16 * 60 + 55, endMinutes: 17 * 60 + 10, intervalMinutes: 0.15 };

    assert.deepEqual(
        getScheduleDelay(config, 5, new Date(2026, 11, 14, 15, 0, 0)),
        { delayMs: 5 * 60_000, burst: false }
    );
    assert.deepEqual(
        getScheduleDelay(config, 5, new Date(2026, 11, 14, 16, 55, 30)),
        { delayMs: 9_000, burst: true }
    );
    assert.deepEqual(
        getScheduleDelay(config, 5, new Date(2026, 11, 14, 17, 30, 0)),
        { delayMs: 5 * 60_000, burst: false }
    );
    assert.deepEqual(
        getScheduleDelay({ ...config, enabled: false }, 5, new Date(2026, 11, 14, 17, 0, 0)),
        { delayMs: 5 * 60_000, burst: false }
    );
});

test('getScheduleDelay pulls the next scan forward to the burst start when it would otherwise be missed', () => {
    const config = { enabled: true, startMinutes: 16 * 60 + 55, endMinutes: 17 * 60 + 10, intervalMinutes: 0.15 };

    assert.deepEqual(
        getScheduleDelay(config, 30, new Date(2026, 11, 14, 16, 54, 30)),
        { delayMs: 30_000, burst: false }
    );
});
