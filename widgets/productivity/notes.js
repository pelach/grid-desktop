import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import {
    getGridgetsDataDir,
    loadJsonFromFileAsync,
    resolveExplicitFontFamily,
    resolveWidgetForegroundColor,
    resolveWidgetBackgroundColor,
    cssColorToRgba,
    isDarkBackgroundColor,
    saveJsonToFile,
    saveJsonToFileSync,
} from '../../utils/widgetUtils.js';
import {
    createWidgetContainer,
    registerWidgetCleanup,
    scheduleDeferredUpdate,
    attachButtonFeedback,
    attachResponsiveScaler,
} from '../../shell/widgetUIUtils.js';
import { BUTTON_PRIMARY } from '../../desktopGrid/constants.js';
import { isActorDestroyed } from '../../utils/actorLifecycle.js';

const DEFAULT_NOTE_TEXT = 'Quick Note\n- [ ] Task 1\n- [x] Task 2\n\n**Click the pen icon to edit**';
const BASE_CONTAINER_WIDTH_PX = 200;
const BASE_CONTAINER_HEIGHT_PX = 200;
const PANEL_ANIMATION_MS = 220;

const MARKDOWN_RULES = [
    [/\*\*(.+?)\*\*/g, '<b>$1</b>'],
    [/\*(.+?)\*/g, '<i>$1</i>'],
    [/^- \[ \]/gm, '[ ] '],
    [/^- \[x\]/gm, '[x] '],
    [/^###\s*(.*$)/gm, '<span size="large" weight="bold">$1</span>'],
    [/^##\s*(.*$)/gm, '<span size="x-large" weight="bold">$1</span>'],
    [/^#\s*(.*$)/gm, '<span size="xx-large" weight="bold">$1</span>'],
];

function convertMarkdownToPango(text) {
    if (!text) return '';
    let escaped = GLib.markup_escape_text(text, -1);

    // Engedélyezett Pango tagek visszaállítása (pl. <u>, <b>, <i>, <s>, <span>)
    escaped = escaped
        .replace(/&lt;(\/?(?:b|i|u|s|tt|big|small|sub|sup))&gt;/gi, '<$1>')
        .replace(/&lt;span\b([^&]*)&gt;/gi, (_m, attrs) => `<span${attrs.replace(/&quot;/g, '"').replace(/&#39;/g, "'")}>`)
        .replace(/&lt;\/span&gt;/gi, '</span>');

    for (const [regex, replacement] of MARKDOWN_RULES) {
        escaped = escaped.replace(regex, replacement);
    }
    return escaped;
}

function stripTitleMarkup(line) {
    return line
        .replace(/^#{1,6}\s*/, '')
        .replace(/<\/?[^>]+(>|$)/g, '')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
        .replace(/~~(.*?)~~/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/\*(.*?)\*/g, '$1')
        .trim();
}

function splitNote(text) {
    const lines = (text || '').split('\n');
    let index = 0;
    while (index < lines.length && lines[index].trim() === '') index++;
    const title = index < lines.length ? stripTitleMarkup(lines[index]) : '';
    const body = lines.slice(index + 1).join('\n').replace(/^\n+/, '');
    return { title, body };
}

function getNoteTitle(note) {
    const { title } = splitNote(note.content);
    return title.length > 0 ? title : 'Untitled';
}

function getNoteInitial(note) {
    const { title } = splitNote(note.content);
    return title.length > 0 ? title[0].toUpperCase() : '?';
}

function getNotePreview(note) {
    const { body } = splitNote(note.content);
    const line = body.split('\n').find(candidate => candidate.trim().length > 0) || '';
    return stripTitleMarkup(line);
}

function formatRelativeTime(unixSeconds) {
    if (!Number.isFinite(unixSeconds) || unixSeconds <= 0)
        return '';
    const diff = Math.max(0, Math.floor(GLib.get_real_time() / 1000000) - unixSeconds);
    if (diff < 60) return 'now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d`;
    const dt = GLib.DateTime.new_from_unix_local(unixSeconds);
    return dt ? dt.format('%b %e').trim() : '';
}

function generateNoteId() {
    return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createNotesNode(config, width, height, xPosition, yPosition) {
    let rawFont = resolveExplicitFontFamily(config) || '';
    const cleanFontFamily = rawFont.replace(/['"]/g, '').split(',')[0].trim();
    const fontCss = cleanFontFamily ? `font-family: '${cleanFontFamily}'; ` : '';

    // Egyéni fontméret a prefs-ből:
    const userFontSize = config.fontSize || 13;

    const textColor = resolveWidgetForegroundColor(config);
    const surfaceBackground = resolveWidgetBackgroundColor(config);
    const isDarkSurface = isDarkBackgroundColor(surfaceBackground);
    const surfaceCard = cssColorToRgba(textColor, isDarkSurface ? 0.07 : 0.05);
    const surfaceHighlight = cssColorToRgba(textColor, isDarkSurface ? 0.14 : 0.10);
    const containerRadius = Number.isFinite(config.cornerRadius) ? config.cornerRadius : 16;
    const container = createWidgetContainer(config, width, height, xPosition, yPosition);

    let scale = Math.max(0.65, Math.min(width / BASE_CONTAINER_WIDTH_PX, height / BASE_CONTAINER_HEIGHT_PX));

    const baseDir = getGridgetsDataDir('notes');
    const notesFilePath = GLib.build_filenamev([
        baseDir,
        `notes-${config.id}.json`
    ]);

    // Állapotkezelés (több jegyzet + aktív jegyzet)
    let noteContent = DEFAULT_NOTE_TEXT;
    let isEditingActive = false;
    let panelOpen = false;
    const state = {
        notes: [],
        activeNoteId: null,
        deferredUpdateId: null,
    };

    function createNoteObject(content = '', pinned = false) {
        return {
            id: generateNoteId(),
            content,
            pinned,
            updatedAt: Math.floor(GLib.get_real_time() / 1000000),
        };
    }

    function normalizeStoredNote(entry) {
        if (!entry || typeof entry.content !== 'string')
            return null;
        return {
            id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : generateNoteId(),
            content: entry.content,
            pinned: entry.pinned === true,
            updatedAt: Number.isFinite(entry.updatedAt)
                ? entry.updatedAt
                : Math.floor(GLib.get_real_time() / 1000000),
        };
    }

    function getActiveNote() {
        return state.notes.find(n => n.id === state.activeNoteId) || state.notes[0] || null;
    }

    function syncActiveFromState() {
        const active = getActiveNote();
        if (active)
            noteContent = active.content;
    }

    function syncStateFromActive() {
        const active = getActiveNote();
        if (active) {
            active.content = noteContent;
            active.updatedAt = Math.floor(GLib.get_real_time() / 1000000);
        }
    }

    function persistState(sync = false) {
        if (state.notes.length === 0)
            return;
        const payload = {
            notes: state.notes,
            activeNoteId: state.activeNoteId,
        };
        if (sync)
            saveJsonToFileSync(notesFilePath, payload);
        else
            saveJsonToFile(notesFilePath, payload);
    }

    // ── 1. RÉTEG: AKTÍV JEGYZET NÉZET ──────────────────────────────────
    const contentBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });
    container.add_child(contentBox);

    const headerBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const menuIcon = new St.Icon({
        icon_name: 'open-menu-symbolic',
        style: `color: ${textColor}; opacity: 0.85;`,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const menuButton = new St.Button({
        child: menuIcon,
        can_focus: true,
        reactive: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    attachButtonFeedback(menuButton);

    const titleLabel = new St.Label({
        text: 'Notes',
        style: `${fontCss}color: ${textColor}; opacity: 0.9;`,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const formatIcons = [];
    const formatBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        y_align: Clutter.ActorAlign.CENTER,
        visible: false,
    });

    const createFormatButton = (iconName, openTag, closeTag) => {
        const icon = new St.Icon({
            icon_name: iconName,
            style: `color: ${textColor}; opacity: 0.75;`,
        });
        formatIcons.push(icon);

        const btn = new St.Button({
            child: icon,
            can_focus: false,
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        attachButtonFeedback(btn);

        btn.connect('button-press-event', (_actor, event) => {
            if (event.get_button() === BUTTON_PRIMARY && isEditingActive) {
                wrapSelection(openTag, closeTag);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return btn;
    };

    formatBox.add_child(createFormatButton('format-text-bold-symbolic', '**', '**'));
    formatBox.add_child(createFormatButton('format-text-italic-symbolic', '*', '*'));
    formatBox.add_child(createFormatButton('format-text-underline-symbolic', '<u>', '</u>'));

    const editIcon = new St.Icon({
        icon_name: 'document-edit-symbolic',
        style: `color: ${textColor}; opacity: 0.75;`,
    });

    const editButton = new St.Button({
        child: editIcon,
        can_focus: true,
        reactive: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    headerBox.add_child(menuButton);
    headerBox.add_child(titleLabel);
    headerBox.add_child(formatBox);
    headerBox.add_child(editButton);
    attachButtonFeedback(editButton);
    contentBox.add_child(headerBox);

    const scrollView = new St.ScrollView({
        x_expand: true,
        y_expand: true,
        reactive: true,
        clip_to_allocation: true,
    });
    scrollView.set_policy(St.PolicyType.NEVER, St.PolicyType.EXTERNAL);

    const scrollContent = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: false,
        reactive: true,
    });
    scrollView.set_child(scrollContent);
    contentBox.add_child(scrollView);

    const handleScroll = (_actor, event) => {
        const vadj = scrollView.vadjustment;
        if (!vadj) return Clutter.EVENT_PROPAGATE;

        const step = vadj.step_increment || 24;
        const direction = event.get_scroll_direction();

        if (direction === Clutter.ScrollDirection.UP) {
            vadj.value = Math.max(vadj.lower, vadj.value - step);
            return Clutter.EVENT_STOP;
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            vadj.value = Math.min(vadj.upper - vadj.page_size, vadj.value + step);
            return Clutter.EVENT_STOP;
        } else if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [, dy] = event.get_scroll_delta();
            vadj.value = Math.max(vadj.lower, Math.min(vadj.upper - vadj.page_size, vadj.value + dy * step));
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    };

    scrollView.connect('scroll-event', handleScroll);
    scrollContent.connect('scroll-event', handleScroll);

    const displayLabel = new Clutter.Text({
        editable: false,
        selectable: false,
        reactive: true,
        line_wrap: true,
        use_markup: true,
        x_expand: true,
    });
    scrollContent.connect('style-changed', () => {
        if (isActorDestroyed(container) || !scrollContent.get_stage()) return;
        displayLabel.set_color(scrollContent.get_theme_node().get_foreground_color());
    });
    displayLabel.connect('scroll-event', handleScroll);
    scrollContent.add_child(displayLabel);

    const editorContainer = new St.BoxLayout({
        style: `color: ${textColor};`,
        x_expand: true,
        clip_to_allocation: true,
    });

    const textEditor = new Clutter.Text({
        editable: true,
        selectable: true,
        reactive: true,
        line_wrap: true,
        x_expand: true,
    });

    function applyEditorColors() {
        if (isActorDestroyed(container) || !editorContainer.get_stage()) return;
        const node = editorContainer.get_theme_node();
        if (!node) return;
        const ink = node.get_foreground_color();
        textEditor.set_color(ink);
        textEditor.set_cursor_color(ink);
        textEditor.set_selection_color(ink);
        const bgNode = container.get_theme_node();
        if (bgNode)
            textEditor.set_selected_text_color(bgNode.get_background_color());
    }

    editorContainer.connect('style-changed', applyEditorColors);
    editorContainer.add_child(textEditor);
    scrollContent.add_child(editorContainer);

    const wrapSelection = (openTag, closeTag) => {
        const text = textEditor.text || '';
        const cursor = textEditor.cursor_position;
        const bound = textEditor.selection_bound;

        const start = Math.min(cursor, bound);
        const end = Math.max(cursor, bound);

        const before = text.slice(0, start);
        const selected = text.slice(start, end);
        const after = text.slice(end);

        textEditor.text = `${before}${openTag}${selected}${closeTag}${after}`;
        noteContent = textEditor.text;
        syncStateFromActive();

        global.stage.set_key_focus(textEditor);

        const newPos = selected.length > 0
            ? start + openTag.length + selected.length + closeTag.length
            : start + openTag.length;

        textEditor.set_cursor_position(newPos);
        textEditor.set_selection_bound(newPos);
    };

    const showNoteViewer = () => {
        if (global.stage.get_key_focus() === textEditor) {
            global.stage.set_key_focus(null);
        }
        displayLabel.use_markup = true;
        displayLabel.text = convertMarkdownToPango(noteContent);
        if (scrollView.vadjustment) scrollView.vadjustment.value = 0;
        formatBox.hide();
        editorContainer.hide();
        displayLabel.show();
        editIcon.set_icon_name('document-edit-symbolic');
        isEditingActive = false;
    };

    const showNoteEditor = () => {
        textEditor.text = noteContent;
        displayLabel.hide();
        formatBox.show();
        editorContainer.show();
        applyEditorColors();
        global.stage.set_key_focus(textEditor);
        editIcon.set_icon_name('object-select-symbolic');
        isEditingActive = true;
    };

    textEditor.connect('text-changed', () => {
        if (isEditingActive) {
            noteContent = textEditor.text;
            syncStateFromActive();
            scheduleDeferredUpdate(state, 500, () => persistState(false));
        }
    });

    textEditor.connect('key-press-event', (_actor, event) => {
        if (!isEditingActive)
            return Clutter.EVENT_PROPAGATE;
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Tab) {
            textEditor.delete_selection();
            const pos = textEditor.get_cursor_position();
            textEditor.insert_text('\t', pos);
            textEditor.set_selection_bound(pos + 1);
            textEditor.set_cursor_position(pos + 1);
            return Clutter.EVENT_STOP;
        }
        if (key === Clutter.KEY_Escape) {
            noteContent = textEditor.text;
            syncStateFromActive();
            showNoteViewer();
            persistState(false);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    });

    editButton.connect('button-press-event', (_actor, event) => {
        if (event.get_button() === BUTTON_PRIMARY) {
            if (isEditingActive) {
                noteContent = textEditor.text;
                syncStateFromActive();
                showNoteViewer();
                persistState(false);
            } else {
                showNoteEditor();
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    });

    // ── 2. RÉTEG: BECSÚSZÓ JEGYZETLISTA (PINNED / RECENT) ───────────────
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
        text: 'Notes',
        y_align: Clutter.ActorAlign.CENTER,
    });

    const panelCountLabel = new St.Label({
        text: '1',
        y_align: Clutter.ActorAlign.CENTER,
    });

    const panelHeaderSpacer = new St.BoxLayout({ x_expand: true });

    const newNoteIcon = new St.Icon({ icon_name: 'list-add-symbolic' });
    const newNoteButton = new St.Button({
        child: newNoteIcon,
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

    attachButtonFeedback(newNoteButton);
    attachButtonFeedback(closePanelButton);

    panelHeader.add_child(panelTitleLabel);
    panelHeader.add_child(panelCountLabel);
    panelHeader.add_child(panelHeaderSpacer);
    panelHeader.add_child(newNoteButton);
    panelHeader.add_child(closePanelButton);

    const noteListScroll = new St.ScrollView({
        x_expand: true,
        y_expand: true,
        reactive: true,
        clip_to_allocation: true,
    });
    noteListScroll.set_policy(St.PolicyType.NEVER, St.PolicyType.EXTERNAL);

    const noteListBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: false,
        reactive: true,
    });
    noteListScroll.set_child(noteListBox);

    const handleListScroll = (_actor, event) => {
        const vadj = noteListScroll.vadjustment;
        if (!vadj) return Clutter.EVENT_PROPAGATE;
        const step = vadj.step_increment || 24;
        const direction = event.get_scroll_direction();
        if (direction === Clutter.ScrollDirection.UP) {
            vadj.value = Math.max(vadj.lower, vadj.value - step);
            return Clutter.EVENT_STOP;
        } else if (direction === Clutter.ScrollDirection.DOWN) {
            vadj.value = Math.min(vadj.upper - vadj.page_size, vadj.value + step);
            return Clutter.EVENT_STOP;
        } else if (direction === Clutter.ScrollDirection.SMOOTH) {
            const [, dy] = event.get_scroll_delta();
            vadj.value = Math.max(vadj.lower, Math.min(vadj.upper - vadj.page_size, vadj.value + dy * step));
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    };
    noteListScroll.connect('scroll-event', handleListScroll);
    noteListBox.connect('scroll-event', handleListScroll);

    menuPanel.add_child(panelHeader);
    menuPanel.add_child(noteListScroll);
    container.add_child(menuPanel);

    function openPanel() {
        if (panelOpen) return;
        panelOpen = true;
        if (isEditingActive) {
            noteContent = textEditor.text;
            syncStateFromActive();
            showNoteViewer();
            persistState(false);
        }
        renderNoteList();
        const targetW = container.get_width() || width;
        menuPanel.translation_x = targetW;
        menuPanel.reactive = true;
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
        });
    }

    function selectNote(noteId) {
        if (noteId === state.activeNoteId) {
            closePanel();
            return;
        }
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (isActorDestroyed(container)) return GLib.SOURCE_REMOVE;
            state.activeNoteId = noteId;
            syncActiveFromState();
            showNoteViewer();
            persistState(false);
            closePanel();
            return GLib.SOURCE_REMOVE;
        });
    }

    function createNewNote() {
        const fresh = createNoteObject('', false);
        state.notes.unshift(fresh);
        state.activeNoteId = fresh.id;
        syncActiveFromState();
        persistState(false);
        closePanel();
        showNoteEditor();
    }

    function togglePin(note) {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (isActorDestroyed(container)) return GLib.SOURCE_REMOVE;
            note.pinned = !note.pinned;
            persistState(false);
            renderNoteList();
            return GLib.SOURCE_REMOVE;
        });
    }

    function deleteNote(noteId) {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (isActorDestroyed(container)) return GLib.SOURCE_REMOVE;
            const idx = state.notes.findIndex(n => n.id === noteId);
            if (idx === -1) return GLib.SOURCE_REMOVE;

            state.notes.splice(idx, 1);
            if (state.notes.length === 0) {
                const fallback = createNoteObject('', false);
                state.notes.push(fallback);
            }
            if (state.activeNoteId === noteId || !state.notes.some(n => n.id === state.activeNoteId)) {
                state.activeNoteId = state.notes[0].id;
                syncActiveFromState();
                showNoteViewer();
            }
            persistState(false);
            renderNoteList();
            return GLib.SOURCE_REMOVE;
        });
    }

    function buildSectionHeader(label) {
        const metaSize = Math.max(9, Math.round(10 * scale));
        return new St.Label({
            text: label.toUpperCase(),
            style: `${fontCss}color: ${textColor}; font-size: ${metaSize}px; font-weight: bold; letter-spacing: 1px; opacity: 0.55; margin-top: ${Math.round(4 * scale)}px;`,
        });
    }

    function buildNoteRow(note) {
        const isActive = note.id === state.activeNoteId;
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

        // Kezdőbetű jelvény
        const tileSize = Math.max(22, Math.round(28 * scale));
        const tileRadius = Math.max(5, Math.round(tileSize * 0.28));
        const tileFont = Math.max(10, Math.round(tileSize * 0.48));
        const tileBg = isActive ? 'rgba(53, 132, 228, 0.38)' : surfaceHighlight;

        const tile = new St.Widget({
            y_align: Clutter.ActorAlign.CENTER,
            layout_manager: new Clutter.BinLayout(),
            style: `background-color: ${tileBg}; border-radius: ${tileRadius}px; width: ${tileSize}px; height: ${tileSize}px;`,
        });
        tile.add_child(new St.Label({
            text: getNoteInitial(note),
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            style: `${fontCss}color: ${textColor}; font-size: ${tileFont}px; font-weight: bold;`,
        }));
        row.add_child(tile);

        // Cím + előnézet oszlop
        const textCol = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });

        const rowTitleSize = Math.max(11, Math.round(12 * scale));
        const rowTitle = new St.Label({
            text: getNoteTitle(note),
            x_expand: true,
            style: `${fontCss}color: ${textColor}; font-size: ${rowTitleSize}px; font-weight: bold;`,
        });
        rowTitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        textCol.add_child(rowTitle);

        const preview = getNotePreview(note);
        if (preview.length > 0) {
            const previewSize = Math.max(9, Math.round(10 * scale));
            const previewLabel = new St.Label({
                text: preview,
                x_expand: true,
                style: `${fontCss}color: ${textColor}; font-size: ${previewSize}px; opacity: 0.65;`,
            });
            previewLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            textCol.add_child(previewLabel);
        }
        row.add_child(textCol);

        // Relatív időbélyeg
        const timeStr = formatRelativeTime(note.updatedAt);
        if (timeStr) {
            const timeSize = Math.max(9, Math.round(10 * scale));
            const timeLabel = new St.Label({
                text: timeStr,
                y_align: Clutter.ActorAlign.CENTER,
                style: `${fontCss}color: ${textColor}; font-size: ${timeSize}px; opacity: 0.5;`,
            });
            row.add_child(timeLabel);
        }

        // Kitűzés gombostű
        const actionIconSize = Math.max(12, Math.round(14 * scale));
        const actionPad = Math.max(3, Math.round(4 * scale));
        const pinButton = new St.Button({
            child: new St.Icon({
                icon_name: 'view-pin-symbolic',
                icon_size: actionIconSize,
                style: `color: ${note.pinned ? accentHex : textColor}; opacity: ${note.pinned ? 1.0 : 0.4};`,
            }),
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: `padding: ${actionPad}px; border-radius: 6px;`,
        });
        pinButton.connect('clicked', () => togglePin(note));
        row.add_child(pinButton);

        // Törlés gomb
        const deleteButton = new St.Button({
            child: new St.Icon({
                icon_name: 'user-trash-symbolic',
                icon_size: actionIconSize,
                style: `color: ${textColor}; opacity: 0.45;`,
            }),
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: `padding: ${actionPad}px; border-radius: 6px;`,
        });
        deleteButton.connect('clicked', () => deleteNote(note.id));
        row.add_child(deleteButton);

        rowButton.connect('clicked', () => selectNote(note.id));
        return rowButton;
    }

    function renderNoteList() {
        if (isActorDestroyed(container)) return;
        noteListBox.destroy_all_children();

        panelCountLabel.set_text(`${state.notes.length}`);

        const pinned = state.notes
            .filter(n => n.pinned)
            .slice()
            .sort((a, b) => b.updatedAt - a.updatedAt);

        const recent = state.notes
            .filter(n => !n.pinned)
            .slice()
            .sort((a, b) => b.updatedAt - a.updatedAt);

        if (pinned.length > 0) {
            noteListBox.add_child(buildSectionHeader('Pinned'));
            pinned.forEach(note => noteListBox.add_child(buildNoteRow(note)));
        }
        if (recent.length > 0) {
            noteListBox.add_child(buildSectionHeader('Recent'));
            recent.forEach(note => noteListBox.add_child(buildNoteRow(note)));
        }
    }

    menuButton.connect('button-press-event', (_actor, event) => {
        if (event.get_button() === BUTTON_PRIMARY) {
            openPanel();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    });

    newNoteButton.connect('clicked', createNewNote);
    closePanelButton.connect('clicked', closePanel);

    registerWidgetCleanup(container, () => {
        if (state.deferredUpdateId) {
            GLib.Source.remove(state.deferredUpdateId);
            state.deferredUpdateId = null;
        }
        if (isEditingActive) {
            noteContent = textEditor.text;
            syncStateFromActive();
            if (global.stage.get_key_focus() === textEditor) {
                global.stage.set_key_focus(null);
            }
        }
        if (state.notes.length > 0) {
            persistState(true);
        }
    });

    function applyScale(newScale) {
        scale = newScale;

        const pad = Math.max(8, Math.round(10 * scale));
        const iconSize = Math.round(14 * scale);
        const titleFontSize = Math.max(10, Math.round(12 * scale));
        const effectiveContentSize = Math.max(10, Math.round(userFontSize * scale));

        contentBox.style = `padding: ${pad}px;`;
        headerBox.style = `margin-bottom: ${Math.round(4 * scale)}px;`;
        menuIcon.icon_size = iconSize;
        menuIcon.style = `color: ${textColor}; margin-right: ${Math.max(4, Math.round(6 * scale))}px; opacity: 0.85;`;
        titleLabel.style = `${fontCss}color: ${textColor}; font-size: ${titleFontSize}px; font-weight: bold; opacity: 0.9;`;

        editIcon.icon_size = iconSize;

        const fmtGap = Math.max(2, Math.round(4 * scale));
        formatBox.style = `margin-right: ${fmtGap}px; spacing: ${fmtGap}px;`;
        for (const icon of formatIcons) {
            icon.icon_size = iconSize;
        }

        const targetFontName = `${cleanFontFamily ? `${cleanFontFamily} ` : ''}${effectiveContentSize}px`;
        displayLabel.font_name = targetFontName;
        textEditor.font_name = targetFontName;

        // Becsúszó panel stílusainak frissítése
        const panelGap = Math.max(6, Math.round(8 * scale));
        const btnSize = Math.max(24, Math.round(28 * scale));
        const btnRadius = Math.round(btnSize * 0.3);
        const countSize = Math.max(9, Math.round(10 * scale));

        menuPanel.style = `background-color: ${surfaceBackground}; border-radius: ${containerRadius}px; padding: ${pad}px; spacing: ${panelGap}px;`;
        panelHeader.style = `spacing: ${panelGap}px;`;
        panelTitleLabel.style = `${fontCss}color: ${textColor}; font-size: ${titleFontSize}px; font-weight: bold;`;
        panelCountLabel.style = `background-color: ${surfaceHighlight}; border-radius: 99px; padding: ${Math.max(1, Math.round(2 * scale))}px ${Math.max(5, Math.round(7 * scale))}px; ${fontCss}color: ${textColor}; font-size: ${countSize}px; font-weight: bold;`;

        newNoteButton.style = `background-color: rgba(53, 132, 228, 0.30); border-radius: ${btnRadius}px; width: ${btnSize}px; height: ${btnSize}px; padding: 0;`;
        closePanelButton.style = `background-color: ${surfaceHighlight}; border-radius: ${btnRadius}px; width: ${btnSize}px; height: ${btnSize}px; padding: 0;`;
        newNoteIcon.icon_size = iconSize;
        closePanelIcon.icon_size = iconSize;
        newNoteIcon.style = `color: ${textColor};`;
        closePanelIcon.style = `color: ${textColor};`;

        noteListBox.style = `spacing: ${Math.max(4, Math.round(6 * scale))}px;`;
        if (!panelOpen) {
            menuPanel.translation_x = container.get_width() || width;
        }
        renderNoteList();
    }

    applyScale(scale);
    showNoteViewer();

    attachResponsiveScaler(container, BASE_CONTAINER_WIDTH_PX, BASE_CONTAINER_HEIGHT_PX, (_ratio, w, h) => {
        if (isActorDestroyed(container)) return;
        applyScale(Math.max(0.65, Math.min(w / BASE_CONTAINER_WIDTH_PX, h / BASE_CONTAINER_HEIGHT_PX)));
    });

    loadJsonFromFileAsync(notesFilePath, (savedData, loadError) => {
        if (isActorDestroyed(container)) return;

        let restored = false;
        if (savedData && Array.isArray(savedData.notes)) {
            state.notes = savedData.notes.map(normalizeStoredNote).filter(Boolean);
            restored = state.notes.length > 0;
            if (savedData.activeNoteId && state.notes.some(n => n.id === savedData.activeNoteId)) {
                state.activeNoteId = savedData.activeNoteId;
            }
        } else if (savedData && typeof savedData.notes === 'string') {
            // Visszafelé kompatibilitás: régi egyetlen jegyzet migrációja
            const migrated = createNoteObject(savedData.notes, false);
            state.notes = [migrated];
            state.activeNoteId = migrated.id;
            restored = true;
        }

        if (!restored) {
            const initial = createNoteObject(DEFAULT_NOTE_TEXT, false);
            state.notes = [initial];
            state.activeNoteId = initial.id;
        } else if (!state.activeNoteId) {
            state.activeNoteId = state.notes[0].id;
        }

        syncActiveFromState();
        if (!isEditingActive) {
            showNoteViewer();
        }
        renderNoteList();

        if (restored || !loadError) {
            persistState(false);
        }
    });

    return container;
}