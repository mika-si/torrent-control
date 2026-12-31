// Use the native select as the source of choices and the single-label control.
export function createLabelPicker(select) {
    const caption = select.labels[0];
    const picker = document.createElement('div');
    picker.className = 'label-picker';
    picker.hidden = true;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = select.id + '-toggle';
    button.className = 'browser-style';
    caption.id = select.id + '-caption';
    button.setAttribute('aria-labelledby', caption.id + ' ' + button.id);
    const panel = document.createElement('div');
    panel.className = 'label-choices';
    panel.id = select.id + '-choices';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-labelledby', caption.id);
    button.setAttribute('aria-controls', panel.id);
    picker.append(button, panel);
    select.after(picker);

    let selected = new Set();

    function close() {
        panel.hidden = true;
        button.setAttribute('aria-expanded', 'false');
    }

    button.addEventListener('click', () => {
        if (!panel.hidden) return close();
        const rect = button.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom;
        const above = below < 180 && rect.top > below;
        panel.classList.toggle('above', above);
        panel.style.maxHeight = Math.min(240, Math.max(48, (above ? rect.top : below) - 10)) + 'px';
        panel.hidden = false;
        button.setAttribute('aria-expanded', 'true');
    });
    picker.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !panel.hidden) {
            event.preventDefault();
            close();
            button.focus();
        }
    });
    picker.addEventListener('focusout', event => {
        if (event.relatedTarget && !picker.contains(event.relatedTarget)) close();
    });
    document.addEventListener('click', event => {
        if (!picker.contains(event.target) && event.target !== caption) close();
    });

    function summarize() {
        button.textContent = [...selected].join(', ') || chrome.i18n.getMessage('noneOption');
        button.title = button.textContent;
        select.value = selected.values().next().value ?? '';
    }

    function refresh(values = selected) {
        close();
        const choices = new Set(Array.from(select.options, option => option.value).filter(Boolean));
        selected = new Set([...values].filter(value => choices.has(value)));
        panel.replaceChildren();
        for (const value of choices) {
            const row = document.createElement('label');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.value = value;
            checkbox.checked = selected.has(value);
            checkbox.addEventListener('change', () => {
                if (checkbox.checked) selected.add(value);
                else selected.delete(value);
                summarize();
                select.dispatchEvent(new Event('input', {bubbles: true}));
            });
            row.append(checkbox, value);
            panel.append(row);
        }
        button.disabled = !choices.size;
        summarize();
    }

    select.addEventListener('change', () => refresh([select.value]));

    function setMultiple(multiple) {
        close();
        select.hidden = multiple;
        picker.hidden = !multiple;
        caption.htmlFor = multiple ? button.id : select.id;
    }

    function values() {
        if (!picker.hidden) return [...selected];
        return select.value ? [select.value] : [];
    }

    return {refresh, setMultiple, values};
}
