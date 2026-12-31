const message = key => chrome.i18n.getMessage('list' + key);

function button(icon, action, click, name = '') {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = action.toLowerCase();
    control.textContent = icon;
    control.title = message(action);
    control.setAttribute('aria-label', name ? control.title + ' — ' + name : control.title);
    if (click) control.addEventListener('click', click);
    return control;
}

function enableMove(handle, row, move) {
    handle.addEventListener('keydown', event => {
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        move(event.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling);
    });

    let target;
    handle.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary) return;
        handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
        if (!handle.hasPointerCapture(event.pointerId)) return;
        target?.classList.remove('drop');
        const rows = [...row.parentElement.children];
        target = rows.find(item => event.clientY < item.getBoundingClientRect().bottom) ?? rows.at(-1);
        if (target !== row) target.classList.add('drop');
    });
    handle.addEventListener('lostpointercapture', () => {
        target?.classList.remove('drop');
        target = null;
    });
    handle.addEventListener('pointerup', () => move(target));
}

export function createListEditor(root, {fields, uniqueBy, onChange}) {
    const list = document.createElement('ul');
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    let items = [];

    function inputs(container, item, submit, cancel) {
        const controls = {};
        for (const {key, required, caption} of fields) {
            const input = document.createElement('input');
            input.type = 'text';
            input.value = item?.[key] ?? '';
            input.placeholder = caption;
            input.setAttribute('aria-label', caption);
            input.setAttribute('aria-required', String(required));
            input.addEventListener('input', () => input.setCustomValidity(''));
            input.addEventListener('keydown', event => {
                if (event.isComposing) return;
                if (event.key === 'Enter' || event.key === 'Escape') {
                    event.preventDefault();
                    if (event.key === 'Enter') submit();
                    else cancel();
                }
            });
            container.append(input);
            controls[key] = input;
        }
        return controls;
    }

    function read(controls, current) {
        const value = {};
        for (const {key, required} of fields) {
            const input = controls[key];
            value[key] = input.value.trim();
            const duplicate = key === uniqueBy && items.some(item => item !== current && item[key] === value[key]);
            input.setCustomValidity(duplicate ? message('Duplicate') : required && !value[key] ? message('Required') : '');
            if (!input.reportValidity()) return;
        }
        return value;
    }

    function changed(before, after) {
        status.textContent = '';
        onChange(before, after);
    }

    function render(item) {
        const row = document.createElement('li');
        row.className = 'browser-style';
        const name = item[uniqueBy];
        const handle = button('⠿', 'Move', null, name);
        enableMove(handle, row, target => {
            if (!target || target === row) return;
            const from = items.indexOf(item);
            const to = [...list.children].indexOf(target);
            items.splice(from, 1);
            items.splice(to, 0, item);
            list.insertBefore(row, to > from ? target.nextElementSibling : target);
            handle.focus();
            row.scrollIntoView?.({block: 'nearest'});
            changed();
            status.textContent = name + ' · ' + (to + 1) + ' / ' + items.length;
        });

        function edit() {
            if (!commit()) return;
            row.replaceChildren();
            const controls = inputs(row, item, finish, cancel);
            function cancel() {
                const replacement = render(item);
                row.replaceWith(replacement);
                replacement.querySelector('.edit').focus();
                editing = null;
            }
            function finish() {
                const value = read(controls, item);
                if (!value) return false;
                Object.assign(item, value);
                cancel();
                changed(name, item[uniqueBy]);
                return true;
            }
            editing = finish;
            row.append(button('✓', 'Apply', finish), button('×', 'Cancel', cancel));
            controls[fields[0].key].select();
        }

        const parts = fields.map(({key}) => item[key]).filter(Boolean);
        const title = button('', 'Edit', edit, parts.join(' · '));
        for (const part of parts) {
            const line = document.createElement('span');
            line.textContent = part;
            title.append(line);
        }
        row.append(handle, title, button('✎', 'Edit', edit, name), button('×', 'Remove', () => {
            const index = items.indexOf(item);
            items.splice(index, 1);
            row.remove();
            changed(name, null);
            const next = list.children[index] ?? list.lastElementChild;
            (next?.querySelector('.remove') ?? draft[fields[0].key]).focus();
        }, name));
        return row;
    }

    let editing;
    function commit() {
        if (editing && !editing()) return false;
        return !Object.values(draft).some(input => input.value.trim()) || add();
    }

    function clear() {
        for (const input of Object.values(draft)) {
            input.value = '';
            input.setCustomValidity('');
        }
    }

    function add() {
        const value = read(draft);
        if (!value) return false;
        items.push(value);
        list.append(render(value));
        clear();
        changed();
        draft[fields[0].key].focus();
        return true;
    }

    const footer = document.createElement('div');
    footer.className = 'browser-style list-add';
    const draft = inputs(footer, null, add, clear);
    draft[uniqueBy].id = root.id + '-new';
    if (fields.every(field => field.key === uniqueBy || !field.required)) {
        draft[uniqueBy].addEventListener('paste', event => {
            const text = event.clipboardData.getData('text/plain');
            if (!/[\r\n]/.test(text)) return;
            event.preventDefault();
            const seen = new Set(items.map(item => item[uniqueBy]));
            const empty = Object.fromEntries(fields.map(({key}) => [key, '']));
            for (const line of text.split(/[\r\n]+/)) {
                const name = line.trim();
                if (!name || seen.has(name)) continue;
                seen.add(name);
                const item = {...empty, [uniqueBy]: name};
                items.push(item);
                list.append(render(item));
            }
            changed();
        });
    }
    footer.append(button('+', 'Add', add));
    root.replaceChildren(list, footer, status);

    function reset(values) {
        items = values.map(value => ({...value}));
        editing = null;
        clear();
        status.textContent = '';
        list.replaceChildren(...items.map(render));
    }

    return {reset, commit, values: () => items.map(item => ({...item}))};
}
