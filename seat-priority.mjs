const DEFAULT_ROW_PRIORITY = ['J', 'H', 'G', 'K', 'L', 'M', 'N'];
const DEFAULT_SEAT_MIN = 3;
const DEFAULT_SEAT_MAX = 16;
const DEFAULT_GROUP_SIZE = 3;
const DEFAULT_SEAT_PADDING = 2;

export function getCenteredBlockStarts(seatMin, seatMax, groupSize) {
    if (!Number.isInteger(seatMin) ||
        !Number.isInteger(seatMax) ||
        !Number.isInteger(groupSize) ||
        groupSize < 1 ||
        seatMax - seatMin + 1 < groupSize) {
        throw new Error('Invalid seat range or group size');
    }

    const center = (seatMin + seatMax) / 2;
    const starts = [];
    for (let start = seatMin; start <= seatMax - groupSize + 1; start += 1) {
        starts.push(start);
    }

    return starts.sort((a, b) => {
        const aCenter = a + (groupSize - 1) / 2;
        const bCenter = b + (groupSize - 1) / 2;
        const distance = Math.abs(aCenter - center) - Math.abs(bCenter - center);
        if (distance !== 0) return distance;
        return b - a;
    });
}

export function buildSeatBlockPriority(config = {}) {
    if (Array.isArray(config.block_priority) && config.block_priority.length > 0) {
        return config.block_priority;
    }

    if (!Number.isInteger(config.seat_min) && !Number.isInteger(config.seat_max)) {
        return null;
    }

    const groupSize = Number.isInteger(config.group_size) && config.group_size > 0
        ? config.group_size
        : DEFAULT_GROUP_SIZE;
    const seatMin = Number.isInteger(config.seat_min) ? config.seat_min : DEFAULT_SEAT_MIN;
    const seatMax = Number.isInteger(config.seat_max) ? config.seat_max : DEFAULT_SEAT_MAX;
    const padding = Number.isInteger(config.seat_padding) && config.seat_padding > 0
        ? config.seat_padding
        : DEFAULT_SEAT_PADDING;
    const rowPriority = Array.isArray(config.row_priority) && config.row_priority.length > 0
        ? config.row_priority.filter((row) => typeof row === 'string' && row.trim().length > 0)
        : DEFAULT_ROW_PRIORITY;
    const rows = config.rows || {};
    const starts = getCenteredBlockStarts(seatMin, seatMax, groupSize);
    const blocks = [];

    for (const start of starts) {
        for (const row of rowPriority) {
            const rowConfig = rows[row] || {};
            const rowMin = Number.isInteger(rowConfig.seat_min) ? rowConfig.seat_min : seatMin;
            const rowMax = Number.isInteger(rowConfig.seat_max) ? rowConfig.seat_max : seatMax;
            if (start < rowMin || start + groupSize - 1 > rowMax) continue;

            blocks.push(Array.from({ length: groupSize }, (_, index) =>
                `${row}${String(start + index).padStart(padding, '0')}`
            ));
        }
    }

    return blocks;
}
