function parseFilenameFromContentDisposition(header) {
    if (!header) {
        return null;
    }

    // Try filename*= (RFC 5987) first
    const filenameStarMatch = header.match(/filename\*\s*=\s*(?:UTF-8|utf-8)'[^']*'([^;]+)/i);
    if (filenameStarMatch) {
        try {
            return decodeURIComponent(filenameStarMatch[1].trim());
        } catch (e) {}
    }

    // Try filename= (quoted)
    const filenameQuotedMatch = header.match(/filename\s*=\s*"([^"]+)"/i);
    if (filenameQuotedMatch) {
        return decodeFilename(filenameQuotedMatch[1]);
    }

    // Try filename= (unquoted)
    const filenameUnquotedMatch = header.match(/filename\s*=\s*([^;]+)/i);
    if (filenameUnquotedMatch) {
        return decodeFilename(filenameUnquotedMatch[1].trim());
    }

    return null;
}

function decodeFilename(filename) {
    // Fetch exposes raw UTF-8 header bytes as one character per byte.
    if (!/[\x80-\xff]/.test(filename) || /[^\x00-\xff]/.test(filename)) {
        return filename;
    }

    try {
        const bytes = Uint8Array.from(filename, char => char.charCodeAt(0));
        return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    } catch (e) {
        return filename;
    }
}

function parseFilenameFromUrl(url) {
    try {
        const pathname = new URL(url).pathname;
        const segment = decodeURIComponent(pathname.split('/').pop());
        return segment.endsWith('.torrent') ? segment : null;
    } catch (e) {
        return null;
    }
}

async function fetchTorrentResponse(url) {
    const options = {
        headers: {
            'accept': 'application/x-bittorrent,application/octet-stream,*/*',
        },
    };
    const sameOrigin = location.origin !== 'null' && new URL(url).origin === location.origin;
    if (sameOrigin && typeof content !== 'undefined' && typeof content.fetch === 'function') {
        try {
            return await content.fetch(url, options);
        } catch (e) {
            // A same-origin URL can redirect across origins. CORS failures surface as TypeError.
            if (e?.name !== 'TypeError') {
                throw e;
            }
        }
    }

    return globalThis.fetch(url, options);
}

async function listener(request) {
    if (request.type !== 'fetchTorrent') {
        return;
    }

    try {
        const response = await fetchTorrentResponse(request.url);

        const contentDisposition = response.headers.get('content-disposition');
        const filename = parseFilenameFromContentDisposition(contentDisposition)
            || parseFilenameFromUrl(request.url);

        return {
            ok: response.ok,
            status: response.status,
            statusText: response.statusText,
            filename: filename,
            content: await response.blob(),
        };
    } catch (e) {
        return e;
    }
}

chrome.runtime.onMessage.addListener(listener);

document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
        return;
    }

    const link = event.target.closest?.('a[target="_blank" i]');
    if (link?.protocol !== 'magnet:') {
        return;
    }

    // Firefox creates the target tab before the protocol handler request can be cancelled.
    const target = link.target;
    link.target = '_self';
    setTimeout(() => {
        if (link.target === '_self') {
            link.target = target;
        }
    }, 0);
});
