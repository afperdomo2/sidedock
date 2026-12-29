import St from 'gi://St';

/**
 * Creates a standardized search entry with a search icon and a clear (×)
 * button that appears while there is text. The clear button empties the entry
 * and returns keyboard focus to it.
 */
export function createSearchEntry({
    hint_text = 'Buscar…',
    style_class = '',
    onChanged = null,
    onActivate = null,
} = {}) {
    const clearIcon = new St.Icon({
        icon_name: 'edit-clear-symbolic',
        icon_size: 14,
        style_class: 'sidedock-search-clear',
        visible: false,
    });

    const entry = new St.Entry({
        style_class: ['sidedock-search-entry', style_class]
            .filter(Boolean).join(' '),
        hint_text,
        can_focus: true,
        x_expand: true,
        primary_icon: new St.Icon({
            icon_name: 'system-search-symbolic',
            icon_size: 14,
            style_class: 'sidedock-search-icon',
        }),
        secondary_icon: clearIcon,
    });

    const updateClear = () => {
        clearIcon.visible = entry.text.length > 0;
    };

    entry.clutter_text.connect('text-changed', () => {
        updateClear();
        onChanged?.(entry.text);
    });

    entry.connect('secondary-icon-clicked', () => {
        if (entry.text.length > 0)
            entry.text = '';
        entry.grab_key_focus();
    });

    if (onActivate) {
        entry.clutter_text.connect('activate', () =>
            onActivate(entry.text));
    }

    return entry;
}
