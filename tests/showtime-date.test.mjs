import test from 'node:test';
import assert from 'node:assert/strict';
import {
    formatIsoDate,
    isDateLabelOnOrAfter,
    loadShowtimeStartDate,
    parseDateLabel,
    parseIsoDate,
} from '../showtime-date.mjs';

function at(isoDate) {
    const [year, month, day] = isoDate.split('-').map(Number);
    return new Date(year, month - 1, day, 12);
}

test('parseDateLabel resolves weekday dates closest to the current date', () => {
    assert.equal(formatIsoDate(parseDateLabel('Wed 16 Dec', at('2026-12-15'))), '2026-12-16');
    assert.equal(formatIsoDate(parseDateLabel('Fri 01 Jan', at('2026-12-30'))), '2027-01-01');
    assert.equal(parseDateLabel('not a date', at('2026-12-15')), null);
});

test('parseDateLabel handles Today and Tomorrow labels', () => {
    assert.equal(formatIsoDate(parseDateLabel('Today 15 Dec', at('2026-12-15'))), '2026-12-15');
    assert.equal(formatIsoDate(parseDateLabel('Tomorrow 16 Dec', at('2026-12-15'))), '2026-12-16');
});

test('isDateLabelOnOrAfter filters dates before the configured start date', () => {
    const startDate = parseIsoDate('2026-12-20');
    const now = at('2026-12-15');

    assert.equal(isDateLabelOnOrAfter('Wed 16 Dec', startDate, now), false);
    assert.equal(isDateLabelOnOrAfter('Sat 19 Dec', startDate, now), false);
    assert.equal(isDateLabelOnOrAfter('Sun 20 Dec', startDate, now), true);
    assert.equal(isDateLabelOnOrAfter('Mon 21 Dec', startDate, now), true);
    assert.equal(isDateLabelOnOrAfter('Today 15 Dec', startDate, now), false);
    assert.equal(isDateLabelOnOrAfter('Wed 16 Dec', null, now), true);
});

test('loadShowtimeStartDate parses valid dates and ignores an empty value', () => {
    const empty = loadShowtimeStartDate({});
    assert.equal(empty.date, null);
    assert.equal(empty.label, 'Any date');
    assert.equal(empty.error, null);

    const configured = loadShowtimeStartDate({ SHOWTIME_START_DATE: '2026-12-20' });
    assert.equal(configured.isoDate, '2026-12-20');
    assert.equal(configured.label, '20 Dec 2026');
    assert.equal(configured.error, null);
});

test('loadShowtimeStartDate rejects malformed or impossible dates', () => {
    const malformed = loadShowtimeStartDate({ SHOWTIME_START_DATE: '20-12-2026' });
    assert.match(malformed.error, /Invalid SHOWTIME_START_DATE/);
    assert.equal(malformed.date, null);

    const impossible = loadShowtimeStartDate({ SHOWTIME_START_DATE: '2026-02-30' });
    assert.match(impossible.error, /Invalid SHOWTIME_START_DATE/);
    assert.equal(impossible.date, null);
});
