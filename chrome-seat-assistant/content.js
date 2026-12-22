(() => {
    if (window.__starCineplexSeatAssistantStarted) return;
    window.__starCineplexSeatAssistantStarted = true;

    const seatSelector = '[data-seat], [data-seat-id]';
    const challengeSelectors = [
        '#challenge-form',
        '#cf-challenge-running',
        '#cf-please-wait',
        '.cf-turnstile',
        '[data-testid="cf-turnstile"]',
        'iframe[src*="challenges.cloudflare.com"]',
        'iframe[src*="challenge-platform"]'
    ];
    const challengeTitle = /just a moment|checking your browser|verify you are human|attention required|ddos protection/i;
    const challengeText = /checking your browser|verify you are human|just a moment|complete the security check/i;
    const seatMapTimeoutMs = 5 * 60_000;
    const challengeTimeoutMs = 2000;
    const stableSeatMapMs = 1500;
    const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

    function report(result) {
        chrome.runtime.sendMessage({ type: 'seat-selection-result', result }, (response) => {
            if (chrome.runtime.lastError) {
                console.error('Star Cineplex seat assistant:', chrome.runtime.lastError.message);
            } else if (response && response.error) {
                console.error('Star Cineplex seat assistant:', response.error);
            }
        });
    }

    function isRendered(element) {
        if (!element || !element.isConnected || element.hidden) return false;
        const style = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(element) : null;
        if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) return false;
        if (typeof element.getClientRects === 'function' && element.getClientRects().length === 0) return false;
        return true;
    }

    function isCloudflareChallenge() {
        if (challengeTitle.test(document.title || '')) return true;
        for (const selector of challengeSelectors) {
            if (isRendered(document.querySelector(selector))) return true;
        }

        const bodyText = document.body && typeof document.body.innerText === 'string'
            ? document.body.innerText.slice(0, 4000)
            : '';
        return challengeText.test(bodyText);
    }

    async function waitForChallengeClear(timeoutMs = challengeTimeoutMs) {
        if (!isCloudflareChallenge()) return;

        console.info('Star Cineplex seat assistant: waiting for Cloudflare verification to finish (2s max)...');
        const startedAt = Date.now();
        while (isCloudflareChallenge()) {
            if (Date.now() - startedAt >= timeoutMs) {
                throw new Error('Cloudflare verification is still active after 2 seconds; complete it in Chrome and retry');
            }
            await delay(250);
        }
        console.info('Star Cineplex seat assistant: Cloudflare verification cleared.');
    }

    function getSeatElements() {
        return Array.from(document.querySelectorAll(seatSelector));
    }

    async function waitForBookingReady(timeoutMs) {
        const startedAt = Date.now();
        let lastSignature = '';
        let stableSince = 0;

        while (Date.now() - startedAt < timeoutMs) {
            if (isCloudflareChallenge()) {
                console.info('Star Cineplex seat assistant: page is behind Cloudflare verification; waiting before touching seats.');
                lastSignature = '';
                stableSince = 0;
                await waitForChallengeClear();
                continue;
            }

            if (document.readyState !== 'complete') {
                await delay(500);
                continue;
            }

            const seats = getSeatElements().filter(isRendered);
            if (seats.length === 0) {
                lastSignature = '';
                stableSince = 0;
                await delay(500);
                continue;
            }

            const firstSeat = seats[0].getAttribute('data-seat') || seats[0].getAttribute('data-seat-id') || '';
            const lastSeat = seats[seats.length - 1].getAttribute('data-seat') ||
                seats[seats.length - 1].getAttribute('data-seat-id') || '';
            const signature = `${seats.length}:${firstSeat}:${lastSeat}`;
            const now = Date.now();
            if (signature !== lastSignature) {
                lastSignature = signature;
                stableSince = now;
            } else if (now - stableSince >= stableSeatMapMs) {
                return;
            }

            await delay(500);
        }

        throw new Error('Seat map did not finish loading after Cloudflare verification');
    }

    function getSeatElement(seatId) {
        return getSeatElements().find((element) =>
            element.getAttribute('data-seat') === seatId ||
            element.getAttribute('data-seat-id') === seatId
        );
    }

    function isSeatAvailable(element) {
        if (!isRendered(element) || element.disabled) return false;
        const classes = typeof element.className === 'string' ? element.className.toLowerCase() : '';
        const state = `${element.getAttribute('data-status') || ''} ${element.getAttribute('data-state') || ''}`.toLowerCase();
        return element.getAttribute('aria-disabled') !== 'true' &&
            !/\b(booked|occupied|unavailable|sold|disabled|selected)\b/.test(`${classes} ${state}`);
    }

    function isSeatSelected(element) {
        if (!element) return false;
        const classes = typeof element.className === 'string' ? element.className.toLowerCase() : '';
        const state = `${element.getAttribute('data-status') || ''} ${element.getAttribute('data-state') || ''}`.toLowerCase();
        return element.getAttribute('aria-selected') === 'true' ||
            element.getAttribute('aria-checked') === 'true' ||
            element.getAttribute('aria-pressed') === 'true' ||
            element.getAttribute('data-selected') === 'true' ||
            /\b(selected|active)\b/.test(`${classes} ${state}`);
    }

    async function releaseSeats(seats) {
        for (const seat of [...seats].reverse()) {
            const element = getSeatElement(seat);
            if (!isSeatSelected(element)) continue;
            element.click();
            await delay(150);
        }
    }

    function* getConfiguredBlocks(config) {
        const groupSize = config.group_size || 3;

        if (Array.isArray(config.block_priority) && config.block_priority.length > 0) {
            for (const block of config.block_priority) {
                if (!Array.isArray(block) ||
                    block.length !== groupSize ||
                    new Set(block).size !== groupSize ||
                    block.some((seat) => typeof seat !== 'string')) {
                    continue;
                }
                yield block;
            }
            return;
        }

        const rowPriority = config.row_priority || ['J', 'H', 'K', 'G'];
        const rows = config.rows || {};

        for (const row of rowPriority) {
            const rowConfig = rows[row];
            if (!rowConfig) continue;

            const blocks = rowConfig.contiguous_blocks || rowConfig.contiguous_blocks_4 || [];
            for (const block of blocks) {
                if (!Array.isArray(block) ||
                    block.length !== groupSize ||
                    new Set(block).size !== groupSize ||
                    block.some((seat) => typeof seat !== 'string' || !seat.startsWith(row))) {
                    continue;
                }
                yield block;
            }
        }
    }

    async function waitForSeatSelected(seatId, timeoutMs) {
        const startedAt = Date.now();
        while (Date.now() - startedAt < timeoutMs) {
            if (isSeatSelected(getSeatElement(seatId))) return true;
            await delay(100);
        }
        return false;
    }

    async function selectSeat(seatId) {
        let element = getSeatElement(seatId);
        if (isSeatSelected(element)) return;
        if (!isSeatAvailable(element)) {
            throw new Error(`Seat ${seatId} is not available`);
        }

        for (let attempt = 0; attempt < 3; attempt += 1) {
            await waitForChallengeClear();
            element = getSeatElement(seatId);
            if (isSeatSelected(element)) return;
            if (!isSeatAvailable(element)) {
                throw new Error(`Seat ${seatId} became unavailable during selection`);
            }

            element.click();
            if (await waitForSeatSelected(seatId, 1500)) return;
            await delay(300);
        }

        throw new Error(`Seat ${seatId} did not register as selected`);
    }

    async function confirmSelectionStable(seats, durationMs) {
        const startedAt = Date.now();
        while (Date.now() - startedAt < durationMs) {
            await waitForChallengeClear();
            if (!seats.every((seat) => isSeatSelected(getSeatElement(seat)))) {
                throw new Error('The page did not keep all selected seats');
            }
            await delay(250);
        }
    }

    async function selectConfiguredSeats(config) {
        await delay(300);
        let lastError = null;

        for (const block of getConfiguredBlocks(config)) {
            await waitForChallengeClear();

            const elements = block.map(getSeatElement);
            if (!elements.every((element) => isSeatSelected(element) || isSeatAvailable(element))) continue;

            const selectedSeats = [];
            try {
                for (const seat of block) {
                    await selectSeat(seat);
                    selectedSeats.push(seat);
                }

                await confirmSelectionStable(block, 2000);
                return block;
            } catch (error) {
                lastError = error;
                console.warn(`Seat block failed (${error.message}); releasing partial selection and trying the next block.`);
                await releaseSeats(selectedSeats);
            }
        }

        throw new Error(lastError
            ? `No available configured contiguous seat block was found (last error: ${lastError.message})`
            : 'No available configured contiguous seat block was found');
    }

    async function run() {
        try {
            await waitForBookingReady(seatMapTimeoutMs);

            const response = await chrome.runtime.sendMessage({ type: 'get-booking-config' });
            if (!response || response.error || !response.config) {
                throw new Error(response && response.error ? response.error : 'Could not load booking.config.json');
            }

            const seats = await selectConfiguredSeats(response.config);
            await waitForChallengeClear();
            if (!seats.every((seat) => isSeatSelected(getSeatElement(seat)))) {
                throw new Error('Seat selections were lost after the page finished loading');
            }

            console.info('Star Cineplex seat assistant selected:', seats.join(', '));
            report({ success: true, seats });
        } catch (error) {
            console.error('Star Cineplex seat assistant:', error.message);
            report({ success: false, error: error.message });
        }
    }

    run();
})();
