import { DEFAULT_SHOWTIME_TARGET_MINUTES, DEFAULT_SHOWTIME_WINDOW_MINUTES, formatShowtimeWindow } from './showtime-window.mjs';
import { formatReadableDate, isDateLabelOnOrAfter } from './showtime-date.mjs';

const BRANCH_ALIASES = {
    'bashundhara shopping complex': 'Bashundhara City Shopping Mall, Panthapath',
    'bashundhara shopping mall panthapath': 'Bashundhara City Shopping Mall, Panthapath',
    'military museum': 'Bangladesh Military Museum, Bijoy Sarani',
    centrepoint: 'Centrepoint, Uttara',
    'finlay square': 'Finlay Square, Chattogram',
    'bali arcade': 'Bali Arcade, Chattogram',
    'shimanto shambhar': 'Shimanto Shambhar, Dhanmondi 2',
    'shimanto tower': 'Shimanto Tower, Narayanganj',
    'sks tower': 'SKS Tower, Mohakhali',
    'sony square': 'Sony Square, Mirpur'
};

export function normalizeText(text) {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function resolveBranchName(branch) {
    return BRANCH_ALIASES[normalizeText(branch)] || branch;
}

export function parseShowtimeMinutes(text) {
    const match = text.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
    if (!match) return null;

    const hour = Number(match[1]);
    const minute = Number(match[2] || 0);
    if (hour < 1 || hour > 12 || minute > 59) return null;

    return (hour % 12) * 60 + minute + (match[3].toUpperCase() === 'PM' ? 12 * 60 : 0);
}

export function movieMatches(title, query) {
    const normalizedTitle = normalizeText(title);
    const normalizedQuery = normalizeText(query);
    return normalizedQuery.length > 0 && normalizedTitle.includes(normalizedQuery);
}

export function findFirstAvailableShowtime(daySchedules, movie, hallName, showtimeWindow = DEFAULT_SHOWTIME_WINDOW_MINUTES) {
    const { startMinutes, endMinutes } = showtimeWindow;
    const targetMinutes = Number.isFinite(showtimeWindow.targetMinutes)
        ? showtimeWindow.targetMinutes
        : DEFAULT_SHOWTIME_TARGET_MINUTES;
    const candidates = [];

    daySchedules.forEach((day, dayIndex) => {
        const row = day.movies.find((candidate) => movieMatches(candidate.title, movie));
        if (!row) return;

        for (const showtime of row.openShowtimes) {
            const minutes = parseShowtimeMinutes(showtime.time);
            if (minutes === null || minutes < startMinutes || minutes >= endMinutes) {
                continue;
            }

            const hasHallLabel = /\bhall\s+\d+\b/i.test(showtime.time);
            if (hallName && hasHallLabel && !normalizeText(showtime.time).includes(normalizeText(hallName))) {
                continue;
            }

            candidates.push({ ...showtime, minutes, date: day.date, dayIndex });
        }
    });

    candidates.sort((a, b) => {
        const distance = Math.abs(a.minutes - targetMinutes) - Math.abs(b.minutes - targetMinutes);
        if (distance !== 0) return distance;
        if (a.minutes !== b.minutes) return a.minutes - b.minutes;
        return a.dayIndex - b.dayIndex;
    });

    const best = candidates[0];
    if (!best) return null;

    const { dayIndex, ...result } = best;
    return result;
}

function normalizeWhitespace(text) {
    return text.replace(/\s+/g, ' ').trim();
}

async function getDateButtons(page) {
    const buttons = await page.locator('#main-content button[aria-pressed]').all();
    const dates = [];

    for (const button of buttons) {
        const text = normalizeWhitespace(await button.innerText());
        if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+\d{1,2}\s+[A-Za-z]{3}$/i.test(text)) {
            dates.push({ label: text, button });
        }
    }

    return dates;
}

async function selectBranch(page, branch) {
    const resolvedBranch = normalizeText(resolveBranchName(branch));
    const buttons = await page.locator('#main-content button[aria-pressed]').all();

    for (const button of buttons) {
        const text = normalizeText(await button.innerText());
        if (!text.includes(resolvedBranch)) continue;

        if ((await button.getAttribute('aria-pressed')) !== 'true') {
            await button.click();
            await page.waitForTimeout(500);
        }

        if ((await button.getAttribute('aria-pressed')) !== 'true') {
            throw new Error(`Could not select branch "${resolveBranchName(branch)}"`);
        }
        return;
    }

    throw new Error(`Branch "${resolveBranchName(branch)}" is not listed on the showtimes page`);
}

async function selectDate(page, dateLabel) {
    const dates = await getDateButtons(page);
    const date = dates.find((item) => item.label === dateLabel);
    if (!date) throw new Error(`Date "${dateLabel}" is no longer available on the showtimes page`);

    if ((await date.button.getAttribute('aria-pressed')) !== 'true') {
        await date.button.click();
        await page.waitForTimeout(500);
    }

    if ((await date.button.getAttribute('aria-pressed')) !== 'true') {
        throw new Error(`Could not select showtimes date "${dateLabel}"`);
    }
}

async function readMovieSchedule(page) {
    const movieLinks = await page.locator('#main-content a[href^="/movies/"]').all();
    const movies = [];

    for (const movieLink of movieLinks) {
        const title = normalizeWhitespace(await movieLink.innerText());
        const row = movieLink.locator('xpath=../..');
        const openLinks = await row.locator('a[data-testid="tenant-showtime-chip"]').all();
        const closedElements = await row.locator('[data-testid="tenant-showtime-chip-closed"]').all();
        const openShowtimes = [];

        for (const link of openLinks) {
            const time = await link.getAttribute('aria-label') || await link.innerText();
            const href = await link.getAttribute('href');
            if (time && href) openShowtimes.push({ time, href: new URL(href, 'https://starcineplex.com').href });
        }

        movies.push({
            title,
            openShowtimes,
            closedCount: closedElements.length
        });
    }

    return movies;
}

export async function fetchNowShowingMovies(page) {
    await page.waitForSelector('#main-content article h3 a[href^="/movies/"]', { timeout: 20000 });
    const links = await page.locator('#main-content article h3 a[href^="/movies/"]').all();
    const movies = [];

    for (const link of links) {
        const title = normalizeWhitespace(await link.innerText());
        const href = await link.getAttribute('href');
        if (title && href && !movies.some((movie) => movie.url === new URL(href, 'https://starcineplex.com').href)) {
            movies.push({ title, url: new URL(href, 'https://starcineplex.com').href });
        }
    }

    if (movies.length === 0) {
        throw new Error('The Now Showing page did not contain any movie titles');
    }
    return movies;
}

async function fetchMovieTitles(page, statusName) {
    await page.waitForSelector('#main-content article h3 a[href^="/movies/"]', { timeout: 20000 });
    const links = await page.locator('#main-content article h3 a[href^="/movies/"]').all();
    const titles = [];

    for (const link of links) {
        const title = normalizeWhitespace(await link.innerText());
        if (title && !titles.includes(title)) titles.push(title);
    }

    if (titles.length === 0) {
        throw new Error(`The ${statusName} page did not contain any movie titles`);
    }
    return titles;
}

export async function fetchNowShowingTitles(page) {
    return fetchMovieTitles(page, 'Now Showing');
}

export async function fetchComingSoonTitles(page) {
    return fetchMovieTitles(page, 'Coming Soon');
}

export async function findNextAvailableShowtimes(page, branches, movies, hallName, showtimeWindow = DEFAULT_SHOWTIME_WINDOW_MINUTES, startDate = null) {
    const windowLabel = formatShowtimeWindow(showtimeWindow.startMinutes, showtimeWindow.endMinutes);
    const initialDates = await getDateButtons(page);
    if (initialDates.length === 0) {
        throw new Error('No selectable dates were found on the showtimes page');
    }

    const scanDates = initialDates.filter(({ label }) => isDateLabelOnOrAfter(label, startDate));
    if (scanDates.length === 0) {
        console.log(`No showtime dates on or after ${formatReadableDate(startDate)}.`);
        return [];
    }
    if (startDate && scanDates.length < initialDates.length) {
        console.log(`Scanning ${scanDates.length} of ${initialDates.length} showtime dates from ${formatReadableDate(startDate)}.`);
    }

    const results = [];
    for (const branch of branches) {
        await selectBranch(page, branch);
        const daySchedules = [];

        for (const { label } of scanDates) {
            await selectDate(page, label);
            daySchedules.push({ date: label, movies: await readMovieSchedule(page) });
        }

        for (const movie of movies) {
            const available = findFirstAvailableShowtime(daySchedules, movie, hallName, showtimeWindow);
            if (available) {
                results.push({
                    branch: resolveBranchName(branch),
                    movie,
                    date: available.date,
                    time: available.time,
                    url: available.href
                });
            } else {
                console.log(`No open ${windowLabel} showtime for "${movie}" at "${branch}" across the available dates.`);
            }
        }
    }

    return results;
}
