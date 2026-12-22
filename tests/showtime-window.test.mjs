import test from 'node:test';
import assert from 'node:assert/strict';
import { formatShowtimeWindow, loadShowtimeWindow } from '../showtime-window.mjs';

test('loadShowtimeWindow defaults to 5:00 PM to 8:00 PM', () => {
    const window = loadShowtimeWindow({});
    assert.equal(window.startMinutes, 17 * 60);
    assert.equal(window.endMinutes, 20 * 60);
    assert.equal(window.targetMinutes, 16 * 60);
    assert.equal(window.label, '5:00–8:00 PM');
    assert.equal(window.targetLabel, '4:00 PM');
    assert.equal(window.error, null);
});

test('loadShowtimeWindow accepts a custom target time', () => {
    const window = loadShowtimeWindow({ SHOWTIME_TARGET_TIME: '18:30' });
    assert.equal(window.targetMinutes, 18 * 60 + 30);
    assert.equal(window.targetLabel, '6:30 PM');
    assert.equal(window.error, null);

    const invalid = loadShowtimeWindow({ SHOWTIME_TARGET_TIME: '4 PM' });
    assert.match(invalid.error, /Invalid SHOWTIME_TARGET_TIME/);
    assert.equal(invalid.targetMinutes, 16 * 60);
    assert.equal(invalid.targetLabel, '4:00 PM');
});

test('loadShowtimeWindow accepts custom env range and formats 12-hour labels', () => {
    const window = loadShowtimeWindow({
        SHOWTIME_WINDOW_START: '09:30',
        SHOWTIME_WINDOW_END: '11:45'
    });

    assert.equal(window.startMinutes, 9 * 60 + 30);
    assert.equal(window.endMinutes, 11 * 60 + 45);
    assert.equal(window.label, '9:30–11:45 AM');
    assert.equal(window.error, null);
    assert.equal(formatShowtimeWindow(11 * 60, 14 * 60 + 30), '11:00 AM–2:30 PM');
});

test('loadShowtimeWindow falls back to defaults for invalid or reversed values', () => {
    const invalid = loadShowtimeWindow({
        SHOWTIME_WINDOW_START: '17:00',
        SHOWTIME_WINDOW_END: '25:00'
    });
    assert.match(invalid.error, /Invalid SHOWTIME_WINDOW_END/);
    assert.equal(invalid.label, '5:00–8:00 PM');
    assert.equal(invalid.startMinutes, 17 * 60);

    const reversed = loadShowtimeWindow({
        SHOWTIME_WINDOW_START: '20:00',
        SHOWTIME_WINDOW_END: '17:00'
    });
    assert.match(reversed.error, /later/);
    assert.equal(reversed.startMinutes, 17 * 60);
    assert.equal(reversed.endMinutes, 20 * 60);
});
