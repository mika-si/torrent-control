import {createLabelPicker} from './label_picker.js';
import {
    clientList,
    torrentFields,
    loadOptions,
} from '../util.js';

var options;
const labels = createLabelPicker(document.getElementById('labels'));

function restoreOptions() {
    const params = new URLSearchParams(window.location.search);
    document.querySelector('#url').value = params.get('url');

    document.querySelectorAll('[data-i18n]').forEach((element) => {
        element.textContent = chrome.i18n.getMessage(element.getAttribute('data-i18n'));
    });

    loadOptions().then((loadedOptions) => {
        options = loadedOptions;

        document.querySelector('#addpaused').checked = options.globals.addPaused;

        options.servers.forEach((server, i) => {
            let element = document.createElement('option');
            element.setAttribute('value', i.toString());
            element.textContent = server.name;
            document.querySelector('#server').appendChild(element);
        })

        for (const {list} of torrentFields) {
            const select = document.getElementById(list);
            for (const value of options.globals[list]) {
                select.add(new Option(value, value));
            }
        }

        selectServer(options.globals.currentServer);
    });
}

function selectServer(serverId) {
    document.querySelector('#server').value = serverId;

    const serverOptions = options.servers[serverId];
    const client = clientList.find((client) => client.id === serverOptions.application);

    const directorySelect = document.querySelector('#directories');
    const directoryInput = document.querySelector('#directory-input');

    for (let i = directorySelect.options.length - 1; i >= 1; i--) {
        directorySelect.remove(i);
    }

    if (client.clientCapabilities && client.clientCapabilities.includes('path')) {
        serverOptions.directories.forEach((directory) => {
            let element = document.createElement('option');
            element.setAttribute('value', directory);
            element.textContent = directory;
            directorySelect.appendChild(element);
        });

        directorySelect.disabled = false;

        if (serverOptions.defaultDirectory) {
            directorySelect.value = serverOptions.defaultDirectory;
        }

        directoryInput.value = serverOptions.defaultDirectory || '';
        directoryInput.disabled = false;
    } else {
        directorySelect.value = '';
        directorySelect.disabled = true;
        directoryInput.value = '';
        directoryInput.disabled = true;
    }

    for (const {key, list, defaultKey} of torrentFields) {
        const select = document.getElementById(list);
        select.disabled = !client.clientCapabilities?.includes(key);
        if (key === 'label') {
            labels.refresh(select.disabled ? [] : serverOptions.defaultLabels);
            labels.setMultiple(client.clientCapabilities?.includes('label_multiple') ?? false);
        } else {
            select.value = select.disabled ? '' : serverOptions[defaultKey] || '';
        }
    }

    if (!client.clientCapabilities || !client.clientCapabilities.includes('paused'))
        document.querySelector('#addpaused').disabled = true;
}

document.addEventListener('DOMContentLoaded', restoreOptions);
document.querySelector('#server').addEventListener('change', (e) => selectServer(~~e.currentTarget.value));
document.querySelector('#directories').addEventListener('change', (e) => {
    document.querySelector('#directory-input').value = e.currentTarget.value;
});
document.querySelector('#add-torrent').addEventListener('click', (e) => {
    e.preventDefault();

    const params = new URLSearchParams(window.location.search);
    const path = document.querySelector('#directory-input').value;
    const addPaused = document.querySelector('#addpaused').checked;
    const server = document.querySelector('#server').value;

    const options = {
        server: parseInt(server, 10),
        paused: addPaused,
        path: path !== '' ? path : null,
    };

    for (const {key, list} of torrentFields) {
        const select = document.getElementById(list);
        if (select.disabled) continue;
        if (key === 'label') options.labels = labels.values();
        else options[key] = select.value || null;
    }

    chrome.runtime.sendMessage({
        type: 'addTorrent',
        url: params.get('url'),
        tabId: params.has('tabId') ? parseInt(params.get('tabId'), 10) : null,
        options: options
    });

    window.close();
});
