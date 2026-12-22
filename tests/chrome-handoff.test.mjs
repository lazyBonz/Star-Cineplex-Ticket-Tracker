import test from 'node:test';
import assert from 'node:assert/strict';
import { validateStarCineplexBookingUrl } from '../chrome-handoff.mjs';

test('validateStarCineplexBookingUrl accepts official HTTPS booking links', () => {
    assert.equal(
        validateStarCineplexBookingUrl('https://starcineplex.com/showtime/123'),
        'https://starcineplex.com/showtime/123'
    );
});

test('validateStarCineplexBookingUrl rejects non-HTTPS and non-Star Cineplex links', () => {
    assert.throws(() => validateStarCineplexBookingUrl('http://starcineplex.com/showtime/123'), /outside https/);
    assert.throws(() => validateStarCineplexBookingUrl('https://starcineplex.com.evil.test/showtime/123'), /outside https/);
    assert.throws(() => validateStarCineplexBookingUrl('https://user@starcineplex.com/showtime/123'), /outside https/);
});
