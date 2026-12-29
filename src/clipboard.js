import St from 'gi://St';

export function copyText(text) {
    if (typeof text !== 'string' || !text)
        return;
    const clipboard = St.Clipboard.get_default();
    clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
}
