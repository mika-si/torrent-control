import BaseClient from './baseclient.js';

export default class SynologyApi extends BaseClient {
    constructor(serverSettings) {
        super();

        this.settings = serverSettings;
    }

    addTorrent(torrent, options = {}) {
        const {username, password} = this.settings;

        const form = new FormData();
        form.append('api', 'SYNO.DownloadStation.Task');
        form.append('version', '1');
        form.append('method', 'create');
        form.append('file', torrent);
        form.append('username', username);
        form.append('password', password);

        if (options.path) {
            form.append('destination', options.path);
        }

        return this.createTask(form);
    }

    addTorrentUrl(url, options = {}) {
        const {username, password} = this.settings;

        const form = new FormData();
        form.append('api', 'SYNO.DownloadStation.Task');
        form.append('version', '1');
        form.append('method', 'create');
        form.append('uri', url);
        form.append('username', username);
        form.append('password', password);

        if (options.path) {
            form.append('destination', options.path);
        }

        return this.createTask(form);
    }

    createTask(form) {
        const {hostname} = this.settings;

        return fetch(`${hostname}webapi/DownloadStation/task.cgi`, {
            method: 'POST',
            body: form,
        })
        .then(async (response) => {
            let result;

            try {
                result = await response.json();
            } catch (error) {
                if (!response.ok) {
                    throw new Error(chrome.i18n.getMessage('apiError', response.status.toString() + ': ' + response.statusText));
                }

                throw error;
            }

            if (result?.success !== true) {
                const errorCode = result?.error?.code;
                const details = errorCode === undefined
                    ? 'Synology rejected the request'
                    : `Synology error code ${errorCode}`;

                throw new Error(chrome.i18n.getMessage('apiError', details) || details);
            }

            if (!response.ok) {
                throw new Error(chrome.i18n.getMessage('apiError', response.status.toString() + ': ' + response.statusText));
            }
        });
    }
}
