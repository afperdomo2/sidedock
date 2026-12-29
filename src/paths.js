import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const SRC_DIR = GLib.path_get_dirname(
    Gio.File.new_for_uri(import.meta.url).get_path());

export const EXTENSION_DIR = GLib.path_get_dirname(SRC_DIR);
