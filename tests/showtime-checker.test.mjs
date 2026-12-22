import test from 'node:test';
import assert from 'node:assert/strict';
import {
    fetchComingSoonTitles,
    findFirstAvailableShowtime,
    findNextAvailableShowtimes,
    movieMatches,
    parseShowtimeMinutes,
    resolveBranchName
} from '../showtime-checker.mjs';
import { parseIsoDate } from '../showtime-date.mjs';

test('fetchComingSoonTitles lists movie titles from the Coming Soon movie cards', async () => {
    const links = ["K-POP: The Debut", "Narnia: The Magician's Nephew"].map((title) => ({
        innerText: async () => title
    }));
    const selectors = [];
    const page = {
        waitForSelector: async (selector) => selectors.push(selector),
        locator: (selector) => {
            selectors.push(selector);
            return { all: async () => links };
        }
    };

    assert.deepEqual(await fetchComingSoonTitles(page), [
        'K-POP: The Debut',
        "Narnia: The Magician's Nephew"
    ]);
    assert.ok(selectors.every((selector) => selector.includes('/movies/')));
});

test('findFirstAvailableShowtime advances to the next date when today has no open showtimes', () => {
    const result = findFirstAvailableShowtime([
        { date: 'Wed 09 Dec', movies: [{ title: 'Example Movie', openShowtimes: [] }] },
        {
            date: 'Thu 10 Dec',
            movies: [{
                title: 'Example Movie',
                openShowtimes: [
                    { time: '6:15 PM', href: 'https://starcineplex.com/show/615' },
                    { time: '5:30 PM', href: 'https://starcineplex.com/show/530' }
                ]
            }]
        }
    ], 'Example Movie');

    assert.deepEqual(result, {
        time: '5:30 PM',
        href: 'https://starcineplex.com/show/530',
        minutes: 1050,
        date: 'Thu 10 Dec'
    });
});

test('findFirstAvailableShowtime ignores times outside the configured evening window', () => {
    const result = findFirstAvailableShowtime([
        {
            date: 'Wed 09 Dec',
            movies: [{
                title: 'Example Movie',
                openShowtimes: [
                    { time: '4:59 PM', href: '/before-window' },
                    { time: '8:00 PM', href: '/at-window-end' }
                ]
            }]
        }
    ], 'Example Movie');

    assert.equal(result, null);
});

test('findFirstAvailableShowtime includes 7:00 PM in the default window and respects a custom window', () => {
    const daySchedules = [{
        date: 'Wed 09 Dec',
        movies: [{
            title: 'Example Movie',
            openShowtimes: [
                { time: '6:30 PM', href: '/630' },
                { time: '7:00 PM', href: '/700' },
                { time: '8:30 PM', href: '/830' }
            ]
        }]
    }];

    assert.equal(findFirstAvailableShowtime(daySchedules, 'Example Movie').href, '/630');
    assert.equal(
        findFirstAvailableShowtime(daySchedules, 'Example Movie', null, {
            startMinutes: 19 * 60,
            endMinutes: 21 * 60
        }).href,
        '/700'
    );
    assert.equal(
        findFirstAvailableShowtime(daySchedules, 'Example Movie', undefined, {
            startMinutes: 20 * 60,
            endMinutes: 22 * 60
        }).href,
        '/830'
    );
});

test('findFirstAvailableShowtime ranks times by closeness to the target across dates', () => {
    const daySchedules = [
        {
            date: 'Today 09 Dec',
            movies: [{
                title: 'Example Movie',
                openShowtimes: [
                    { time: '7:00 PM', href: '/today-700' },
                    { time: '5:30 PM', href: '/today-530' }
                ]
            }]
        },
        {
            date: 'Tomorrow 10 Dec',
            movies: [{
                title: 'Example Movie',
                openShowtimes: [
                    { time: '5:00 PM', href: '/tomorrow-500' }
                ]
            }]
        }
    ];

    const closestToFour = findFirstAvailableShowtime(daySchedules, 'Example Movie', null, {
        startMinutes: 17 * 60,
        endMinutes: 20 * 60,
        targetMinutes: 16 * 60
    });
    assert.equal(closestToFour.href, '/tomorrow-500');
    assert.equal(closestToFour.date, 'Tomorrow 10 Dec');

    const closestToSeven = findFirstAvailableShowtime(daySchedules, 'Example Movie', null, {
        startMinutes: 17 * 60,
        endMinutes: 20 * 60,
        targetMinutes: 19 * 60
    });
    assert.equal(closestToSeven.href, '/today-700');
});

test('findFirstAvailableShowtime prefers the selected hall when showtime labels identify halls', () => {
    const result = findFirstAvailableShowtime([
        {
            date: 'Wed 09 Dec',
            movies: [{
                title: 'Example Movie',
                openShowtimes: [
                    { time: '5:15 PM - Hall 2', href: '/hall-2' },
                    { time: '5:30 PM - Hall 1', href: '/hall-1' }
                ]
            }]
        }
    ], 'Example Movie', 'Hall 1');

    assert.equal(result.href, '/hall-1');
    assert.equal(result.time, '5:30 PM - Hall 1');
});

test('findNextAvailableShowtimes skips date tabs before the configured start date', async () => {
    const clicked = [];
    let branchPressed = true;
    const branchButton = {
        label: 'Test Branch',
        innerText: async () => 'Test Branch',
        getAttribute: async (name) => (name === 'aria-pressed' ? String(branchPressed) : null),
        click: async () => {
            branchPressed = true;
            clicked.push('Test Branch');
        },
    };
    const dateButtons = ['Wed 16 Dec', 'Thu 17 Dec', 'Fri 18 Dec', 'Sat 19 Dec', 'Sun 20 Dec', 'Mon 21 Dec']
        .map((label) => {
            let pressed = false;
            return {
                label,
                innerText: async () => label,
                getAttribute: async (name) => (name === 'aria-pressed' ? String(pressed) : null),
                click: async () => {
                    pressed = true;
                    clicked.push(label);
                },
            };
        });
    const buttons = [branchButton, ...dateButtons];
    const page = {
        locator(selector) {
            if (selector === '#main-content button[aria-pressed]') {
                return { all: async () => buttons };
            }
            return { all: async () => [] };
        },
        waitForTimeout: async () => {},
    };

    const results = await findNextAvailableShowtimes(
        page,
        ['Test Branch'],
        ['Example Movie'],
        null,
        { startMinutes: 17 * 60, endMinutes: 20 * 60 },
        parseIsoDate('2026-12-20')
    );

    assert.deepEqual(results, []);
    assert.deepEqual(clicked, ['Sun 20 Dec', 'Mon 21 Dec']);
});

test('resolveBranchName maps the saved Bashundhara branch label to the live site label', () => {
    assert.equal(
        resolveBranchName('Bashundhara Shopping Complex'),
        'Bashundhara City Shopping Mall, Panthapath'
    );
});

test('movie matching ignores case and accepts a configured title keyword', () => {
    assert.equal(movieMatches('The Example Movie: Part Two', 'example movie'), true);
    assert.equal(movieMatches('Another Film', 'example movie'), false);
});

test('parseShowtimeMinutes handles noon and rejects invalid time text', () => {
    assert.equal(parseShowtimeMinutes('12:00 PM'), 720);
    assert.equal(parseShowtimeMinutes('5:30 PM'), 1050);
    assert.equal(parseShowtimeMinutes('not a time'), null);
});
