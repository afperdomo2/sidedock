import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function addSwitch(group, settings, key, title, subtitle) {
    const row = new Adw.ActionRow({title, subtitle});
    const sw = new Gtk.Switch({
        active: settings.get_boolean(key),
        valign: Gtk.Align.CENTER,
    });
    sw.connect('notify::active', () => settings.set_boolean(key, sw.active));
    row.add_suffix(sw);
    row.activatable_widget = sw;
    group.add(row);
}

function addCombo(group, settings, key, title, subtitle, options) {
    const values = options.map(option => option.value);
    const labels = options.map(option => option.label);
    const row = new Adw.ComboRow({
        title,
        subtitle: subtitle ?? '',
        model: Gtk.StringList.new(labels),
    });
    const current = Math.max(0, values.indexOf(settings.get_string(key)));
    row.selected = current;
    row.connect('notify::selected', () => {
        const value = values[row.selected];
        if (value !== undefined)
            settings.set_string(key, value);
    });
    group.add(row);
}

function addSpin(group, settings, key, title, subtitle, lower, upper) {
    const row = new Adw.ActionRow({title, subtitle});
    const spin = new Gtk.SpinButton({
        adjustment: new Gtk.Adjustment({
            value: settings.get_int(key),
            lower,
            upper,
            step_increment: 1,
            page_increment: 5,
        }),
        numeric: true,
        valign: Gtk.Align.CENTER,
    });
    spin.connect('value-changed', () => {
        settings.set_int(key, spin.get_value_as_int());
    });
    row.add_suffix(spin);
    group.add(row);
}

export default class SidedockPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.set_default_size(680, 760);

        const page = new Adw.PreferencesPage({
            title: 'Sidedock',
            icon_name: 'preferences-system-symbolic',
        });
        window.add(page);

        const blocks = new Adw.PreferencesGroup({
            title: 'Bloques visibles',
            description: 'Activa o desactiva cada bloque de la barra.',
        });
        page.add(blocks);
        addSwitch(blocks, settings, 'show-stats', 'Consumos', 'CPU, RAM y SWAP.');
        addSwitch(blocks, settings, 'show-ports', 'Puertos', 'Puertos de desarrollo en escucha.');
        addSwitch(blocks, settings, 'show-docker', 'Docker', 'Contenedores activos.');
        addSwitch(blocks, settings, 'show-opencode', 'OpenCode Go', 'Consumo mensual.');
        addSwitch(blocks, settings, 'show-weather', 'Clima', 'Temperatura, condición y ubicación.');

        const behavior = new Adw.PreferencesGroup({
            title: 'Comportamiento',
        });
        page.add(behavior);
        addSwitch(behavior, settings, 'auto-hide-idle',
            'Ocultar bloques en reposo',
            'Oculta Puertos sin puertos dev, Docker sin daemon, OpenCode sin credencial y Clima sin datos.');
        addCombo(behavior, settings, 'density', 'Densidad',
            'Tamaño de los textos de la tira.', [
                {value: 'compact', label: 'Compacta'},
                {value: 'comfortable', label: 'Cómoda'},
            ]);
        addCombo(behavior, settings, 'bar-profile', 'Perfil de tira',
            'Bloques disponibles según el modo de uso.', [
                {value: 'all', label: 'Todo'},
                {value: 'work', label: 'Trabajo'},
                {value: 'personal', label: 'Personal'},
                {value: 'presentation', label: 'Presentación'},
            ]);

        const pomodoro = new Adw.PreferencesGroup({
            title: 'Pomodoro',
        });
        page.add(pomodoro);
        addSwitch(pomodoro, settings, 'show-pomodoro',
            'Mostrar token en la barra', 'Muestra el temporizador Pomodoro.');
        addSwitch(pomodoro, settings, 'pomodoro-hide-idle',
            'Ocultar cuando está inactivo',
            'Oculta el token si no hay una sesión activa o en pausa.');
        addSpin(pomodoro, settings, 'pomodoro-work-min',
            'Trabajo (min)', null, 1, 120);
        addSpin(pomodoro, settings, 'pomodoro-short-min',
            'Descanso corto (min)', null, 1, 60);
        addSpin(pomodoro, settings, 'pomodoro-long-min',
            'Descanso largo (min)', null, 1, 120);
        addSpin(pomodoro, settings, 'pomodoro-long-every',
            'Sesiones antes del descanso largo', null, 2, 12);
        addSwitch(pomodoro, settings, 'pomodoro-auto-break',
            'Iniciar descansos automáticamente',
            'Empieza el descanso al terminar una sesión de trabajo.');

        const weather = new Adw.PreferencesGroup({
            title: 'Clima',
        });
        page.add(weather);
        addCombo(weather, settings, 'weather-unit', 'Unidad de temperatura', null, [
            {value: 'celsius', label: 'Celsius (°C)'},
            {value: 'fahrenheit', label: 'Fahrenheit (°F)'},
        ]);

        const refresh = new Adw.PreferencesGroup({
            title: 'Refresco',
            description: 'Intervalos en segundos.',
        });
        page.add(refresh);
        addSpin(refresh, settings, 'stats-interval', 'Consumos', null, 1, 60);
        addSpin(refresh, settings, 'ports-interval', 'Puertos', null, 2, 120);
        addSpin(refresh, settings, 'docker-interval', 'Docker', null, 3, 300);
        addSpin(refresh, settings, 'opencode-interval', 'OpenCode Go', null, 30, 3600);
        addSpin(refresh, settings, 'weather-interval', 'Clima', null, 60, 3600);

        const shortcuts = new Adw.PreferencesGroup({
            title: 'Atajos',
            description: 'Super+Alt+R cicla entre los paneles visibles; Super+Alt+P inicia o pausa Pomodoro.',
        });
        page.add(shortcuts);
    }
}
