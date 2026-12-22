const BRIDGE_URL = 'http://127.0.0.1:43127';

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'get-booking-config') {
        fetch(`${BRIDGE_URL}/booking-config`, { cache: 'no-store' })
            .then((response) => {
                if (!response.ok) throw new Error(`Local tracker returned HTTP ${response.status}`);
                return response.json();
            })
            .then((config) => sendResponse({ config }))
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }

    if (message.type === 'seat-selection-result') {
        fetch(`${BRIDGE_URL}/booking-result`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(message.result)
        })
            .then((response) => {
                if (!response.ok) throw new Error(`Local tracker returned HTTP ${response.status}`);
                sendResponse({ received: true });
            })
            .catch((error) => sendResponse({ error: error.message }));
        return true;
    }
});
