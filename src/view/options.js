import {createListEditor} from './list_editor.js';
import {createLabelPicker} from './label_picker.js';
import {
    clientList,
    torrentFields,
    whitelist,
    loadOptions,
    saveOptions,
    regExpFromString,
} from '../util.js';

var options;

const serverSelect = document.querySelector('#server-list');
const labels = createLabelPicker(document.getElementById('defaultLabel'));
const saveButton = document.querySelector('#save-options');
const editors = {};

// Resolve saved defaults by their original names, even after several renames.
function defaultMapper(list) {
    const changes = new Map(options.globals[list].map(value => [value, null]));
    for (const {original, value} of editors[list].values()) {
        if (original !== undefined) changes.set(original, value);
    }
    return value => changes.has(value) ? changes.get(value) : value;
}

function setupEditor({key, list, defaultKey}) {
    const select = document.getElementById(defaultKey);
    const caption = chrome.i18n.getMessage(key === 'label' ? 'listNewLabel' : 'listNewCategory');
    const editor = createListEditor(document.getElementById(list), {
        fields: [{key: 'value', required: true, caption}],
        uniqueBy: 'value',
        onChange(before, after) {
            const selected = key === 'label' ? labels.values() : [select.value].filter(Boolean);
            const next = selected.map(value => value === before ? after : value).filter(Boolean);
            refreshSelect(defaultKey, editor.values().map(item => item.value));
            if (key === 'label') labels.refresh(next);
            else select.value = next[0] ?? '';
            saveButton.disabled = false;
        }
    });
    document.getElementById(list).addEventListener('input', () => saveButton.disabled = false);
    editors[list] = editor;
    resetEditor(list);
    refreshSelect(defaultKey, options.globals[list]);
}

function resetEditor(list) {
    editors[list].reset(options.globals[list].map(value => ({value, original: value})));
}

function cleanChoices(values) {
    return values.map(value => value.trim()).filter(Boolean);
}

function refreshSelect(id, values) {
    const select = document.getElementById(id);
    const previous = select.value;
    select.length = 1;
    for (const value of cleanChoices(values)) {
        select.add(new Option(value, value));
    }
    select.value = previous;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
    if (id === 'defaultLabel') labels.refresh();
}

function persistOptions() {
    options.globals.contextMenu = ~~document.querySelector('[name="contextmenu"]:checked').value;
    options.globals.catchUrls = document.querySelector('#catchurls').checked;
    options.globals.addPaused = document.querySelector('#addpaused').checked;
    options.globals.addAdvanced = document.querySelector('#addadvanced').checked;
    options.globals.enableNotifications = document.querySelector('#enablenotifications').checked;
    options.globals.enableRssFeeds = document.querySelector('#enablerssfeeds').checked;

    options.globals.matchRegExp = getRegExps().map((regExp) => regExp.toString());

    const directories = document.querySelector('#directories').value.split(/\n/g) || [];

    let clientOptions = {};
    Array.from(document.querySelectorAll('*[id^="clientOptions"]')).forEach((element) => {
        if (element.tagName.toLowerCase() === 'select') {
            clientOptions[element.id.match(/\[(.+?)]$/)[1]] = element.value;
        } else {
            clientOptions[element.id.match(/\[(.+?)]$/)[1]] = element.checked;
        }
    });

    const client = clientList.find((client) => client.id === document.querySelector('#application').value);

    let httpAuth = null;
    if (document.querySelector('#httpAuth').checked && client && client.clientCapabilities && !client.clientCapabilities.includes('httpAuth')) {
        httpAuth = {
            username: document.querySelector('#httpAuthUsername').value.trim(),
            password: document.querySelector('#httpAuthPassword').value.trim()
        };
    }

    const defaults = {};
    for (const {key, list, defaultKey} of torrentFields) {
        const server = options.servers[serverSelect.value];
        const mapDefault = defaultMapper(list);
        for (const profile of options.servers) {
            if (key === 'label') {
                profile.defaultLabels = profile.defaultLabels.map(mapDefault).filter(Boolean);
            } else {
                profile[defaultKey] = mapDefault(profile[defaultKey]);
            }
        }
        options.globals[list] = editors[list].values().map(item => item.value);
        resetEditor(list);
        const select = document.getElementById(defaultKey);
        const editable = client.clientCapabilities?.includes(key) && select.selectedIndex >= 0;
        if (key === 'label') {
            defaults.defaultLabels = editable ? labels.values() : server.defaultLabels;
        } else {
            defaults[defaultKey] = editable ? select.value || null : server[defaultKey];
        }
    }

    options.servers[~~serverSelect.value] = {
        name: document.querySelector('#name').value,
        application: document.querySelector('#application').value,
        hostname: document.querySelector('#hostname').value.replace(/\s+/, '').replace(/\/?$/, '/'),
        username: document.querySelector('#username').value,
        password: document.querySelector('#password').value,
        directories: directories.map((directory) => directory.trim()).filter((directory) => directory.length),
        clientOptions: clientOptions,
        httpAuth: httpAuth,
        ...defaults,
        defaultDirectory: document.querySelector('#defaultDirectory').value || null,
    };

    saveOptions(options);

    saveButton.setAttribute('disabled', 'true');
}

function restoreOptions() {
    document.querySelectorAll('textarea, input, select:not(#server-list)').forEach((element) => {
        element.addEventListener('input', () => {
            saveButton.removeAttribute('disabled');
        }, { passive: true });
    });

    document.querySelector('#matchregexp').placeholder = '/^https:\\/\\/example\\.com\\/torrent\\/\\d+\\/download\\/$/'.replace(/\\n/g, '\n');
    document.querySelector('#directories').placeholder = '/home/user/downloads\n/data/incomplete'.replace(/\\n/g, '\n');

    document.querySelectorAll('[data-i18n]').forEach((element) => {
        element.textContent = chrome.i18n.getMessage(element.getAttribute('data-i18n'));
    });

    clientList.forEach((client) => {
        let element = document.createElement('option');
        element.setAttribute('value', client.id);
        element.textContent = client.name;
        document.querySelector('#application').appendChild(element);
    });

    loadOptions().then((newOptions) => {
        options = newOptions;

        document.querySelector('[name="contextmenu"][value="' + options.globals.contextMenu + '"]').checked = true;
        document.querySelector('#catchurls').checked = options.globals.catchUrls;
        document.querySelector('#addpaused').checked = options.globals.addPaused;
        document.querySelector('#addadvanced').checked = options.globals.addAdvanced;
        document.querySelector('#enablenotifications').checked = options.globals.enableNotifications;
        document.querySelector('#enablerssfeeds').checked = options.globals.enableRssFeeds;

        document.querySelector('#matchregexp').value = options.globals.matchRegExp.join('\n');
        document.querySelector('#matchregexp').disabled = options.globals.catchUrls === false;
        torrentFields.forEach(setupEditor);

        restoreServerList();
        restoreServer(serverSelect.value);
    });

    saveButton.setAttribute('disabled', 'true');
}

function restoreServerList() {
    const selectedServer = serverSelect.value || options.globals.currentServer;
    serverSelect.innerHTML = '';

    options.servers.forEach((server, id) => {
        let element = document.createElement('option');
        element.setAttribute('value', id.toString());
        element.textContent = server.name;
        serverSelect.appendChild(element);
    });

    let element = document.createElement('option');
    element.setAttribute('value', 'add');
    element.textContent = chrome.i18n.getMessage('addServerAction');
    serverSelect.appendChild(element);

    serverSelect.value = selectedServer;
}

function restoreServer(id) {
    const server = options.servers[~~id];
    serverSelect.value = id;
    if (options.globals.currentServer !== Number(id)) {
        options.globals.currentServer = Number(id);
        saveOptions(options);
    }

    refreshSelect('defaultDirectory', server.directories);

    document.querySelector('#name').value = server.name;
    document.querySelector('#application').value = server.application;
    document.querySelector('#hostname').value = server.hostname;
    document.querySelector('#username').value = server.username;
    document.querySelector('#password').value = server.password;
    document.querySelector('#directories').value = server.directories.join('\n');
    labels.refresh(server.defaultLabels.map(defaultMapper('labels')));
    document.getElementById('defaultCategory').value = defaultMapper('categories')(server.defaultCategory) || '';
    document.querySelector('#defaultDirectory').value = server.defaultDirectory || '';

    if (server.httpAuth) {
        document.querySelector('#httpAuth').checked = true;
        document.querySelector('#httpAuthUsername').disabled = false;
        document.querySelector('#httpAuthUsername').value = server.httpAuth.username;
        document.querySelector('#httpAuthPassword').disabled = false;
        document.querySelector('#httpAuthPassword').value = server.httpAuth.password;
    } else {
        document.querySelector('#httpAuth').checked = false;
        document.querySelector('#httpAuthUsername').disabled = true;
        document.querySelector('#httpAuthUsername').value = '';
        document.querySelector('#httpAuthPassword').disabled = true;
        document.querySelector('#httpAuthPassword').value = '';
    }

    document.querySelector('#application').dispatchEvent(new Event('change'));

    if (options.servers.length > 1)
        document.querySelector('#remove-server').removeAttribute('disabled');
    else
        document.querySelector('#remove-server').setAttribute('disabled', 'true');
}

function addServer() {
    if (!Object.values(editors).every(editor => editor.commit())) {
        serverSelect.value = options.globals.currentServer;
        return;
    }
    options.servers.push({
        name: 'New server',
        application: clientList[0].id,
        hostname: '',
        username: '',
        password: '',
        defaultLabels: [],
        defaultCategory: null,
        directories: []
    });

    restoreServerList();
    restoreServer(options.servers.length - 1);
    persistOptions();
}

function removeServer(id) {
    if (!Object.values(editors).every(editor => editor.commit())) return;
    if (options.servers.length > 1)
        options.servers.splice(~~id, 1);

    if (options.globals.currentServer === ~~id)
        options.globals.currentServer = 0;

    restoreServerList();
    restoreServer(0);
    persistOptions();
}

const getRegExps = () => {
    const matchRegExp = document.querySelector('#matchregexp').value.split(/\n/g) || [];
    return matchRegExp
        .map((regExpStr) => regExpStr.trim())
        .filter((regExpStr) => regExpStr.length)
        .map((regExpStr) => regExpFromString(regExpStr));
}

function validateUrl(str) {
    try {
        const url = new URL(str);
    } catch (e) {
        return false;
    }
    return true;
}

serverSelect.addEventListener('change', (e) => e.target.value === 'add' ? addServer() : restoreServer(e.target.value));
document.querySelector('#catchurls').addEventListener('change', (e) => {
    document.querySelector('#matchregexp').disabled = e.target.checked === false;
});
document.querySelector('#httpAuth').addEventListener('change', (e) => {
    document.querySelector('#httpAuthUsername').disabled = !e.currentTarget.checked;
    document.querySelector('#httpAuthPassword').disabled = !e.currentTarget.checked;
});

document.querySelector('#directories').addEventListener('change', (e) => {
    refreshSelect('defaultDirectory', e.currentTarget.value.split('\n'));
});
document.querySelector('#test-regexp').addEventListener('click', (e) => {
    const testUrl = document.querySelector('#test-regexp-url').value.trim();

    if (testUrl.length === 0) {
        return;
    }

    const regExps = getRegExps().concat(whitelist);
    const matchingRegExp = regExps.find((regExp) => regExp.exec(testUrl) !== null) || null;

    document.querySelector('#test-regexp-result').textContent = matchingRegExp ?
        chrome.i18n.getMessage('testSuccessText', matchingRegExp.toString()) : chrome.i18n.getMessage('testFailText');
});
document.addEventListener('DOMContentLoaded', restoreOptions);
document.querySelector('#remove-server').addEventListener('click', (e) => {
    e.preventDefault();
    removeServer(serverSelect.value);
    restoreServerList();
});
document.querySelector('#save-options').addEventListener('click', (e) => {
    e.preventDefault();

    const hostname = document.querySelector('#hostname').value.replace(/\s+/, '').replace(/\/?$/, '/');

    if (!Object.values(editors).every(editor => editor.commit())) return;
    if (validateUrl(hostname)) {
        persistOptions();
        restoreServerList();
    } else {
        alert('Server address is invalid');
    }
});
document.querySelector('#application').addEventListener('change', (e) => {
    const client = clientList.find((client) => client.id === e.target.value);

    if (client) {
        document.querySelector('#hostname').setAttribute('placeholder', client.addressPlaceholder);

        const currentAddress = document.querySelector('#hostname').value;

        if (currentAddress === '' || clientList.find((client) => client.addressPlaceholder === currentAddress))
            document.querySelector('#hostname').value = client.addressPlaceholder;

        labels.setMultiple(client.clientCapabilities?.includes('label_multiple') ?? false);
        const hasPathSupport = client.clientCapabilities && client.clientCapabilities.includes('path');
        document.querySelector('[data-panel="directories"]').style.display = hasPathSupport ? 'flex' : 'none';
        document.querySelector('[data-panel="defaultDirectory"]').style.display = hasPathSupport ? 'flex' : 'none';

        for (const {key, list, defaultKey} of torrentFields) {
            const supported = client.clientCapabilities?.includes(key);
            const otherSupported = options.servers.some((server, i) =>
                i !== Number(serverSelect.value) &&
                clientList.find(item => item.id === server.application)?.clientCapabilities?.includes(key)
            );
            document.querySelector('[data-panel="' + list + '"]').style.display = supported || otherSupported ? 'flex' : 'none';
            document.querySelector('[data-panel="' + defaultKey + '"]').style.display = supported ? 'flex' : 'none';
        }

        if (client.clientCapabilities && !client.clientCapabilities.includes('httpAuth')) {
            document.querySelector('[data-panel="httpAuth"]').style.display = 'flex';
        } else {
            document.querySelector('[data-panel="httpAuth"]').style.display = 'none';
        }

        if (client.id === 'deluge')
            document.querySelector('#username').setAttribute('disabled', 'true');
        else
            document.querySelector('#username').removeAttribute('disabled');

        let clientOptionsPanel = document.querySelector('[data-panel="clientOptions"]');
        Array.from(clientOptionsPanel.childNodes).forEach((element) =>
            element.parentNode.removeChild(element));

        if (client.clientOptions) {
            const server = options.servers[options.globals.currentServer];

            client.clientOptions.forEach((option) => {
                let container = document.createElement('div');
                container.className = 'panel-formElements-item browser-style';

                let input;
                if (option.values) {
                    input = document.createElement('select');
                    input.className = 'browser-style';
                    input.id = 'clientOptions[' + option.name + ']';

                    for (const [value, description] of Object.entries(option.values)) {
                        let optionEl = document.createElement('option');
                        optionEl.value = value;
                        optionEl.textContent = description;
                        optionEl.selected = server.clientOptions[option.name] === value;
                        input.appendChild(optionEl);
                    }
                } else {
                    input = document.createElement('input');
                    input.type = 'checkbox';
                    input.id = 'clientOptions[' + option.name + ']';
                    input.checked = server.application === client.id ? !!server.clientOptions[option.name] : false;
                }

                input.addEventListener('input', () => {
                    saveButton.removeAttribute('disabled');
                }, { passive: true });

                if (!option.values) {
                    container.appendChild(input);
                }

                let label = document.createElement('label');
                label.htmlFor = 'clientOptions[' + option.name + ']';
                label.textContent = option.description;
                container.appendChild(label);

                if (option.values) {
                    container.appendChild(input);
                }

                clientOptionsPanel.appendChild(container);
            });
        }
    }
});
document.querySelector('#hostname').addEventListener('input', (e) => {
    const hostname = e.target.value.replace(/\s+/, '').replace(/\/?$/, '/');

    if (validateUrl(hostname))
        document.querySelector('#hostname').setAttribute('style', '');
    else
        document.querySelector('#hostname').setAttribute('style', 'border-color:red;');
});
