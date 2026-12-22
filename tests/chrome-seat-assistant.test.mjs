import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const projectDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const contentScript = fs.readFileSync(
    path.join(projectDir, 'chrome-seat-assistant', 'content.js'),
    'utf8'
);

function runSeatAssistant({ seatIds, config, prepareElements, onClick, challenge }) {
    return new Promise((resolve) => {
        const clickedSeats = [];
        const clickedAt = [];
        const challengeState = { active: Boolean(challenge?.active) };
        const challengeSelectors = new Set([
            '#challenge-form',
            '#cf-challenge-running',
            '#cf-please-wait',
            '.cf-turnstile',
            '[data-testid="cf-turnstile"]',
            'iframe[src*="challenges.cloudflare.com"]',
            'iframe[src*="challenge-platform"]'
        ]);
        let challengeTimer;

        const elements = seatIds.map((seatId) => ({
            seatId,
            className: '',
            disabled: false,
            isConnected: true,
            getClientRects: () => [{}],
            getAttribute(name) {
                if (name === 'data-seat') return this.seatId;
                if (name === 'class') return this.className;
                return null;
            },
            click() {
                clickedSeats.push(this.seatId);
                clickedAt.push(Date.now());
                if (this.className.includes('occupied') || this.ignoreClick) return;
                this.className = this.className === 'selected' ? '' : 'selected';
                onClick?.(this, elements);
            }
        }));

        prepareElements?.(elements);

        const challengeElement = {
            isConnected: true,
            hidden: false,
            className: '',
            disabled: false,
            getClientRects: () => [{}],
            getAttribute: () => null
        };

        const context = {
            window: {},
            document: {
                title: challenge?.title || 'Seat selection',
                readyState: 'complete',
                body: { innerText: '' },
                querySelector(selector) {
                    if (selector === '[data-seat], [data-seat-id]') return elements[0] || null;
                    if (challengeSelectors.has(selector)) return challengeState.active ? challengeElement : null;
                    return null;
                },
                querySelectorAll(selector) {
                    if (selector === '[data-seat], [data-seat-id]') return elements;
                    return [];
                }
            },
            chrome: {
                runtime: {
                    lastError: null,
                    sendMessage(message, callback) {
                        if (message.type === 'get-booking-config') return Promise.resolve({ config });
                        callback?.({ received: true });
                        if (challengeTimer) clearTimeout(challengeTimer);
                        resolve({ result: message.result, clickedSeats, clickedAt });
                    }
                }
            },
            console: { info() {}, warn() {}, error() {} },
            setTimeout,
            clearTimeout
        };

        vm.runInNewContext(contentScript, context);
        if (challenge?.clearAfterMs != null) {
            challengeTimer = setTimeout(() => {
                challengeState.active = false;
            }, challenge.clearAfterMs);
        }
    });
}

test('Chrome seat assistant skips unavailable blocks and selects configured seats in priority order', async () => {
    const config = {
        group_size: 4,
        row_priority: ['J'],
        rows: {
            J: {
                contiguous_blocks_4: [
                    ['J09', 'J10', 'J11', 'J12'],
                    ['J10', 'J11', 'J12', 'J13']
                ]
            }
        }
    };

    const { result, clickedSeats } = await runSeatAssistant({
        seatIds: ['J09', 'J10', 'J11', 'J12', 'J13'],
        config,
        prepareElements(elements) {
            elements[0].className = 'occupied';
        }
    });

    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.seats), ['J10', 'J11', 'J12', 'J13']);
    assert.deepEqual(clickedSeats, ['J10', 'J11', 'J12', 'J13']);
});

test('Chrome seat assistant uses block_priority across rows before shifting seats', async () => {
    const config = {
        group_size: 3,
        block_priority: [
            ['J09', 'J10', 'J11'],
            ['H09', 'H10', 'H11'],
            ['J08', 'J09', 'J10']
        ]
    };

    const { result, clickedSeats } = await runSeatAssistant({
        seatIds: ['J08', 'J09', 'J10', 'J11', 'H09', 'H10', 'H11'],
        config,
        prepareElements(elements) {
            const j09 = elements.find((element) => element.seatId === 'J09');
            j09.className = 'occupied';
        }
    });

    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.seats), ['H09', 'H10', 'H11']);
    assert.deepEqual(clickedSeats, ['H09', 'H10', 'H11']);
});

test('Chrome seat assistant releases partial selections and falls back when a seat is taken mid-block', async () => {
    const config = {
        group_size: 4,
        row_priority: ['J'],
        rows: {
            J: {
                contiguous_blocks_4: [
                    ['J09', 'J10', 'J11', 'J12'],
                    ['J13', 'J14', 'J15', 'J16']
                ]
            }
        }
    };

    const { result, clickedSeats } = await runSeatAssistant({
        seatIds: ['J09', 'J10', 'J11', 'J12', 'J13', 'J14', 'J15', 'J16'],
        config,
        onClick(element, elements) {
            if (element.seatId !== 'J10') return;
            const j11 = elements.find((candidate) => candidate.seatId === 'J11');
            if (j11 && !j11.contended) {
                j11.contended = true;
                j11.className = 'occupied';
            }
        }
    });

    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.seats), ['J13', 'J14', 'J15', 'J16']);
    assert.deepEqual(clickedSeats, ['J09', 'J10', 'J10', 'J09', 'J13', 'J14', 'J15', 'J16']);
});

test('Chrome seat assistant waits for Cloudflare verification before selecting seats', async () => {
    const startedAt = Date.now();
    const config = {
        group_size: 3,
        block_priority: [['J09', 'J10', 'J11']]
    };

    const { result, clickedSeats, clickedAt } = await runSeatAssistant({
        seatIds: ['J09', 'J10', 'J11'],
        config,
        challenge: { active: true, clearAfterMs: 1200 }
    });

    assert.equal(result.success, true);
    assert.deepEqual(Array.from(result.seats), ['J09', 'J10', 'J11']);
    assert.deepEqual(clickedSeats, ['J09', 'J10', 'J11']);
    assert.ok(clickedAt[0] - startedAt >= 1200, 'seats must not be clicked while verification is active');
});

test('Chrome seat assistant reports failure quickly if Cloudflare verification does not clear', async () => {
    const startedAt = Date.now();
    const config = {
        group_size: 3,
        block_priority: [['J09', 'J10', 'J11']]
    };

    const { result, clickedSeats } = await runSeatAssistant({
        seatIds: ['J09', 'J10', 'J11'],
        config,
        challenge: { active: true }
    });

    assert.equal(result.success, false);
    assert.match(result.error, /still active after 2 seconds/);
    assert.deepEqual(clickedSeats, []);
    assert.ok(Date.now() - startedAt < 3500, 'must give up within about 2 seconds');
});

test('Chrome seat assistant reports failure when seat clicks do not register', async () => {
    const config = {
        group_size: 3,
        block_priority: [['J09', 'J10', 'J11']]
    };

    const { result, clickedSeats } = await runSeatAssistant({
        seatIds: ['J09', 'J10', 'J11'],
        config,
        prepareElements(elements) {
            for (const element of elements) element.ignoreClick = true;
        }
    });

    assert.equal(result.success, false);
    assert.match(result.error, /did not register as selected/);
    assert.deepEqual(clickedSeats, ['J09', 'J09', 'J09']);
});
