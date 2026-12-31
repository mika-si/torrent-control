import {JSDOM} from 'jsdom';
import {readFile} from 'node:fs/promises';
import sinon from 'sinon';
import {clientList, loadOptions, migrateOptions, saveOptions} from '../src/util.js';
import TransmissionApi from '../src/lib/transmission.js';
import {getTestTorrent} from './helpers.js';

describe('Labels, categories and directories', () => {
    let profile;
    const client = clientList.find(item => item.id === 'transmission');
    const capabilities = client.clientCapabilities;

    beforeEach(() => {
        client.clientCapabilities = [...capabilities, 'category'];
        profile = {
            globals: {labels: ['TV', 'Movies'], categories: ['TV', 'Books'], currentServer: 1},
            servers: ['qbittorrent', 'transmission'].map(application => ({
                application, hostname: 'https://example.com/', directories: [],
                defaultLabel: 'TV', defaultCategory: 'TV'
            }))
        };
        chrome.storage.local.get.yields(profile);
        chrome.i18n.getMessage.callsFake(key => key);
    });

    afterEach(() => {
        client.clientCapabilities = capabilities;
    });

    it('advertises multiple labels for the supported profiles', () => {
        for (const id of ['qbittorrent', 'qbittorrent_467', 'transmission', 'flood']) {
            const profile = clientList.find(item => item.id === id);
            expect(profile.clientCapabilities).to.include.members(['label', 'label_multiple']);
        }
    });

    it('normalizes every server without moving legacy labels or writing on read', async () => {
        delete profile.globals.categories;
        delete profile.servers[0].defaultCategory;
        profile.servers.push({application: 'flood', defaultLabel: 'Movies'});
        const loaded = await loadOptions();
        expect(loaded.globals.categories).to.deep.equal([]);
        expect(loaded.servers.map(s => [s.defaultLabels, s.defaultCategory])).to.deep.equal([
            [['TV'], null], [['TV'], 'TV'], [['Movies'], null]
        ]);
        expect(chrome.storage.local.set.called).to.equal(false);
        await saveOptions(loaded);
        chrome.storage.local.get.yields(chrome.storage.local.set.lastCall.args[0]);
        expect(await loadOptions()).to.deep.equal(loaded);
    });

    it('migrates directories independently of labels once, keeping paths, names and order', async () => {
        for (const server of profile.servers) {
            delete server.defaultLabel;
            server.defaultLabels = ['Movies'];
        }
        const named = {name: 'Series', path: '/media/tv'};
        profile.servers[0].directories = ['/downloads', named];
        profile.servers[0].defaultDirectory = '/downloads';
        profile.servers[1].directories = ['/other'];
        const loaded = await loadOptions();
        expect(loaded.servers[0].directories).to.deep.equal([{name: '', path: '/downloads'}, named]);
        expect(loaded.servers[1].directories).to.deep.equal([{name: '', path: '/other'}]);
        expect(profile.servers[0].directories[0]).to.equal('/downloads');
        expect(chrome.storage.local.set.called).to.equal(false);
        await migrateOptions();
        const saved = chrome.storage.local.set.lastCall.args[0];
        expect(saved).to.deep.equal(loaded);
        expect(saved.servers[0].defaultDirectory).to.equal('/downloads');
        chrome.storage.local.get.yields(saved);
        await migrateOptions();
        expect(chrome.storage.local.set.calledOnce).to.equal(true);
    });

    it('persists missing fields once on extension update only', async () => {
        client.clientCapabilities = capabilities;
        delete profile.globals.categories;
        delete profile.servers[1].defaultCategory;
        await import('../src/index.js?migration');
        const installed = chrome.runtime.onInstalled.addListener.lastCall.args[0];
        await installed({reason: 'install'});
        await installed({reason: 'chrome_update'});
        expect(chrome.storage.local.set.called).to.equal(false);

        await installed({reason: 'update', previousVersion: '0.2.55'});
        expect(chrome.storage.local.set.calledOnce).to.equal(true);
        const saved = chrome.storage.local.set.lastCall.args[0];
        expect(saved.globals.currentServer).to.equal(1);
        expect(saved.globals.categories).to.deep.equal(['TV', 'Movies']);
        expect(saved.servers.map(s => [s.defaultLabels, s.defaultCategory])).to.deep.equal([
            [[], 'TV'], [['TV'], null]
        ]);

        chrome.storage.local.get.yields(saved);
        for (const previousVersion of [undefined, '0.2.56', '0.2.57', '0.2.100', '0.10.0', '1.0.0']) {
            await installed({reason: 'update', previousVersion});
        }
        expect(chrome.storage.local.set.calledOnce).to.equal(true);
    });

    it('migrates when skipping releases from an older single-digit patch', async () => {
        await import('../src/index.js?skipped');
        const installed = chrome.runtime.onInstalled.addListener.lastCall.args[0];
        await installed({reason: 'update', previousVersion: '0.2.9'});
        expect(chrome.storage.local.set.calledOnce).to.equal(true);
    });

    it('moves legacy qBittorrent defaults once and preserves mixed profiles', async () => {
        client.clientCapabilities = capabilities;
        delete profile.servers[0].defaultCategory;
        profile.servers.push(
            {application: 'qbittorrent_467', defaultLabel: 'Archive', defaultCategory: 'Books'},
            {application: 'qbittorrent_404', defaultLabel: 'Legacy'}
        );
        const original = await loadOptions();
        expect(original.servers[0].defaultLabels).to.deep.equal(['TV']);
        expect(original.servers[0].defaultCategory).to.equal(null);
        expect(original.globals.categories).to.deep.equal(['TV', 'Books']);
        await migrateOptions();
        const loaded = chrome.storage.local.set.lastCall.args[0];
        chrome.storage.local.get.yields(loaded);
        expect(loaded.globals.labels).to.deep.equal(['TV', 'Movies']);
        expect(loaded.globals.categories).to.deep.equal(['TV', 'Books', 'Movies', 'Archive']);
        expect(loaded.servers.map(s => [s.defaultLabels, s.defaultCategory])).to.deep.equal([
            [[], 'TV'], [['TV'], 'TV'], [[], 'Books'], [['Legacy'], null]
        ]);
        expect(await loadOptions()).to.deep.equal(loaded);
        loaded.servers[0].defaultLabels = ['Movies', 'TV'];
        loaded.servers[0].defaultCategory = null;
        loaded.globals.categories = [];
        chrome.storage.local.get.yields(loaded);
        expect(await loadOptions()).to.deep.equal(loaded);
    });

    it('converts labels without copying categories for label-only clients', async () => {
        delete profile.globals.categories;
        profile.servers[0].application = 'qbittorrent_404';
        client.clientCapabilities = capabilities;
        await migrateOptions();
        const saved = chrome.storage.local.set.lastCall.args[0];
        expect(saved.servers.map(server => server.defaultLabels)).to.deep.equal([['TV'], ['TV']]);
        expect(saved.globals.categories).to.deep.equal([]);
        for (const server of saved.servers) expect(server).not.to.have.property('defaultLabel');
    });

    it('preserves ordered arrays and explicit clears in partially migrated profiles', async () => {
        profile.servers[0].defaultLabels = ['Movies', 'TV'];
        profile.servers[1].defaultLabels = [];
        profile.servers.push({application: 'flood'}, {application: 'deluge', defaultLabel: null});
        await migrateOptions();
        const saved = chrome.storage.local.set.lastCall.args[0];
        expect(saved.servers.map(server => server.defaultLabels)).to.deep.equal([['Movies', 'TV'], [], [], []]);
        expect(saved.globals.categories).to.deep.equal(['TV', 'Books']);
        chrome.storage.local.get.yields(saved);
        await migrateOptions();
        expect(chrome.storage.local.set.calledOnce).to.equal(true);
    });

    let viewId = 0;
    async function withView(name, check) {
        const html = await readFile(new URL('../src/view/' + name + '.html', import.meta.url), 'utf8');
        const {window} = new JSDOM(html);
        const {document, Event, Option} = window;
        const previous = global.Event;
        Object.assign(global, {window, document, Event, Option});
        try {
            await import('../src/view/' + name + '.js?view=' + ++viewId);
            document.dispatchEvent(new Event('DOMContentLoaded'));
            await new Promise(resolve => setImmediate(resolve));
            check(id => document.getElementById(id));
        } finally {
            window.close();
            global.Event = previous;
            delete global.Option;
            delete global.document;
            delete global.window;
        }
    }

    it('keeps names with their paths when directory choices are reordered', async () => {
        const named = {name: 'Series', path: '/media/tv'};
        profile.servers[1].directories = [named, '/downloads'];
        profile.servers[1].defaultDirectory = named.path;
        await withView('options', get => {
            const select = get('defaultDirectory');
            expect(select.selectedOptions[0].text).to.equal('Series');
            const editor = get('directories');
            expect(editor.querySelector('li .edit').textContent).to.equal('Series/media/tv');
            editor.querySelector('.move').dispatchEvent(new window.KeyboardEvent('keydown', {key: 'ArrowDown'}));
            get('directories-new').value = '/new';
            editor.querySelector('.add').click();
            expect(select.selectedOptions[0].text).to.equal('Series');
            get('save-options').click();
            const saved = chrome.storage.local.set.lastCall.args[0].servers[1];
            expect(saved.directories).to.deep.equal([
                {name: '', path: '/downloads'}, named, {name: '', path: '/new'}
            ]);
            expect(saved.defaultDirectory).to.equal(named.path);
        });
    });

    it('pastes multiple unique paths as unnamed directories', async () => {
        await withView('options', get => {
            const paste = new Event('paste', {cancelable: true});
            paste.clipboardData = {getData: () => ' /media/tv \r\n/downloads\n/media/tv'};
            get('directories-new').dispatchEvent(paste);
            get('save-options').click();
            expect(chrome.storage.local.set.lastCall.args[0].servers[1].directories).to.deep.equal([
                {path: '/media/tv', name: ''}, {path: '/downloads', name: ''}
            ]);
        });
    });

    it('edits the default path, clears its name and removes the default', async () => {
        profile.servers[1].directories = ['/downloads'];
        profile.servers[1].defaultDirectory = '/downloads';
        await withView('options', get => {
            const editor = get('directories');
            const select = get('defaultDirectory');
            editor.querySelector('.edit').click();
            const [name, path] = editor.querySelectorAll('li input');
            path.value = ' /media/tv ';
            name.value = ' Series ';
            editor.querySelector('.apply').click();
            expect(select.value).to.equal('/media/tv');
            expect(select.selectedOptions[0].text).to.equal('Series');
            editor.querySelector('.edit').click();
            editor.querySelectorAll('li input')[0].value = '';
            get('save-options').click();
            expect(select.selectedOptions[0].text).to.equal('/media/tv');
            const saved = () => chrome.storage.local.set.lastCall.args[0].servers[1];
            expect(saved().defaultDirectory).to.equal('/media/tv');
            expect(saved().directories).to.deep.equal([{name: '', path: '/media/tv'}]);
            editor.querySelector('.remove').click();
            get('save-options').click();
            expect(saved().defaultDirectory).to.equal(null);
        });
    });

    it('requires a unique path, allows repeated names and resets the editor on server change', async () => {
        profile.servers[1].directories = [{name: 'Series', path: '/tv'}];
        await withView('options', get => {
            const editor = get('directories');
            const [name, path] = editor.querySelectorAll('.list-add input');
            name.value = 'Series';
            editor.querySelector('.add').click();
            expect(path.validity.valid).to.equal(false);
            path.value = ' /tv ';
            editor.querySelector('.add').click();
            expect(path.validity.valid).to.equal(false);
            path.value = '/other';
            path.dispatchEvent(new Event('input', {bubbles: true}));
            get('save-options').click();
            expect(chrome.storage.local.set.lastCall.args[0].servers[1].directories[1])
                .to.deep.equal({name: 'Series', path: '/other'});
            get('server-list').value = '0';
            get('server-list').dispatchEvent(new Event('change'));
            expect(editor.querySelectorAll('li')).to.have.length(0);
            expect(get('defaultDirectory').options).to.have.length(1);
        });
    });

    it('displays friendly names but submits paths in Add Torrent', async () => {
        profile.servers[1].directories = ['/downloads', {name: 'Series', path: '/media/tv'}];
        profile.servers[1].defaultDirectory = '/downloads';
        await withView('add_torrent', get => {
            const select = get('directories');
            expect(select.selectedOptions[0].text).to.equal('/downloads');
            expect(select.options[2].text).to.equal('Series');
            select.selectedIndex = 2;
            select.dispatchEvent(new Event('change'));
            expect(get('directory-input').value).to.equal('/media/tv');
            get('add-torrent').click();
            expect(chrome.runtime.sendMessage.lastCall.args[0].options.path).to.equal('/media/tv');
        });
    });

    it('toggles HTTP credentials as a group and restores their state per server', async () => {
        profile.servers[0].httpAuth = {username: 'proxy', password: 'example'};
        await withView('options', get => {
            const toggle = get('httpAuth');
            function check(enabled) {
                expect(toggle.matches(':disabled')).to.equal(false);
                expect(toggle.checked).to.equal(enabled);
                for (const id of ['httpAuthUsername', 'httpAuthPassword']) {
                    expect(get(id).matches(':disabled')).to.equal(!enabled);
                }
            }
            check(false);
            toggle.click();
            check(true);
            toggle.click();
            check(false);
            get('server-list').value = '0';
            get('server-list').dispatchEvent(new Event('change'));
            check(true);
            expect(get('httpAuthUsername').value).to.equal('proxy');
        });
    });

    it('edits multiple defaults and switches to the native single-label select', async () => {
        await withView('options', get => {
            const toggle = get('defaultLabel-toggle');
            const panel = get('defaultLabel-choices');
            expect(get('defaultLabel').hidden).to.equal(true);
            expect(toggle.textContent).to.equal('TV');
            toggle.click();
            expect(panel.hidden).to.equal(false);
            panel.querySelector('input[value="Movies"]').click();
            expect(panel.hidden).to.equal(false);
            expect(toggle.textContent).to.equal('TV, Movies');
            expect(get('save-options').disabled).to.equal(false);
            panel.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
            expect(panel.hidden).to.equal(true);
            expect(document.activeElement).to.equal(toggle);
            get('save-options').click();
            const saved = () => chrome.storage.local.set.lastCall.args[0].servers[1].defaultLabels;
            expect(saved()).to.deep.equal(['TV', 'Movies']);

            get('application').value = 'deluge';
            get('application').dispatchEvent(new Event('change'));
            expect(get('defaultLabel').hidden).to.equal(false);
            expect(toggle.parentElement.hidden).to.equal(true);
            get('defaultLabel').value = 'Movies';
            get('defaultLabel').dispatchEvent(new Event('change'));
            get('defaultLabel').dispatchEvent(new Event('input'));
            get('save-options').click();
            expect(saved()).to.deep.equal(['Movies']);
        });
    });

    it('resets the picker across clients and sends all selected labels independently of category', async () => {
        profile.globals.currentServer = 0;
        profile.servers[0].defaultLabels = ['Movies', 'TV'];
        profile.servers[1].application = 'deluge';
        await withView('add_torrent', get => {
            const toggle = get('labels-toggle');
            const panel = get('labels-choices');
            expect(toggle.textContent).to.equal('Movies, TV');
            toggle.click();
            panel.querySelector('input[value="TV"]').click();
            get('categories').click();
            expect(panel.hidden).to.equal(true);
            get('server').value = '1';
            get('server').dispatchEvent(new Event('change'));
            expect(get('labels').hidden).to.equal(false);
            expect(get('labels').value).to.equal('TV');
            get('server').value = '0';
            get('server').dispatchEvent(new Event('change'));
            expect(get('labels').hidden).to.equal(true);
            expect(panel.querySelectorAll(':checked').length).to.equal(2);
            get('categories').value = 'Books';
            get('add-torrent').click();
            expect(chrome.runtime.sendMessage.lastCall.args[0].options).to.deep.include({
                labels: ['Movies', 'TV'], category: 'Books'
            });
        });
    });

    it('enables the empty picker when choices are added and removes duplicates', async () => {
        profile.globals.labels = [];
        profile.servers[1].defaultLabels = [];
        await withView('options', get => {
            const toggle = get('defaultLabel-toggle');
            expect(toggle.disabled).to.equal(true);
            const paste = new Event('paste', {cancelable: true});
            paste.clipboardData = {getData: () => ' TV \nMovies\nTV'};
            get('labels-new').dispatchEvent(paste);
            expect(toggle.disabled).to.equal(false);
            expect(get('defaultLabel-choices').querySelectorAll('input').length).to.equal(2);
        });
    });

    it('previews renames across servers and saves references only on Save', async () => {
        await withView('options', get => {
            for (const id of ['labels', 'categories']) {
                get(id).querySelector('.edit').click();
                const input = get(id).querySelector('li input');
                input.value = ' Series ';
                input.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Enter'}));
            }
            expect(get('defaultLabel-toggle').textContent).to.equal('Series');
            get('server-list').value = '0';
            get('server-list').dispatchEvent(new Event('change'));
            expect(chrome.storage.local.set.lastCall.args[0].globals.labels[0]).to.equal('TV');
            expect(get('defaultCategory').value).to.equal('Series');
            get('save-options').click();
            for (const server of chrome.storage.local.set.lastCall.args[0].servers) {
                expect(server.defaultLabels).to.deep.equal(['Series']);
                expect(server.defaultCategory).to.equal('Series');
            }
        });
    });

    it('rejects duplicates, cancels edits, reorders by keyboard and moves focus after removal', async () => {
        await withView('options', get => {
            const root = get('labels');
            root.querySelector('.edit').click();
            const input = root.querySelector('li input');
            input.value = ' Movies ';
            root.querySelector('.apply').click();
            expect(input.validity.valid).to.equal(false);
            input.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'Escape'}));
            expect(get('defaultLabel-toggle').textContent).to.equal('TV');
            const handle = root.querySelector('.move');
            handle.dispatchEvent(new window.KeyboardEvent('keydown', {key: 'ArrowDown'}));
            expect(document.activeElement).to.equal(handle);
            get('save-options').click();
            expect(chrome.storage.local.set.lastCall.args[0].globals.labels).to.deep.equal(['Movies', 'TV']);
            root.querySelector('.remove').click();
            expect(document.activeElement).to.equal(root.querySelector('.remove'));
            root.querySelector('.remove').click();
            expect(document.activeElement).to.equal(get('labels-new'));
        });
    });

    it('commits pending edits and additions on Save and blocks duplicates', async () => {
        await withView('options', get => {
            const root = get('labels');
            root.querySelector('.edit').click();
            const input = root.querySelector('li input');
            input.value = ' Series ';
            const draft = get('labels-new');
            draft.value = 'Movies';
            draft.dispatchEvent(new Event('input', {bubbles: true}));
            get('save-options').click();
            expect(draft.validity.valid).to.equal(false);
            expect(chrome.storage.local.set.called).to.equal(false);
            draft.value = ' Docs ';
            get('save-options').click();
            expect(chrome.storage.local.set.lastCall.args[0].globals.labels).to.deep.equal(['Series', 'Movies', 'Docs']);
        });
    });

    it('moves a row on pointer release and updates the default choices', async () => {
        await withView('options', get => {
            const rows = get('labels').querySelectorAll('li');
            const handle = rows[0].querySelector('.move');
            handle.setPointerCapture = () => {};
            handle.hasPointerCapture = () => true;
            rows[0].getBoundingClientRect = () => ({bottom: 30});
            rows[1].getBoundingClientRect = () => ({bottom: 60});
            for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
                handle.dispatchEvent(new window.PointerEvent(type, {clientY: 45, isPrimary: true}));
            }
            expect(get('defaultLabel').options[1].value).to.equal('Movies');
            expect(get('defaultLabel-toggle').textContent).to.equal('TV');
        });
    });

    it('sends an explicit empty array after clearing the final checkbox', async () => {
        await withView('add_torrent', get => {
            get('labels-toggle').click();
            get('labels-choices').querySelector(':checked').click();
            expect(get('labels-toggle').textContent).to.equal('noneOption');
            get('add-torrent').click();
            expect(chrome.runtime.sendMessage.lastCall.args[0].options.labels).to.deep.equal([]);
        });
    });

    it('keeps the active profile and clears only deleted defaults across servers', async () => {
        profile.servers[1].defaultLabels = ['TV', 'Movies'];
        await withView('options', get => {
            get('hostname').dispatchEvent(new Event('input'));
            get('save-options').click();
            expect(chrome.storage.local.set.lastCall.args[0].servers[1].defaultLabels).to.deep.equal(['TV', 'Movies']);
            get('labels').querySelector('.remove').click();
            get('save-options').click();
            expect(get('defaultLabel').value).to.equal('Movies');
            expect(get('server-list').value).to.equal('1');
            expect(get('defaultCategory').value).to.equal('TV');
            client.clientCapabilities = ['category'];
            get('application').dispatchEvent(new Event('change'));
            expect(get('defaultLabel').parentElement.style.display).to.equal('none');
            expect(get('defaultCategory').parentElement.style.display).to.equal('flex');
            get('defaultLabel').value = '';
            get('categories').querySelector('.remove').click();
            get('categories-new').value = ' Music ';
            get('categories').querySelector('.add').click();
            get('defaultCategory').value = 'Music';
            get('hostname').dispatchEvent(new Event('input'));
            get('save-options').click();
            const saved = chrome.storage.local.set.lastCall.args[0];
            expect(saved.globals.categories).to.deep.equal(['Books', 'Music']);
            expect(saved.servers.map(s => [s.defaultLabels, s.defaultCategory])).to.deep.equal([
                [[], null], [['Movies'], 'Music']
            ]);
        });
    });

    it('resets the dialog and omits unsupported fields when changing servers', async () => {
        profile.globals.currentServer = 0;
        client.clientCapabilities = capabilities;
        profile.servers[1].defaultLabel = null;
        await withView('add_torrent', get => {
            expect(get('categories').value).to.equal('TV');
            expect(get('labels').value).to.equal('TV');
            expect(get('categories').disabled).to.equal(false);
            get('server').value = '1';
            get('server').dispatchEvent(new Event('change'));
            expect(get('categories').disabled).to.equal(true);
            expect(get('labels').value).to.equal('');
            get('add-torrent').click();
            const {options} = chrome.runtime.sendMessage.lastCall.args[0];
            expect(options.labels).to.deep.equal([]);
            expect(options).not.to.have.property('category');
        });
    });

    it('re-enables Add paused when switching back to a supported server', async () => {
        profile.servers[0].application = 'synology';
        await withView('add_torrent', get => {
            const server = get('server');
            const paused = get('addpaused');
            expect(paused.disabled).to.equal(false);
            server.value = '0';
            server.dispatchEvent(new Event('change'));
            expect(paused.disabled).to.equal(true);
            server.value = '1';
            server.dispatchEvent(new Event('change'));
            expect(paused.disabled).to.equal(false);
        });
    });

    for (const mode of [1, 2]) {
        it('keeps shortcuts independent in menu mode ' + mode, async () => {
            const clock = sinon.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
            profile.globals.contextMenu = mode;
            profile.servers[1].directories = ['/downloads', {name: 'Series', path: '/media/tv'}];
            profile.servers[1].defaultLabels = ['TV', 'Movies'];
            sinon.stub(TransmissionApi.prototype, 'logIn').resolves();
            sinon.stub(TransmissionApi.prototype, 'logOut').resolves();
            const add = sinon.stub(TransmissionApi.prototype, 'addTorrentUrl').resolves();
            const uploaded = new Promise(resolve => {
                sinon.stub(TransmissionApi.prototype, 'addTorrent').callsFake(async (_, options) => resolve(options));
            });
            await import('../src/index.js?menu=' + mode);
            const menus = chrome.contextMenus.create.getCalls().map(call => call.args[0]);
            expect(menus.find(menu => menu.id === 'add-torrent-path-0').title).to.equal('/downloads');
            expect(menus.find(menu => menu.id === 'add-torrent-path-1').title).to.equal('Series');
            chrome.contextMenus.onClicked.dispatch({
                menuItemId: 'add-torrent-path-1', linkUrl: 'magnet:?dn=test'
            }, {id: 2});
            await clock.tickAsync(0);
            expect(add.lastCall.args[1].path).to.equal('/media/tv');
            const category = menus.find(menu => menu.id === 'add-torrent-category-0');
            const label = menus.find(menu => menu.id === 'add-torrent-label-0');
            if (mode === 1) expect(category.parentId).to.equal('add-torrent-category');
            else expect(category.title).not.to.equal(label.title);
            chrome.contextMenus.onClicked.dispatch({
                menuItemId: 'add-torrent-category-1', linkUrl: 'magnet:?dn=test'
            }, {id: 2});
            await clock.tickAsync(0);
            expect(add.lastCall.args[1]).to.deep.include({labels: ['TV', 'Movies'], category: 'Books'});
            chrome.contextMenus.onClicked.dispatch({
                menuItemId: 'add-torrent-label-1', linkUrl: 'magnet:?dn=test'
            }, {id: 2});
            await clock.tickAsync(0);
            expect(add.lastCall.args[1]).to.deep.include({labels: ['Movies'], category: 'TV'});
            expect(add.lastCall.args[1]).not.to.have.property('label');

            client.clientCapabilities = ['label'];
            chrome.runtime.onMessage.dispatch({
                type: 'addTorrent', url: 'magnet:?dn=test', options: {server: 1}
            });
            await clock.tickAsync(0);
            expect(add.lastCall.args[1].label).to.equal('TV');
            expect(add.lastCall.args[1]).not.to.have.property('labels');

            client.clientCapabilities = ['category'];
            chrome.runtime.onMessage.dispatch({
                type: 'addTorrent', url: 'magnet:?dn=test', options: {server: 1, labels: ['Movies'], category: null}
            });
            await clock.tickAsync(0);
            expect(add.lastCall.args[1]).not.to.have.property('labels');
            expect(add.lastCall.args[1]).not.to.have.property('label');
            expect(add.lastCall.args[1].category).to.equal(null);
            client.clientCapabilities = [...capabilities, 'category'];
            chrome.tabs.get.withArgs(2).yields({});
            chrome.tabs.sendMessage.yields({
                ok: true, status: 200, filename: 'test.torrent', content: await getTestTorrent()
            });
            chrome.runtime.onMessage.dispatch({
                type: 'addTorrent', tabId: 2, url: 'https://example.com/test.torrent',
                options: {server: 1, labels: []}
            });
            expect(await uploaded).to.deep.include({labels: [], category: 'TV'});
            await clock.tickAsync(10000);
        });
    }
});
