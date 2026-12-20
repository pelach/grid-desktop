import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GdkPixbuf from 'gi://GdkPixbuf';
// ── Widget Adders (kategóriák szerint rendezve) ─────────────────────────
import {
    // Weather
    addWeatherWidget,
    addWeatherBarsWidget,
    addWeatherCardsWidget,

    // Media
    addMusicWidget,
    addLyricsWidget,
    addAudioVisualizerWidget,
    

    // System Monitor
    addAudioOutputWidget,
    addBatteryStatusWidget,
    addBluetoothDevicesWidget,
    addControlsSlidersWidget,
    addCpuRamWidget,
    addNetworkSpeedWidget,
    addPingWidget,
    addPowerProfilesWidget,
    addPowerTogglesWidget,
    addQuickTogglesWidget,
    addResourceWheelWidget,
    addStorageBarWidget,
    addSystemDashboardWidget,
    addSystemInfoWidget,
    addDownloadsWidget,
    addUptimeWidget,
    addUpdatesWidget,
    addHardwerInfoWidget,  
    addMemoryDonutWidget, 
    addAudioMixerWidget,

    // Focus & Productivity
    addClipboardWidget,
    addMailGoaWidget,
    addNotesWidget,
    addPomodoroFocusWidget,
    addPomodoroWidget,
    addTodoWidget,
    addCalculatorWidget,
    addTranslatorWidget,

    // Time & Calendar
    addAnalogClockWidget,
    addBinaryWidget,
    addCalendarGridWidget,
    addCalendarWidget,
    addStopWatchWidget,
    addTimeWidget,
    addTimerWidget,
    addCalendarWeatherWidget,
    addCalendarEventsWidget,
    addTimerPresetWidget,
    addBezelClockWidget,

    // Personal
    addCalendarTasksWidget,
    addCryptoWidget,
    addCurrencyTrackerWidget,
    addHabitTrackerWidget,
    addLavaLampWidget,
    addMoodWidget,
    addQuotesWidget,
    addScreenTimeWidget,
    addTodayHistoryWidget,
    addF1Widget,
    addMediaReminderWidget,
    addGFlowWidget,
} from './widgetAdders.js';

// ── Widget Dialogs (kategóriák szerint rendezve) ────────────────────────
import {
    // Weather
    openAddMoonDialog,
    openAddSunScheduleDialog,

    // Media
    openAddImageDialog,
    openAddSlideshowDialog,
    openAddWebRadioDialog,

    // Focus & Productivity
    openAddAppLauncherDialog,

    // Time & Calendar
    openAddCountdownDialog,
    openAddWorldAnalogDialog,
    openAddWorldClockDialog,
    openAddDualClockDialog,

    // Personal
    openAddGithubDialog,
    openAddRssHeadlinesDialog,
    openAddWatermindDialog,
    openAddCommandRunnerDialog,
    openAddSteamRecentDialog
} from './widgetAddDialogs.js';

import { STORE_CATEGORIES, STORE_WIDGETS } from './widgetCatalog.js';

const THUMBNAIL_WIDTH = 120;
const THUMBNAIL_HEIGHT = 76;
const CARD_HEIGHT_PX = 236;
const MAX_CARDS_PER_ROW = 3;

function escapeMarkup(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function buildCardPreview(extensionPath, thumbnail, fallbackIconName) {
    const PREVIEW_H = 96;

    if (!thumbnail) {
        const box = new Gtk.Box({
            hexpand: true,
            vexpand: false,
            height_request: PREVIEW_H,
            halign: Gtk.Align.CENTER,
            valign: Gtk.Align.CENTER,
            margin_top: 12,
            margin_bottom: 4,
        });
        box.append(new Gtk.Image({
            icon_name: fallbackIconName || 'application-x-executable-symbolic',
            pixel_size: 48,
        }));
        return box;
    }

    const filePath = `${extensionPath}/assets/thumbnails/${thumbnail}`;
    const area = new Gtk.DrawingArea({
        hexpand: true,
        vexpand: false,
        height_request: PREVIEW_H,
        margin_top: 12,
        margin_bottom: 4,
        margin_start: 12,
        margin_end: 12,
    });

    let cachedPixbuf = null;
    let cachedW = 0;
    let cachedH = 0;

    area.set_draw_func((_area, cr, width, height) => {
        if (width <= 0 || height <= 0)
            return;

        if (!cachedPixbuf || cachedW !== width || cachedH !== height) {
            cachedW = width;
            cachedH = height;
            // Közvetlenül a pontos célméretre raszterizálja az SVG-t!
            cachedPixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(filePath, width, height, true);
        }

        if (cachedPixbuf) {
            const x = Math.round((width - cachedPixbuf.get_width()) / 2);
            const y = Math.round((height - cachedPixbuf.get_height()) / 2);
            Gdk.cairo_set_source_pixbuf(cr, cachedPixbuf, x, y);
            cr.paint();
        }
    });

    return area;
}

function createWidgetCard(extensionPath, entry, onAddClick) {
    const card = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 4,
        hexpand: true,
        vexpand: false,              // NE nyúljon meg függőlegesen!
        valign: Gtk.Align.START,     // Mindig a tetejére igazodjon, fix magassággal!
        height_request: CARD_HEIGHT_PX,
        css_classes: ['card'],
    });

    card.append(buildCardPreview(extensionPath, entry.thumbnail, entry.fallbackIconName));

    // Cím + leírás (ActionRow szépen kezeli a sortörést és a témaszíneket)
    const infoRow = new Adw.ActionRow({
        title: escapeMarkup(entry.title),
        subtitle: escapeMarkup(entry.description || ''),
        subtitle_lines: 2,
        hexpand: true,
        vexpand: true,
        margin_start: 6,
        margin_end: 6,
    });
    card.append(infoRow);

    // Alsó sor: balra a rácsméret (pl. 2x2), jobbra az Add gomb
    const footer = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 8,
        margin_start: 12,
        margin_end: 12,
        margin_bottom: 10,
        margin_top: 2,
    });

    if (entry.gridSize) {
        footer.append(new Gtk.Label({
            label: entry.gridSize,
            css_classes: ['dim-label', 'caption'],
            halign: Gtk.Align.START,
            valign: Gtk.Align.CENTER,
        }));
    }

    const addButton = new Gtk.Button({
        label: 'Add',
        css_classes: ['suggested-action'],
        hexpand: true,
        halign: Gtk.Align.END,
        tooltip_text: `Add ${entry.title}`,
    });
    addButton.connect('clicked', onAddClick);
    footer.append(addButton);

    card.append(footer);
    return card;
}

export function buildStorePage(window, settings, extensionPath) {
    const page = new Adw.PreferencesPage({
        title: 'Store',
        icon_name: 'software-update-available-symbolic',
    });

    const addWeather = (width, height, layout) => {
        addWeatherWidget(settings, settings.get_string('weather-city'), width, height, layout);
    };

    // ── Keresőmező fejléc ─────────────────────────────────────────────
    const searchGroup = new Adw.PreferencesGroup();
    const searchEntry = new Gtk.SearchEntry({
        placeholder_text: 'Search widgets...',
        hexpand: true,
        margin_bottom: 8,
    });
    searchGroup.add(searchEntry);
    page.add(searchGroup);

    const noResultsLabel = new Gtk.Label({
        label: 'No widgets found',
        css_classes: ['dim-label', 'title-3'],
        margin_top: 24,
        margin_bottom: 24,
        halign: Gtk.Align.CENTER,
        visible: false,
    });
    searchGroup.add(noResultsLabel);

    const def = (entry, onAdd) => ({
        entry,
        onAdd,
        searchText: `${entry.title || ''} ${entry.description || ''}`.toLowerCase(),
    });

    // ── Kategóriák ────────────────────────────────────────────────────
    const categoryConfigs = [
        {
            title: 'Weather',
            items: [
                def(STORE_WIDGETS[STORE_CATEGORIES.weather[0]], () => addWeather(2, 2, 'standard')),
                def(STORE_WIDGETS[STORE_CATEGORIES.weather[1]], () => addWeather(2, 2, 'simple')),
                def(STORE_WIDGETS[STORE_CATEGORIES.weather[2]], () => addWeather(4, 2, 'forecast')),
                def(STORE_WIDGETS.weatherBars, () => addWeatherBarsWidget(settings, settings.get_string('weather-city'), 4, 4)),
                def(STORE_WIDGETS.weatherCards, () => addWeatherCardsWidget(settings, settings.get_string('weather-city'), 2, 2)),
                def(STORE_WIDGETS.sunScheduleWidget, () => openAddSunScheduleDialog(window, settings)),
                def(STORE_WIDGETS.moonWidget, () => openAddMoonDialog(window, settings)),
            ]
        },
        {
            title: 'Media',
            items: [
                def(STORE_WIDGETS[STORE_CATEGORIES.music[0]], () => addMusicWidget(settings, 2, 2)),
                def(STORE_WIDGETS[STORE_CATEGORIES.music[1]], () => addMusicWidget(settings, 4, 2)),
                def(STORE_WIDGETS.webRadio, () => openAddWebRadioDialog(window, settings)),
                def(STORE_WIDGETS.lyricsWidget, () => addLyricsWidget(settings, 4, 2)),
                def(STORE_WIDGETS.audioVisualizer, () => addAudioVisualizerWidget(settings, 4, 2)),
                def(STORE_WIDGETS.audioMixer, () => addAudioMixerWidget(settings, 4, 2)),
                def(STORE_WIDGETS[STORE_CATEGORIES.media[0]], () => openAddImageDialog(window, settings)),
                def(STORE_WIDGETS[STORE_CATEGORIES.media[1]], () => openAddSlideshowDialog(window, settings)),
            ]
        },
        {
            title: 'System Monitor',
            items: [
                // Fő műszerfal és erőforrások
                def(STORE_WIDGETS.systemDashboard, () => addSystemDashboardWidget(settings, 2, 2)),
                def(STORE_WIDGETS.hardwerinfo, () => addHardwerInfoWidget(settings)),
                def(STORE_WIDGETS.systemMonitor, () => addCpuRamWidget(settings, 4, 2)),
                def(STORE_WIDGETS.systemInfo, () => addSystemInfoWidget(settings, 'cpu', 2, 2)),
                def(STORE_WIDGETS.resourceWheel, () => addResourceWheelWidget(settings, 'cpu', 4, 2)),
                def(STORE_WIDGETS.uptime, () => addUptimeWidget(settings)),
                def(STORE_WIDGETS.updates, () => addUpdatesWidget(settings)),
                def(STORE_WIDGETS.storageBar, () => addStorageBarWidget(settings)),
                def(STORE_WIDGETS.batteryStatus, () => addBatteryStatusWidget(settings, 2, 2)),
                def(STORE_WIDGETS.memoryDonut, () => addMemoryDonutWidget(settings, 4, 2)),

                // Hálózat
                def(STORE_WIDGETS.networkSpeed, () => addNetworkSpeedWidget(settings, 4, 2)),
                def(STORE_WIDGETS.pingMonitor, () => addPingWidget(settings)),

                // Hardver- és gyorskapcsolók
                def(STORE_WIDGETS.quickToggles, () => addQuickTogglesWidget(settings)),
                def(STORE_WIDGETS.powerToggles, () => addPowerTogglesWidget(settings)),
                def(STORE_WIDGETS.powerProfiles, () => addPowerProfilesWidget(settings)),
                def(STORE_WIDGETS.controlsSliders, () => addControlsSlidersWidget(settings)),
                def(STORE_WIDGETS.audioOutput, () => addAudioOutputWidget(settings)),
                def(STORE_WIDGETS.bluetoothDevices, () => addBluetoothDevicesWidget(settings)),
                
                // Fájlgyorselérés
                def(STORE_WIDGETS.downloads, () => addDownloadsWidget(settings)),
                def(STORE_WIDGETS.commandRunner, () => openAddCommandRunnerDialog(window, settings)),
            ]
        },
        {
            title: 'Focus & Productivity',
            items: [
                def(STORE_WIDGETS.pomodoroTimer, () => addPomodoroWidget(settings, 2, 2)),
                def(STORE_WIDGETS.pomodoroFocus, () => addPomodoroFocusWidget(settings, 4, 2)),
                def(STORE_WIDGETS.todoWidget, () => addTodoWidget(settings)),
                def(STORE_WIDGETS.quickNotes, () => addNotesWidget(settings, 2, 2)),
                def(STORE_WIDGETS.clipboardHistory, () => addClipboardWidget(settings, 2, 2)),
                def(STORE_WIDGETS.appLauncher, () => openAddAppLauncherDialog(window, settings)),
                def(STORE_WIDGETS.mailGoa, () => addMailGoaWidget(settings)),
                def(STORE_WIDGETS.calculator, () => addCalculatorWidget(settings)),
                def(STORE_WIDGETS.translator, () => addTranslatorWidget(settings)),
            ]
        },
        {
            title: 'Time & Calendar',
            items: [
                // Órák
                def(STORE_WIDGETS[STORE_CATEGORIES.time[0]], () => addTimeWidget(settings, 2, 2, 'digital')),
                def(STORE_WIDGETS.analogClock, () => addAnalogClockWidget(settings, 'basic', 2, 2)),
                def(STORE_WIDGETS.bezelClock, () => addBezelClockWidget(settings)),
                def(STORE_WIDGETS.worldClock, () => openAddWorldClockDialog(window, settings)),
                def(STORE_WIDGETS.worldAnalog, () => openAddWorldAnalogDialog(window, settings)),
                def(STORE_WIDGETS.binary, () => addBinaryWidget(settings)),
                def(STORE_WIDGETS.timeDual, () => openAddDualClockDialog(window, settings)),

                // Időzítők
                def(STORE_WIDGETS.stopwatch, () => addStopWatchWidget(settings)),
                def(STORE_WIDGETS.timer, () => addTimerWidget(settings)),
                def(STORE_WIDGETS.timerPreset, () => addTimerPresetWidget(settings)),
                def(STORE_WIDGETS.countdown, () => openAddCountdownDialog(window, settings)),

                // Naptárak
                def(STORE_WIDGETS.calendarWidget, () => addCalendarWidget(settings)),
                def(STORE_WIDGETS.calendarGrid, () => addCalendarGridWidget(settings)),
                def(STORE_WIDGETS.calendarWeather, () => addCalendarWeatherWidget(settings)),
                def(STORE_WIDGETS.calendarEvents, () => addCalendarEventsWidget(settings)),
            ]
        },
        {
            title: 'Personal',
            items: [
                def(STORE_WIDGETS.todayHistory, () => addTodayHistoryWidget(settings)),
                def(STORE_WIDGETS.quotesWidget, () => addQuotesWidget(settings)),
                def(STORE_WIDGETS.rssHeadlinesWidget, () => openAddRssHeadlinesDialog(window, settings)),
                def(STORE_WIDGETS.calendarTasks, () => addCalendarTasksWidget(settings)),
                def(STORE_WIDGETS.habitTracker, () => addHabitTrackerWidget(settings)),
                def(STORE_WIDGETS.moodWidget, () => addMoodWidget(settings)),
                def(STORE_WIDGETS.watermind, () => openAddWatermindDialog(window, settings)),
                def(STORE_WIDGETS.screenTimeWidget, () => addScreenTimeWidget(settings)),
                def(STORE_WIDGETS.currencyTracker, () => addCurrencyTrackerWidget(settings)),
                def(STORE_WIDGETS.cryptoWidget, () => addCryptoWidget(settings)),
                def(STORE_WIDGETS.githubWidget, () => openAddGithubDialog(window, settings)),
                def(STORE_WIDGETS.lavaLamp, () => addLavaLampWidget(settings)),
                def(STORE_WIDGETS.steamRecent, () => openAddSteamRecentDialog(window, settings)),
                def(STORE_WIDGETS.f1, () => addF1Widget(settings)),
                def(STORE_WIDGETS.mediaReminder, () => addMediaReminderWidget(settings)),
                def(STORE_WIDGETS.gFlow, () => addGFlowWidget(settings)),
            ]
        }
    ];

    let activeCategory = null;
    const filterChips = [];
    const filterRow = new Adw.WrapBox({
        child_spacing: 6,
        line_spacing: 6,
        margin_bottom: 4,
    });

    const addFilterChip = (label, categoryTitle) => {
        const chip = new Gtk.ToggleButton({
            label,
            css_classes: ['pill'],
            valign: Gtk.Align.CENTER,
        });
        chip.connect('toggled', () => {
            if (chip.get_active()) {
                for (const other of filterChips) {
                    if (other !== chip)
                        other.set_active(false);
                }
                activeCategory = categoryTitle;
                applyFilters();
            } else if (!filterChips.some(other => other.get_active())) {
                chip.set_active(true);
            }
        });
        filterChips.push(chip);
        filterRow.append(chip);
    };

    addFilterChip('All', null);
    for (const cat of categoryConfigs)
        addFilterChip(cat.title, cat.title);
    searchGroup.add(filterRow);

    // ── Kategória csoportok 3 oszlopos Gtk.Grid-del ──────────────────
    const categoryGroups = categoryConfigs.map(cat => {
        const group = new Adw.PreferencesGroup({ title: escapeMarkup(cat.title) });
        const grid = new Gtk.Grid({
            column_homogeneous: true,
            row_homogeneous: true,
            column_spacing: 10,
            row_spacing: 10,
            margin_top: 8,
            margin_bottom: 12,
            hexpand: true,
            vexpand: false,
            valign: Gtk.Align.START,
        });
        group.add(grid);
        page.add(group);
        return { title: cat.title, group, grid, items: cat.items };
    });

    // ── Szűrés és rács újratöltés ────────────────────────────────────
    function applyFilters() {
        const query = searchEntry.get_text().trim().toLowerCase();
        let totalVisible = 0;

        for (const cat of categoryGroups) {
            // Régi kártyák eltávolítása a rácsból
            let child = cat.grid.get_first_child();
            while (child) {
                const next = child.get_next_sibling();
                cat.grid.remove(child);
                child = next;
            }

            if (activeCategory && cat.title !== activeCategory) {
                cat.group.set_visible(false);
                continue;
            }

            const matched = cat.items.filter(item =>
                query.length < 2 || item.searchText.includes(query)
            );

            matched.forEach((item, index) => {
                const card = createWidgetCard(extensionPath, item.entry, item.onAdd);
                cat.grid.attach(
                    card,
                    index % MAX_CARDS_PER_ROW,
                    Math.floor(index / MAX_CARDS_PER_ROW),
                    1,
                    1
                );
            });

            // Ha 1 vagy 2 kártya van, láthatatlan helykitöltőkkel tartjuk meg a 3 oszlopos arányt
            for (let i = matched.length; i < MAX_CARDS_PER_ROW; i++) {
                cat.grid.attach(new Gtk.Box({ hexpand: true }), i, 0, 1, 1);
            }

            cat.group.set_visible(matched.length > 0);
            totalVisible += matched.length;
        }

        noResultsLabel.set_visible(totalVisible === 0);
    }

    searchEntry.connect('search-changed', () => applyFilters());
    filterChips[0].set_active(true);
    applyFilters();

    return page;
}