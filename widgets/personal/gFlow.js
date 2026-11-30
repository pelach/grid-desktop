import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import {
    resolveWidgetForegroundColor,
    resolveExplicitFontFamily,
    cssColorToRgba,
    isDarkBackgroundColor,
    resolveWidgetBackgroundColor,
} from '../../utils/widgetUtils.js';
import { createWidgetContainer, registerWidgetCleanup, attachResponsiveScaler } from '../../shell/widgetUIUtils.js';
import { Spinner } from 'resource:///org/gnome/shell/ui/animation.js';

const BASE_WIDTH = 400;
const BASE_HEIGHT = 200;

const FLOWS_DIR_PATH = GLib.build_filenamev([GLib.get_home_dir(), '.config', 'g-flow']);
const FLOWS_FILE_PATH = GLib.build_filenamev([FLOWS_DIR_PATH, 'flows.json']);

function loadWidgetFlows() {
    try {
        const file = Gio.File.new_for_path(FLOWS_FILE_PATH);
        if (!file.query_exists(null)) {
            return [];
        }
        const [ok, bytes] = file.load_contents(null);
        if (!ok) return [];
        const decoder = new TextDecoder('utf-8');
        const parsed = JSON.parse(decoder.decode(bytes));
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(f => f && f.show_in_widget === true && f.enabled !== false);
    } catch (e) {
        logError(e, 'G-Flow widget: failed to read flows.json');
        return [];
    }
}

export function createGFlowNode(config, width, height, xPosition, yPosition) {
    const fontFamily = resolveExplicitFontFamily(config);
    const fontCss = fontFamily ? `font-family: ${fontFamily}; ` : '';
    const textColor = resolveWidgetForegroundColor(config);
    const container = createWidgetContainer(config, width, height, xPosition, yPosition);

    let scale = Math.max(0.65, Math.min(width / BASE_WIDTH, height / BASE_HEIGHT));
    const isDarkSurface = isDarkBackgroundColor(resolveWidgetBackgroundColor(config));
    const isTileMode = (config.layoutMode || 'tiles') === 'tiles';

    let isDisposed = false;
    const cancellable = new Gio.Cancellable();
    const resetTimers = new Set();
    let reloadDebounceId = null;

    const mainLayout = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });
    container.add_child(mainLayout);

    // ── 1. Fejléc ──
    const headerBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.START,
    });
    const headerIcon = new St.Icon({
        icon_name: 'io.github.pelach.GFlow-symbolic',
        fallback_icon_name: 'media-playlist-repeat-symbolic',
        style: `color: ${textColor};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const headerLabel = new St.Label({
        text: config.customTitle || 'G-Flow',
        y_align: Clutter.ActorAlign.CENTER,
        style: `${fontCss}color: ${textColor}; font-weight: bold; opacity: 0.9;`,
    });
    headerLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    headerBox.add_child(headerIcon);
    headerBox.add_child(headerLabel);
    mainLayout.add_child(headerBox);

    // ── 2. Görgethető tartalom ──
    const scrollView = new St.ScrollView({
        x_expand: true,
        y_expand: true,
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
    });
    mainLayout.add_child(scrollView);

    const listContainer = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.START,
    });
    scrollView.add_child(listContainer);

    let rowActors = [];
    let tileActors = [];
    let tileRowBoxes = [];

    const setStatusText = (label, text, color = textColor, opacity = 0.7) => {
        if (!label) return;
        const outFontSize = Math.max(10, Math.round(11 * scale));
        const marginLeft = Math.round(10 * scale);
        label.set_text(text);
        label.style = `font-family: monospace; color: ${color}; font-size: ${outFontSize}px; opacity: ${opacity}; margin-left: ${marginLeft}px;`;
    };

    const runGFlow = (flowItem, { runBtn, btnIcon, spinner, statusLabel, defaultIconName, iconColor }) => {
        const slug = flowItem.slug || flowItem.name;
        if (!slug) return;

        runBtn.set_reactive(false);
        btnIcon.hide();
        spinner.show();
        if (typeof spinner.play === 'function') spinner.play();
        else if (typeof spinner.start === 'function') spinner.start();
        setStatusText(statusLabel, 'Running...', textColor, 0.75);

        const scheduleIconReset = () => {
            const tid = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                resetTimers.delete(tid);
                if (!isDisposed && btnIcon) {
                    btnIcon.set_icon_name(defaultIconName);
                    btnIcon.style = `color: ${iconColor}; margin-right: 6px;`;
                }
                return GLib.SOURCE_REMOVE;
            });
            resetTimers.add(tid);
        };

        try {
            const proc = new Gio.Subprocess({
                argv: ['flow', slug],
                flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
            });
            proc.init(cancellable);

            proc.communicate_utf8_async(null, cancellable, (p, res) => {
                if (isDisposed) return;

                if (typeof spinner.stop === 'function') spinner.stop();
                spinner.hide();
                btnIcon.show();
                runBtn.set_reactive(true);

                try {
                    const [, , stderr] = p.communicate_utf8_finish(res);
                    if (p.get_successful()) {
                        btnIcon.set_icon_name('emblem-ok-symbolic');
                        btnIcon.style = `color: ${isTileMode ? iconColor : '#33d17a'}; margin-right: 6px;`;
                        setStatusText(statusLabel, 'Done', textColor, 0.85);
                    } else {
                        btnIcon.set_icon_name('dialog-warning-symbolic');
                        btnIcon.style = `color: ${isTileMode ? iconColor : '#e01b24'}; margin-right: 6px;`;
                        const errLine = (stderr || '').trim().split('\n').filter(Boolean).pop() || 'Failed';
                        setStatusText(statusLabel, errLine, '#e01b24', 0.9);
                    }
                    scheduleIconReset();
                } catch (err) {
                    btnIcon.set_icon_name('dialog-warning-symbolic');
                    btnIcon.style = `color: ${isTileMode ? iconColor : '#e01b24'}; margin-right: 6px;`;
                    setStatusText(statusLabel, err.message, '#e01b24', 0.9);
                    scheduleIconReset();
                }
            });
        } catch (err) {
            if (typeof spinner.stop === 'function') spinner.stop();
            spinner.hide();
            btnIcon.show();
            runBtn.set_reactive(true);
            setStatusText(statusLabel, `Error: ${err.message}`, '#e01b24', 0.9);
        }
    };

    function applyScale(newScale) {
        scale = newScale;
        const iconSize = Math.round(16 * scale);
        const titleFontSize = Math.max(11, Math.round(13 * scale));
        const btnFontSize = Math.max(10, Math.round(12 * scale));
        const outFontSize = Math.max(10, Math.round(11 * scale));
        const cardRadius = Math.max(6, Math.round(8 * scale));
        const gap = Math.round(6 * scale);

        mainLayout.style = `padding: ${Math.max(8, Math.round(10 * scale))}px;`;
        headerBox.style = `margin-bottom: ${Math.round(8 * scale)}px;`;
        headerIcon.icon_size = iconSize;
        headerIcon.style = `color: ${textColor}; margin-right: 6px;`;
        headerLabel.style = `${fontCss}color: ${textColor}; font-size: ${titleFontSize}px; font-weight: bold; opacity: 0.9;`;

        listContainer.style = `spacing: ${gap}px;`;

        if (isTileMode) {
            const tileRadius = Math.max(8, Math.round(12 * scale));
            const tilePadV = Math.max(8, Math.round(11 * scale));
            const tilePadH = Math.max(8, Math.round(10 * scale));

            tileRowBoxes.forEach((rowBox) => {
                rowBox.style = `spacing: ${gap}px;`;
            });

            tileActors.forEach(({ tileBtn, btnIcon, btnLabel, rawColor, tileFg }) => {
                const bgRgba = cssColorToRgba(rawColor, 0.88);
                const borderRgba = cssColorToRgba(tileFg, 0.14);
                tileBtn.style = `background-color: ${bgRgba}; border: 1px solid ${borderRgba}; border-radius: ${tileRadius}px; padding: ${tilePadV}px ${tilePadH}px;`;
                btnIcon.icon_size = Math.round(16 * scale);
                btnIcon.style = `color: ${tileFg}; margin-right: 6px;`;
                btnLabel.style = `${fontCss}color: ${tileFg}; font-size: ${btnFontSize}px; font-weight: bold;`;
            });
        } else {
            const maxBtnWidth = Math.round(170 * scale);

            rowActors.forEach(({ card, runBtn, btnIcon, btnLabel, statusLabel, cardBg, cardBorderColor }) => {
                runBtn.style = `max-width: ${maxBtnWidth}px; padding: 4px 8px;`;
                card.style = `background-color: ${cardBg}; border: 1px solid ${cardBorderColor}; border-radius: ${cardRadius}px; padding: ${Math.round(4 * scale)}px ${Math.round(6 * scale)}px;`;
                btnIcon.icon_size = Math.round(14 * scale);
                btnLabel.style = `${fontCss}color: ${textColor}; font-size: ${btnFontSize}px; font-weight: bold;`;
                statusLabel.style = `font-family: monospace; color: ${textColor}; font-size: ${outFontSize}px; opacity: 0.65; margin-left: ${Math.round(10 * scale)}px;`;
            });
        }
    }

    function rebuildContent() {
        if (isDisposed) return;

        listContainer.destroy_all_children();
        rowActors = [];
        tileActors = [];
        tileRowBoxes = [];

        const flows = loadWidgetFlows();

        if (flows.length === 0) {
            const emptyLabel = new St.Label({
                text: 'No flows pinned.\nEnable "Show in Desktop Widget" in G-Flow.',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                style: `${fontCss}color: ${textColor}; opacity: 0.6; font-size: ${Math.max(10, Math.round(11 * scale))}px;`,
            });
            emptyLabel.clutter_text.set_line_wrap(true);
            emptyLabel.clutter_text.set_line_alignment(Pango.Alignment.CENTER);
            listContainer.add_child(emptyLabel);
            applyScale(scale);
            return;
        }

        if (isTileMode) {
            for (let i = 0; i < flows.length; i += 2) {
                const rowBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    x_expand: true,
                });
                rowBox.layout_manager.homogeneous = true;
                tileRowBoxes.push(rowBox);

                const pair = flows.slice(i, i + 2);
                pair.forEach((flowItem) => {
                    const rawColor = flowItem.color || '#3584e4';
                    const tileFg = isDarkBackgroundColor(rawColor) ? '#ffffff' : '#111111';
                    const defaultIconName = flowItem.icon || 'system-run-symbolic';

                    const tileBtn = new St.Button({
                        reactive: true,
                        can_focus: true,
                        track_hover: true,
                        x_expand: true,
                        y_align: Clutter.ActorAlign.CENTER,
                    });

                    const btnContent = new St.BoxLayout({
                        orientation: Clutter.Orientation.HORIZONTAL,
                        x_align: Clutter.ActorAlign.CENTER,
                        y_align: Clutter.ActorAlign.CENTER,
                        x_expand: true,
                    });

                    const btnIcon = new St.Icon({
                        icon_name: defaultIconName,
                        style: `color: ${tileFg}; margin-right: 6px;`,
                        y_align: Clutter.ActorAlign.CENTER,
                    });

                    const btnLabel = new St.Label({
                        text: flowItem.name || 'Flow',
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    btnLabel.clutter_text.set_line_wrap(false);
                    btnLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);

                    const spinner = new Spinner(16);
                    spinner.y_align = Clutter.ActorAlign.CENTER;
                    spinner.hide();

                    btnContent.add_child(btnIcon);
                    btnContent.add_child(spinner);
                    btnContent.add_child(btnLabel);
                    tileBtn.set_child(btnContent);

                    tileBtn.connect('clicked', () => {
                        runGFlow(flowItem, {
                            runBtn: tileBtn,
                            btnIcon,
                            spinner,
                            statusLabel: null,
                            defaultIconName,
                            iconColor: tileFg,
                        });
                    });

                    tileActors.push({
                        tileBtn,
                        btnIcon,
                        btnLabel,
                        rawColor,
                        tileFg,
                    });

                    rowBox.add_child(tileBtn);
                });

                listContainer.add_child(rowBox);
            }
        } else {
            flows.forEach((flowItem) => {
                const rawColor = flowItem.color || '#3584e4';
                const cardBg = cssColorToRgba(rawColor, isDarkSurface ? 0.18 : 0.14);
                const cardBorderColor = cssColorToRgba(rawColor, isDarkSurface ? 0.36 : 0.28);
                const defaultIconName = flowItem.icon || 'system-run-symbolic';

                const rowCard = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    x_expand: true,
                    y_align: Clutter.ActorAlign.CENTER,
                    style: `background-color: ${cardBg}; border: 1px solid ${cardBorderColor}; border-radius: 8px;`,
                });

                const runBtn = new St.Button({
                    style_class: 'button',
                    reactive: true,
                    can_focus: true,
                    track_hover: true,
                    x_align: Clutter.ActorAlign.START,
                    y_align: Clutter.ActorAlign.CENTER,
                    style: 'padding: 4px 8px;',
                });

                const btnBox = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    x_align: Clutter.ActorAlign.START,
                    y_align: Clutter.ActorAlign.CENTER,
                });

                const btnIcon = new St.Icon({
                    icon_name: defaultIconName,
                    style: `color: ${textColor}; margin-right: 6px;`,
                    y_align: Clutter.ActorAlign.CENTER,
                });

                const btnLabel = new St.Label({
                    text: flowItem.name || 'Flow',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                btnLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);

                const spinner = new Spinner(16);
                spinner.y_align = Clutter.ActorAlign.CENTER;
                spinner.hide();

                btnBox.add_child(btnIcon);
                btnBox.add_child(spinner);
                btnBox.add_child(btnLabel);
                runBtn.set_child(btnBox);
                rowCard.add_child(runBtn);

                const subText = flowItem.category ? `[${flowItem.category}]` : `flow ${flowItem.slug}`;
                const statusLabel = new St.Label({
                    text: subText,
                    x_expand: true,
                    y_align: Clutter.ActorAlign.CENTER,
                    style: `font-family: monospace; color: ${textColor}; opacity: 0.6; margin-left: 12px;`,
                });
                statusLabel.clutter_text.set_ellipsize(Pango.EllipsizeMode.END);
                rowCard.add_child(statusLabel);

                runBtn.connect('clicked', () => {
                    runGFlow(flowItem, {
                        runBtn,
                        btnIcon,
                        spinner,
                        statusLabel,
                        defaultIconName,
                        iconColor: textColor,
                    });
                });

                rowActors.push({
                    card: rowCard,
                    runBtn,
                    btnIcon,
                    btnLabel,
                    statusLabel,
                    cardBg,
                    cardBorderColor,
                });

                listContainer.add_child(rowCard);
            });
        }

        applyScale(scale);
    }

    // ── 3. Élő fájlfigyelő a ~/.config/g-flow/flows.json-ra ──
    let fileMonitor = null;
    try {
        const dirFile = Gio.File.new_for_path(FLOWS_DIR_PATH);
        if (!dirFile.query_exists(null)) {
            dirFile.make_directory_with_parents(null);
        }
        fileMonitor = dirFile.monitor_directory(Gio.FileMonitorFlags.NONE, null);
        fileMonitor.connect('changed', (_mon, file, _other, eventType) => {
            if (isDisposed) return;
            const changedName = file ? file.get_basename() : '';
            if (changedName !== 'flows.json') return;
            if (
                eventType === Gio.FileMonitorEvent.CHANGES_DONE_HINT ||
                eventType === Gio.FileMonitorEvent.CREATED ||
                eventType === Gio.FileMonitorEvent.DELETED ||
                eventType === Gio.FileMonitorEvent.MOVED_IN
            ) {
                if (reloadDebounceId !== null) {
                    GLib.source_remove(reloadDebounceId);
                }
                reloadDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                    reloadDebounceId = null;
                    rebuildContent();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
    } catch (e) {
        logError(e, 'G-Flow widget: monitor_directory error');
    }

    rebuildContent();

    attachResponsiveScaler(container, BASE_WIDTH, BASE_HEIGHT, (_ratio, w, h) => {
        applyScale(Math.max(0.65, Math.min(w / BASE_WIDTH, h / BASE_HEIGHT)));
    });

    registerWidgetCleanup(container, () => {
        isDisposed = true;
        cancellable.cancel();
        if (fileMonitor) {
            fileMonitor.cancel();
            fileMonitor = null;
        }
        if (reloadDebounceId !== null) {
            GLib.source_remove(reloadDebounceId);
            reloadDebounceId = null;
        }
        for (const tid of resetTimers) {
            GLib.Source.remove(tid);
        }
        resetTimers.clear();
    });

    return container;
}