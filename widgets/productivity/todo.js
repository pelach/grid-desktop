import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import {
    parseCssColor,
    resolveExplicitFontFamily,
    resolveWidgetForegroundColor,
    resolveWidgetBackgroundColor,
    cssColorToRgba,
    isDarkBackgroundColor,
    getGridDesktopDataDir,
    loadJsonFromFileAsync,
    saveJsonToFile,
    saveJsonToFileSync,
} from '../../utils/widgetUtils.js';
import {
    createWidgetContainer,
    registerWidgetCleanup,
    attachResponsiveScaler,
    attachButtonFeedback,
} from '../../shell/widgetUIUtils.js';
import { isActorDestroyed } from '../../utils/actorLifecycle.js';
import { GoogleTasksProvider } from '../../utils/googleTasksProvider.js';

const BASE_CONTAINER_WIDTH = 200;
const BASE_CONTAINER_HEIGHT = 200;
const PANEL_ANIMATION_MS = 220;
const LOCAL_SOURCE_ID = 'local';

const DEFAULT_TASKS = [
    { text: 'Workout', done: true },
    { text: 'Study', done: false },
    { text: 'Eyedrops', done: true },
];

export function createTodoNode(config, width, height, xPosition, yPosition) {
    const fontFamily = resolveExplicitFontFamily(config);
    const fontCss = fontFamily ? `font-family: ${fontFamily}; ` : '';
    const textColor = resolveWidgetForegroundColor(config);
    const surfaceBackground = resolveWidgetBackgroundColor(config);
    const isDarkSurface = isDarkBackgroundColor(surfaceBackground);
    const surfaceCard = cssColorToRgba(textColor, isDarkSurface ? 0.07 : 0.05);
    const surfaceHighlight = cssColorToRgba(textColor, isDarkSurface ? 0.14 : 0.10);
    const containerRadius = Number.isFinite(config.cornerRadius) ? config.cornerRadius : 16;

    const container = createWidgetContainer(config, width, height, xPosition, yPosition);

    const textBytes = parseCssColor(textColor);
    const textRgb = () => `${Math.round(textBytes.r * 255)},${Math.round(textBytes.g * 255)},${Math.round(textBytes.b * 255)}`;

    const dataDir = getGridDesktopDataDir('todos');
    const filePath = GLib.build_filenamev([dataDir, `todo-${config.id || 'default'}.json`]);

    const googleProvider = new GoogleTasksProvider();

    let scale = Math.max(0.65, Math.min(width / BASE_CONTAINER_WIDTH, height / BASE_CONTAINER_HEIGHT));
    let tasksLoaded = false;
    let panelOpen = false;

    const state = {
        isAdding: false,
        activeListId: LOCAL_SOURCE_ID,      // 'local' vagy Google TaskList ID
        activeListTitle: 'To-Do',
        localTasks: DEFAULT_TASKS.map(t => ({ ...t })),
        googleLists: [],                    // [{ id, title }]
        googleCache: {},                    // { [listId]: [{ id, text, done }] }
    };

    function getActiveTasks() {
        if (state.activeListId === LOCAL_SOURCE_ID) {
            return state.localTasks;
        }
        return state.googleCache[state.activeListId] || [];
    }

    function setActiveTasks(newTasks) {
        if (state.activeListId === LOCAL_SOURCE_ID) {
            state.localTasks = newTasks;
        } else {
            state.googleCache[state.activeListId] = newTasks;
        }
    }

    function persistState(sync = false) {
        const payload = {
            activeListId: state.activeListId,
            activeListTitle: state.activeListTitle,
            tasks: state.localTasks,
            googleCache: state.googleCache,
        };
        if (sync)
            saveJsonToFileSync(filePath, payload);
        else
            saveJsonToFile(filePath, payload);
    }

    function updateHeaderTitle() {
        if (state.activeListId === LOCAL_SOURCE_ID) {
            titleLabel.set_text('To-Do');
        } else {
            const found = state.googleLists.find(l => l.id === state.activeListId);
            const label = found ? found.title : (state.activeListTitle || 'Google Tasks');
            state.activeListTitle = label;
            titleLabel.set_text(label);
        }
    }

    // ── 1. RÉTEG: FŐ FELADATLISTA NÉZET ──────────────────────────────
    const mainBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });
    container.add_child(mainBox);

    const headerRow = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        y_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
    });
    mainBox.add_child(headerRow);

    const headerIcon = new St.Icon({
        icon_name: 'checkbox-checked-symbolic',
        style: `color: ${textColor};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
    headerRow.add_child(headerIcon);

    const titleLabel = new St.Label({
        text: 'To-Do',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    headerRow.add_child(titleLabel);

    // Listaválasztó gomb a + gombtól balra
    const listPickerIcon = new St.Icon({
        icon_name: 'pan-down-symbolic',
        style: `color: ${textColor};`,
    });
    const listPickerButton = new St.Button({
        reactive: true,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: listPickerIcon,
    });
    attachButtonFeedback(listPickerButton);
    headerRow.add_child(listPickerButton);

    const addButton = new St.Button({
        reactive: true,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Icon({ icon_name: 'list-add-symbolic' }),
    });
    attachButtonFeedback(addButton);
    headerRow.add_child(addButton);

    // ── INLINE HOZZÁADÁS SOR ──
    const inlineInputBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        y_align: Clutter.ActorAlign.CENTER,
        visible: false,
    });
    mainBox.add_child(inlineInputBox);

    const entry = new St.Entry({
        hint_text: 'New task…',
        can_focus: true,
        x_expand: true,
    });
    inlineInputBox.add_child(entry);

    const saveAddBtn = new St.Button({
        reactive: true,
        can_focus: true,
        child: new St.Icon({ icon_name: 'emblem-ok-symbolic' }),
    });
    attachButtonFeedback(saveAddBtn);
    inlineInputBox.add_child(saveAddBtn);

    const cancelAddBtn = new St.Button({
        reactive: true,
        can_focus: true,
        child: new St.Icon({ icon_name: 'window-close-symbolic' }),
    });
    attachButtonFeedback(cancelAddBtn);
    inlineInputBox.add_child(cancelAddBtn);

    // ── GÖRGETHETŐ FELADATLISTA ──
    const listScroll = new St.ScrollView({
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
        overlay_scrollbars: false,
        x_expand: true,
        y_expand: true,
    });
    const listContainer = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
    listScroll.add_child(listContainer);
    mainBox.add_child(listScroll);

    // ── GOOGLE SZINKRONIZÁCIÓ ──────────────────────────────────────────
    async function refreshGoogleListsAndActiveTasks() {
        try {
            const lists = await googleProvider.fetchTaskLists();
            if (isActorDestroyed(container)) return;

            state.googleLists = lists;
            if (panelOpen) renderSourcePanel();

            // Ha korábban Google lista volt kiválasztva, frissítjük annak a feladatait
            if (state.activeListId !== LOCAL_SOURCE_ID) {
                const stillExists = lists.some(l => l.id === state.activeListId);
                if (!stillExists && lists.length === 0) {
                    // Nincs már GOA fiók -> visszaesünk a helyi JSON-re
                    state.activeListId = LOCAL_SOURCE_ID;
                    updateHeaderTitle();
                    renderRows();
                    persistState(false);
                    return;
                }
                updateHeaderTitle();
                await syncActiveGoogleList();
            }
        } catch (_e) {
            // Offline vagy GOA hiba esetén marad a lokális cache / JSON
        }
    }

    async function syncActiveGoogleList() {
        const targetListId = state.activeListId;
        if (targetListId === LOCAL_SOURCE_ID) return;

        try {
            const remoteTasks = await googleProvider.fetchTasks(targetListId);
            if (isActorDestroyed(container) || remoteTasks === null) return;

            state.googleCache[targetListId] = remoteTasks;
            persistState(false);

            if (state.activeListId === targetListId) {
                renderRows();
            }
        } catch (_e) {
            // Hiba esetén a lokális cache marad látható
        }
    }

    // ── FELADAT MŰVELETEK (CSAK AZ AKTÍV LISTÁRA) ─────────────────────
    async function triggerAdd() {
        const text = entry.get_text().trim();
        entry.set_text('');
        state.isAdding = false;
        inlineInputBox.visible = false;
        if (global.stage.get_key_focus() === entry) {
            global.stage.set_key_focus(null);
        }

        if (text.length === 0) return;

        const targetListId = state.activeListId;

        if (targetListId === LOCAL_SOURCE_ID) {
            state.localTasks.push({ text, done: false });
            persistState(false);
            renderRows();
        } else {
            // Optimista hozzáadás helyi cache-be, majd Google API POST
            const tempItem = { id: null, text, done: false };
            const current = getActiveTasks();
            current.unshift(tempItem);
            setActiveTasks(current);
            renderRows();

            try {
                const created = await googleProvider.addTask(targetListId, text);
                if (isActorDestroyed(container)) return;
                if (created) {
                    tempItem.id = created.id;
                    tempItem.text = created.text;
                    persistState(false);
                }
            } catch (_e) {
                // Hálózati hiba esetén újra szinkronizáljuk a listát
                await syncActiveGoogleList();
            }
        }
    }

    addButton.connect('clicked', () => {
        state.isAdding = !state.isAdding;
        inlineInputBox.visible = state.isAdding;
        if (state.isAdding) entry.grab_key_focus();
    });

    saveAddBtn.connect('clicked', triggerAdd);
    entry.clutter_text.connect('activate', triggerAdd);

    cancelAddBtn.connect('clicked', () => {
        state.isAdding = false;
        inlineInputBox.visible = false;
        entry.set_text('');
        if (global.stage.get_key_focus() === entry) {
            global.stage.set_key_focus(null);
        }
    });

    entry.clutter_text.connect('key-press-event', (_actor, event) => {
        const symbol = event.get_key_symbol();
        if (symbol === Clutter.KEY_Escape) {
            state.isAdding = false;
            inlineInputBox.visible = false;
            entry.set_text('');
            global.stage.set_key_focus(null);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    });

    function renderRows() {
        if (isActorDestroyed(container)) return;
        listContainer.destroy_all_children();

        const tasks = getActiveTasks();
        const cardPadding = Math.max(5, Math.round(6 * scale));
        const cardRadius = Math.max(6, Math.round(9 * scale));
        const rowGap = Math.max(4, Math.round(5 * scale));
        const rightScrollGap = Math.max(6, Math.round(8 * scale));
        const itemFontSize = Math.max(11, Math.round(13 * scale));
        const checkSize = Math.max(15, Math.round(16 * scale));

        if (tasks.length === 0) {
            const emptyLabel = new St.Label({
                text: 'No tasks yet',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style: `${fontCss}font-size: ${itemFontSize}px; color: ${textColor}; opacity: 0.5; margin-top: ${Math.round(20 * scale)}px;`,
            });
            listContainer.add_child(emptyLabel);
            return;
        }

        tasks.forEach((task, idx) => {
            const cardBg = task.done ? `rgba(${textRgb()}, 0.04)` : `rgba(${textRgb()}, 0.08)`;
            const borderCol = task.done ? `rgba(${textRgb()}, 0.06)` : `rgba(${textRgb()}, 0.16)`;

            const row = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
                style: `background-color: ${cardBg}; `
                     + `border: 1px solid ${borderCol}; `
                     + `padding: ${cardPadding}px; `
                     + `border-radius: ${cardRadius}px; `
                     + `margin-bottom: ${rowGap}px; `
                     + `margin-right: ${rightScrollGap}px;`,
            });

            const checkBtn = new St.Button({
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
                style: `width: ${checkSize}px; height: ${checkSize}px; `
                     + `border-radius: 9999px; `
                     + `background-color: transparent; `
                     + `border: 1.5px solid rgba(${textRgb()}, ${task.done ? '0.35' : '0.65'}); `
                     + `margin-right: ${Math.round(8 * scale)}px;`,
            });

            if (task.done) {
                checkBtn.set_child(new St.Icon({
                    icon_name: 'emblem-ok-symbolic',
                    icon_size: Math.max(9, Math.round(10 * scale)),
                    style: `color: ${textColor}; opacity: 0.6;`,
                }));
            }

            checkBtn.connect('clicked', async () => {
                if (isActorDestroyed(container)) return;
                const targetListId = state.activeListId;
                task.done = !task.done;
                persistState(false);
                renderRows();

                if (targetListId !== LOCAL_SOURCE_ID && task.id) {
                    try {
                        await googleProvider.toggleTask(targetListId, task.id, task.done);
                    } catch (_e) {
                        await syncActiveGoogleList();
                    }
                }
            });
            attachButtonFeedback(checkBtn);
            row.add_child(checkBtn);

            const escapedText = GLib.markup_escape_text(task.text || '', -1);
            const textMarkup = task.done ? `<s>${escapedText}</s>` : escapedText;

            const textLabel = new St.Label({
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
                style: `${fontCss}font-size: ${itemFontSize}px; `
                     + `color: ${textColor}; opacity: ${task.done ? 0.45 : 0.95}; `
                     + `font-weight: ${task.done ? 'normal' : '500'};`,
            });
            textLabel.clutter_text.use_markup = true;
            textLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            textLabel.clutter_text.set_markup(textMarkup);
            row.add_child(textLabel);

            const deleteBtn = new St.Button({
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
                style: `padding: 2px; border-radius: 9999px; opacity: 0.4;`,
                child: new St.Icon({
                    icon_name: 'window-close-symbolic',
                    icon_size: Math.max(11, Math.round(12 * scale)),
                }),
            });
            deleteBtn.connect('clicked', async () => {
                if (isActorDestroyed(container)) return;
                const targetListId = state.activeListId;
                const removedId = task.id;
                tasks.splice(idx, 1);
                persistState(false);
                renderRows();

                if (targetListId !== LOCAL_SOURCE_ID && removedId) {
                    try {
                        await googleProvider.deleteTask(targetListId, removedId);
                    } catch (_e) {
                        await syncActiveGoogleList();
                    }
                }
            });
            attachButtonFeedback(deleteBtn);
            row.add_child(deleteBtn);

            listContainer.add_child(row);
        });
    }

    // ── 2. RÉTEG: BECSÚSZÓ LISTAVÁLASZTÓ PANEL (NOTES MINTÁRA) ──────────
    const menuPanel = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
        reactive: false,
    });
    menuPanel.translation_x = width;

    const panelHeader = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const panelTitleLabel = new St.Label({
        text: 'Task Lists',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const refreshListsIcon = new St.Icon({ icon_name: 'view-refresh-symbolic' });
    const refreshListsButton = new St.Button({
        child: refreshListsIcon,
        can_focus: true,
        reactive: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const closePanelIcon = new St.Icon({ icon_name: 'window-close-symbolic' });
    const closePanelButton = new St.Button({
        child: closePanelIcon,
        can_focus: true,
        reactive: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    attachButtonFeedback(refreshListsButton);
    attachButtonFeedback(closePanelButton);

    panelHeader.add_child(panelTitleLabel);
    panelHeader.add_child(refreshListsButton);
    panelHeader.add_child(closePanelButton);

    const sourceListScroll = new St.ScrollView({
        x_expand: true,
        y_expand: true,
        reactive: true,
        clip_to_allocation: true,
    });
    sourceListScroll.set_policy(St.PolicyType.NEVER, St.PolicyType.EXTERNAL);

    const sourceListBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: false,
        reactive: true,
    });
    sourceListScroll.set_child(sourceListBox);

    menuPanel.add_child(panelHeader);
    menuPanel.add_child(sourceListScroll);
    container.add_child(menuPanel);

    function openPanel() {
        if (panelOpen) return;
        panelOpen = true;
        renderSourcePanel();
        refreshGoogleListsAndActiveTasks();

        const targetW = container.get_width() || width;
        menuPanel.translation_x = targetW;
        menuPanel.reactive = true;
        mainBox.visible = false;
        menuPanel.ease({
            translation_x: 0,
            duration: PANEL_ANIMATION_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    function closePanel() {
        if (!panelOpen) return;
        panelOpen = false;
        menuPanel.reactive = false;
        const targetW = container.get_width() || width;
        menuPanel.ease({
            translation_x: targetW,
            duration: PANEL_ANIMATION_MS,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (!panelOpen && !isActorDestroyed(container)) {
                    mainBox.visible = true;
                }
            },
        });
    }

    function selectSource(listId, title) {
        state.activeListId = listId;
        state.activeListTitle = title;
        updateHeaderTitle();
        renderRows();
        persistState(false);
        closePanel();

        if (listId !== LOCAL_SOURCE_ID) {
            syncActiveGoogleList();
        }
    }

    function buildSourceRow(id, title, subtitle, iconName) {
        const isActive = state.activeListId === id;
        const padV = Math.max(6, Math.round(8 * scale));
        const padH = Math.max(8, Math.round(10 * scale));
        const radius = Math.max(8, Math.round(11 * scale));
        const gap = Math.max(6, Math.round(8 * scale));

        const idleBg = isActive ? 'rgba(53, 132, 228, 0.24)' : surfaceCard;
        const hoverBg = isActive ? 'rgba(53, 132, 228, 0.34)' : surfaceHighlight;
        const normalStyle = `padding: ${padV}px ${padH}px; border-radius: ${radius}px; background-color: ${idleBg};`;
        const hoverStyle = `padding: ${padV}px ${padH}px; border-radius: ${radius}px; background-color: ${hoverBg};`;

        const rowButton = new St.Button({
            reactive: true,
            can_focus: true,
            x_expand: true,
            style: normalStyle,
        });

        const row = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: `spacing: ${gap}px;`,
        });
        rowButton.set_child(row);

        rowButton.connect('enter-event', () => {
            rowButton.style = hoverStyle;
            return Clutter.EVENT_PROPAGATE;
        });
        rowButton.connect('leave-event', () => {
            rowButton.style = normalStyle;
            return Clutter.EVENT_PROPAGATE;
        });

        row.add_child(new St.Icon({
            icon_name: iconName,
            icon_size: Math.max(13, Math.round(15 * scale)),
            style: `color: ${textColor}; opacity: 0.85;`,
        }));

        const textCol = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const rowTitle = new St.Label({
            text: title,
            x_expand: true,
            style: `${fontCss}color: ${textColor}; font-size: ${Math.max(11, Math.round(12 * scale))}px; font-weight: bold;`,
        });
        rowTitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        textCol.add_child(rowTitle);

        if (subtitle) {
            const subLabel = new St.Label({
                text: subtitle,
                x_expand: true,
                style: `${fontCss}color: ${textColor}; font-size: ${Math.max(9, Math.round(10 * scale))}px; opacity: 0.55;`,
            });
            subLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            textCol.add_child(subLabel);
        }

        row.add_child(textCol);

        if (isActive) {
            row.add_child(new St.Icon({
                icon_name: 'emblem-ok-symbolic',
                icon_size: Math.max(12, Math.round(13 * scale)),
                style: `color: ${textColor}; opacity: 0.9;`,
            }));
        }

        rowButton.connect('clicked', () => selectSource(id, title));
        return rowButton;
    }

    function renderSourcePanel() {
        if (isActorDestroyed(container)) return;
        sourceListBox.destroy_all_children();

        const metaSize = Math.max(9, Math.round(10 * scale));
        const sectionStyle = `${fontCss}color: ${textColor}; font-size: ${metaSize}px; font-weight: bold; letter-spacing: 1px; opacity: 0.55; margin-top: ${Math.round(4 * scale)}px;`;

        sourceListBox.add_child(new St.Label({ text: 'DEFAULT', style: sectionStyle }));
        sourceListBox.add_child(buildSourceRow(
            LOCAL_SOURCE_ID,
            'To-Do (Local)',
            `${state.localTasks.length} tasks • JSON`,
            'drive-harddisk-symbolic'
        ));

        if (state.googleLists.length > 0) {
            sourceListBox.add_child(new St.Label({ text: 'GOOGLE TASKS', style: sectionStyle }));
            for (const list of state.googleLists) {
                const cachedCount = Array.isArray(state.googleCache[list.id])
                    ? `${state.googleCache[list.id].length} cached`
                    : 'Online account';
                sourceListBox.add_child(buildSourceRow(
                    list.id,
                    list.title,
                    cachedCount,
                    'web-browser-symbolic'
                ));
            }
        }
    }

    listPickerButton.connect('clicked', openPanel);
    refreshListsButton.connect('clicked', () => refreshGoogleListsAndActiveTasks());
    closePanelButton.connect('clicked', closePanel);

    // ── MÉRETEZÉS ÉS ÉLETCIKLUS ───────────────────────────────────────
    function applyScale(newScale) {
        scale = newScale;
        const pad = Math.max(8, Math.round(10 * scale));
        const titleFontSize = Math.max(11, Math.round(13 * scale));
        const iconSize = Math.round(16 * scale);
        const actionBtnPad = Math.max(3, Math.round(4 * scale));
        const actionIconSize = Math.max(12, Math.round(13 * scale));

        mainBox.style = `padding: ${pad}px;`;

        headerRow.style = `margin-bottom: ${Math.round(6 * scale)}px; spacing: ${Math.max(4, Math.round(5 * scale))}px;`;
        headerIcon.icon_size = iconSize;
        headerIcon.style = `color: ${textColor};`;

        titleLabel.style = `${fontCss}font-size: ${titleFontSize}px; font-weight: bold; color: ${textColor}; opacity: 0.9;`;

        listPickerButton.style = `border-radius: 9999px; background-color: rgba(${textRgb()}, 0.10); padding: ${actionBtnPad}px;`;
        listPickerIcon.icon_size = actionIconSize;

        addButton.style = `border-radius: 9999px; background-color: rgba(${textRgb()}, 0.12); padding: ${actionBtnPad}px;`;
        if (addButton.child) addButton.child.icon_size = actionIconSize;

        inlineInputBox.style = `spacing: ${Math.round(6 * scale)}px; margin-bottom: ${Math.round(6 * scale)}px;`;
        entry.style = `${fontCss}font-size: ${Math.max(10, Math.round(12 * scale))}px; padding: 4px 8px; border-radius: 6px;`;

        saveAddBtn.style = `border-radius: 9999px; background-color: rgba(${textRgb()}, 0.15); padding: 4px;`;
        if (saveAddBtn.child) saveAddBtn.child.icon_size = 12;

        cancelAddBtn.style = `border-radius: 9999px; background-color: rgba(${textRgb()}, 0.1); padding: 4px;`;
        if (cancelAddBtn.child) cancelAddBtn.child.icon_size = 12;

        // Becsúszó panel stílusai
        const panelGap = Math.max(6, Math.round(8 * scale));
        const btnSize = Math.max(24, Math.round(28 * scale));
        const btnRadius = Math.round(btnSize * 0.3);
        const panelIconSize = Math.round(14 * scale);

        menuPanel.style = `background-color: ${surfaceBackground}; border-radius: ${containerRadius}px; padding: ${pad}px; spacing: ${panelGap}px;`;
        panelHeader.style = `spacing: ${panelGap}px;`;
        panelTitleLabel.style = `${fontCss}color: ${textColor}; font-size: ${titleFontSize}px; font-weight: bold;`;

        refreshListsButton.style = `background-color: ${surfaceHighlight}; border-radius: ${btnRadius}px; width: ${btnSize}px; height: ${btnSize}px; padding: 0;`;
        closePanelButton.style = `background-color: ${surfaceHighlight}; border-radius: ${btnRadius}px; width: ${btnSize}px; height: ${btnSize}px; padding: 0;`;
        refreshListsIcon.icon_size = panelIconSize;
        closePanelIcon.icon_size = panelIconSize;
        refreshListsIcon.style = `color: ${textColor};`;
        closePanelIcon.style = `color: ${textColor};`;

        sourceListBox.style = `spacing: ${Math.max(4, Math.round(6 * scale))}px;`;
        if (!panelOpen) {
            menuPanel.translation_x = container.get_width() || width;
        }

        renderRows();
        if (panelOpen) renderSourcePanel();
    }

    applyScale(scale);

    registerWidgetCleanup(container, () => {
        if (tasksLoaded)
            persistState(true);
        if (global.stage.get_key_focus() === entry)
            global.stage.set_key_focus(null);
        googleProvider.destroy();
    });

    attachResponsiveScaler(container, BASE_CONTAINER_WIDTH, BASE_CONTAINER_HEIGHT, (_ratio, w, h) => {
        if (isActorDestroyed(container)) return;
        applyScale(Math.max(0.65, Math.min(w / BASE_CONTAINER_WIDTH, h / BASE_CONTAINER_HEIGHT)));
    });

    loadJsonFromFileAsync(filePath, (savedData, loadError) => {
        if (isActorDestroyed(container)) return;
        tasksLoaded = true;

        if (savedData) {
            if (Array.isArray(savedData.tasks)) {
                state.localTasks = savedData.tasks
                    .filter(t => t && typeof t.text === 'string')
                    .map(t => ({ text: t.text, done: !!t.done }));
            }
            if (savedData.googleCache && typeof savedData.googleCache === 'object') {
                state.googleCache = savedData.googleCache;
            }
            if (typeof savedData.activeListId === 'string' && savedData.activeListId.length > 0) {
                state.activeListId = savedData.activeListId;
            }
            if (typeof savedData.activeListTitle === 'string' && savedData.activeListTitle.length > 0) {
                state.activeListTitle = savedData.activeListTitle;
            }
        } else if (!loadError) {
            persistState(false);
        }

        updateHeaderTitle();
        renderRows();

        // Háttérben lekérdezzük a GOA listákat (ha nincs GOA fiók, csendben kihagyja)
        refreshGoogleListsAndActiveTasks();
    });

    return container;
}