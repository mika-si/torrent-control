import {getClient, getHostFilter} from './util.js';

const idleTimeout = 10000;
const sessions = new Map();

async function close(session) {
    const client = session.client;
    session.client = null;
    try {
        await client.logOut();
    } catch (error) {
        client.removeEventListeners();
        console.error('Logout failed', error);
    }
}

// Request listeners cover the whole host, even across ports and profiles.
export function withSession(settings, operation) {
    const key = getHostFilter(settings.hostname);
    let session = sessions.get(key);
    if (!session) {
        session = {tail: Promise.resolve()};
        sessions.set(key, session);
    }
    clearTimeout(session.timer);

    const result = session.tail.then(async () => {
        if (session.client && session.settings !== settings) await close(session);
        if (!session.client) {
            const client = getClient(settings);
            try {
                await client.logIn();
            } catch (error) {
                client.removeEventListeners();
                throw error;
            }
            session.client = client;
            session.settings = settings;
        }

        try {
            return await operation(session.client);
        } catch (error) {
            await close(session);
            throw error;
        }
    });

    // A failed operation must not prevent the next submission from running.
    const tail = result.catch(() => {}).then(() => {
        if (session.tail !== tail) return;
        if (!session.client) {
            sessions.delete(key);
            return;
        }
        session.timer = setTimeout(() => {
            // New submissions must also wait for an in-progress logout.
            const logout = close(session).finally(() => {
                if (session.tail === logout) sessions.delete(key);
            });
            session.tail = logout;
        }, idleTimeout);
    });
    session.tail = tail;
    return result;
}
