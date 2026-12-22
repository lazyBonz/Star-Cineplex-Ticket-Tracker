import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeatBlockPriority, getCenteredBlockStarts } from '../seat-priority.mjs';

test('getCenteredBlockStarts returns middle-out 3-seat blocks within seats 3-16', () => {
    assert.deepEqual(
        getCenteredBlockStarts(3, 16, 3),
        [9, 8, 10, 7, 11, 6, 12, 5, 13, 4, 14, 3]
    );
});

test('buildSeatBlockPriority checks the central block in every row before shifting outward', () => {
    const blocks = buildSeatBlockPriority({
        group_size: 3,
        seat_min: 3,
        seat_max: 16,
        row_priority: ['J', 'H', 'G', 'K', 'L', 'M', 'N']
    });

    assert.deepEqual(blocks[0], ['J09', 'J10', 'J11']);
    assert.deepEqual(blocks[1], ['H09', 'H10', 'H11']);
    assert.deepEqual(blocks[6], ['N09', 'N10', 'N11']);
    assert.deepEqual(blocks[7], ['J08', 'J09', 'J10']);
    assert.deepEqual(blocks.at(-1), ['N03', 'N04', 'N05']);
    assert.equal(blocks.length, 7 * 12);
});

test('buildSeatBlockPriority honors per-row seat bounds', () => {
    const blocks = buildSeatBlockPriority({
        group_size: 3,
        seat_min: 3,
        seat_max: 16,
        row_priority: ['J', 'H'],
        rows: {
            J: {},
            H: { seat_min: 10, seat_max: 16 }
        }
    });

    const hBlocks = blocks.filter((block) => block[0].startsWith('H'));
    assert.deepEqual(hBlocks[0], ['H10', 'H11', 'H12']);
    assert.ok(hBlocks.every((block) =>
        block.every((seat) => Number(seat.slice(1)) >= 10 && Number(seat.slice(1)) <= 16)
    ));
});

test('buildSeatBlockPriority returns null for legacy block configs', () => {
    assert.equal(buildSeatBlockPriority({
        group_size: 4,
        rows: {
            J: {
                contiguous_blocks_4: [['J09', 'J10', 'J11', 'J12']]
            }
        }
    }), null);
});
