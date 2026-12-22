import { parseClockToMinutes } from './burst-window.mjs';

const DEFAULT_SHOWTIME_WINDOW = Object.freeze({
    start: '17:00',
    end: '20:00',
});
const DEFAULT_SHOWTIME_TARGET = '16:00';

export const DEFAULT_SHOWTIME_WINDOW_MINUTES = Object.freeze({
    startMinutes: parseClockToMinutes(DEFAULT_SHOWTIME_WINDOW.start),
    endMinutes: parseClockToMinutes(DEFAULT_SHOWTIME_WINDOW.end),
});
export const DEFAULT_SHOWTIME_TARGET_MINUTES = parseClockToMinutes(DEFAULT_SHOWTIME_TARGET);

function formatClock12(minutes) {
    const hours24 = Math.floor(minutes / 60);
    const remainder = String(minutes % 60).padStart(2, '0');
    const suffix = hours24 >= 12 ? 'PM' : 'AM';
    return `${hours24 % 12 || 12}:${remainder} ${suffix}`;
}

export function formatShowtimeWindow(startMinutes, endMinutes) {
    const startLabel = formatClock12(startMinutes);
    const endLabel = formatClock12(endMinutes);
    if (startLabel.endsWith('AM') === endLabel.endsWith('AM')) {
        return `${startLabel.slice(0, -3)}–${endLabel}`;
    }
    return `${startLabel}–${endLabel}`;
}

export function loadShowtimeWindow(env = process.env) {
    const rawStart = env.SHOWTIME_WINDOW_START || DEFAULT_SHOWTIME_WINDOW.start;
    const rawEnd = env.SHOWTIME_WINDOW_END || DEFAULT_SHOWTIME_WINDOW.end;
    const rawTarget = env.SHOWTIME_TARGET_TIME || DEFAULT_SHOWTIME_TARGET;
    const startMinutes = parseClockToMinutes(rawStart);
    const endMinutes = parseClockToMinutes(rawEnd);
    const targetMinutes = parseClockToMinutes(rawTarget);

    let error = null;
    if (startMinutes === null) {
        error = `Invalid SHOWTIME_WINDOW_START "${rawStart}". Expected HH:MM (24-hour).`;
    } else if (endMinutes === null) {
        error = `Invalid SHOWTIME_WINDOW_END "${rawEnd}". Expected HH:MM (24-hour).`;
    } else if (endMinutes <= startMinutes) {
        error = 'SHOWTIME_WINDOW_END must be later than SHOWTIME_WINDOW_START.';
    } else if (targetMinutes === null) {
        error = `Invalid SHOWTIME_TARGET_TIME "${rawTarget}". Expected HH:MM (24-hour).`;
    }

    const effective = error
        ? DEFAULT_SHOWTIME_WINDOW_MINUTES
        : { startMinutes, endMinutes };
    const effectiveTarget = error ? DEFAULT_SHOWTIME_TARGET_MINUTES : targetMinutes;

    return {
        startMinutes: effective.startMinutes,
        endMinutes: effective.endMinutes,
        targetMinutes: effectiveTarget,
        label: formatShowtimeWindow(effective.startMinutes, effective.endMinutes),
        targetLabel: formatClock12(effectiveTarget),
        error,
    };
}
