import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import {
    parseCssColor,
    resolveExplicitFontFamily,
    resolveWidgetForegroundColor,
    getGridDesktopDataDir,
    loadJsonFromFileAsync,
    saveJsonToFile
} from '../../utils/widgetUtils.js';
import { createWidgetContainer, attachResponsiveScaler, attachButtonFeedback } from '../../shell/widgetUIUtils.js';
import { isActorDestroyed } from '../../utils/actorLifecycle.js';

const BASE_CONTAINER_WIDTH_PX = 400;
const BASE_CONTAINER_HEIGHT_PX = 400;

const MEDIA_TYPES = [
    { id: 'dvd', label: 'DVD', icon: 'media-optical-dvd-symbolic', hasDisc: true },
    { id: 'bluray', label: 'Blu-ray', icon: 'media-optical-symbolic', hasDisc: true },
    { id: 'streaming', label: 'Streaming', icon: 'video-display-symbolic', hasDisc: false }
];

const DEFAULT_SERIES = [
    { id: 1, title: 'The Expanse', type: 'dvd', season: 3, disc: 2, episode: 5 },
    { id: 2, title: 'Babylon 5', type: 'bluray', season: 2, disc: 4, episode: 2 },
    { id: 3, title: 'Andor', type: 'streaming', season: 2, disc: 1, episode: 4 }
];

function getMediaMeta(typeId) {
    return MEDIA_TYPES.find(t => t.id === typeId) || MEDIA_TYPES[0];
}

function formatSubtitle(item) {
    const meta = getMediaMeta(item.type);
    if (meta.hasDisc) {
        return `Season ${item.season} · Disc ${item.disc || 1} · Episode ${item.episode}`;
    }
    return `Season ${item.season} · Episode ${item.episode}`;
}

export function createMediaReminderNode(config, width, height, xPosition, yPosition) {
    const dataDir = getGridDesktopDataDir('media-reminder');
    const filePath = GLib.build_filenamev([dataDir, `${config.id || 'media-reminder'}.json`]);

    let seriesList = JSON.parse(JSON.stringify(DEFAULT_SERIES));

    function saveSeries() {
        saveJsonToFile(filePath, seriesList);
    }

    const textColor = resolveWidgetForegroundColor(config);
    const fontFamily = resolveExplicitFontFamily(config);
    const fontCss = fontFamily ? `font-family: ${fontFamily}; ` : '';
    const container = createWidgetContainer(config, width, height, xPosition, yPosition);

    const textBytes = parseCssColor(textColor);
    const textRgb = () => `${Math.round(textBytes.r * 255)},${Math.round(textBytes.g * 255)},${Math.round(textBytes.b * 255)}`;

    let scale = Math.max(0.65, Math.min(width / BASE_CONTAINER_WIDTH_PX, height / BASE_CONTAINER_HEIGHT_PX));

    const state = {
        expandedId: null,   // Indításkor minden kártya zárva
        filterType: null,   // null = összes típus látszik
        isAdding: false
    };

    const mainBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });
    container.add_child(mainBox);

    // ── 1. Fejléc + Típus szűrők ──
    const headerRow = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        y_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
    });
    mainBox.add_child(headerRow);

    const headerIcon = new St.Icon({
        icon_name: 'video-x-generic-symbolic',
        style: `color: ${textColor};`,
        y_align: Clutter.ActorAlign.CENTER,
    });
    headerRow.add_child(headerIcon);

    const titleLabel = new St.Label({
        text: 'Media Reminder',
        y_align: Clutter.ActorAlign.CENTER,
    });
    titleLabel.clutter_text.ellipsize = 0;
    headerRow.add_child(titleLabel);

    headerRow.add_child(new St.Widget({ x_expand: true }));

    const filterButtons = {};
    const filterBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        y_align: Clutter.ActorAlign.CENTER,
    });
    headerRow.add_child(filterBox);

    MEDIA_TYPES.forEach(media => {
        const btn = new St.Button({
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({ icon_name: media.icon }),
        });
        attachButtonFeedback(btn);

        btn.connect('clicked', () => {
            state.filterType = (state.filterType === media.id) ? null : media.id;
            updateFilterStyles();
            renderList();
        });

        filterButtons[media.id] = btn;
        filterBox.add_child(btn);
    });

    function updateFilterStyles() {
        const iconSz = Math.max(12, Math.round(13 * scale));
        const pad = Math.max(3, Math.round(4 * scale));

        MEDIA_TYPES.forEach(media => {
            const btn = filterButtons[media.id];
            const isActive = state.filterType === media.id;
            const bg = isActive ? textColor : `rgba(${textRgb()}, 0.10)`;
            const fg = isActive ? '#1E1E1E' : textColor;

            btn.style = `border-radius: 9999px; background-color: ${bg}; padding: ${pad}px;`;
            if (btn.child) {
                btn.child.icon_size = iconSz;
                btn.child.style = `color: ${fg};`;
            }
        });
    }

    // ── 2. Görgethető sorozatlista ──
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

    // ── 3. Alsó "+ New series" gomb és inline beviteli mező ──
    const footerBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
    mainBox.add_child(footerBox);

    const newSeriesBtn = new St.Button({
        reactive: true,
        can_focus: true,
        x_align: Clutter.ActorAlign.START,
    });
    const newSeriesBtnContent = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const newSeriesIcon = new St.Icon({ icon_name: 'list-add-symbolic' });
    const newSeriesLabel = new St.Label({ text: 'New series', y_align: Clutter.ActorAlign.CENTER });
    newSeriesBtnContent.add_child(newSeriesIcon);
    newSeriesBtnContent.add_child(newSeriesLabel);
    newSeriesBtn.set_child(newSeriesBtnContent);
    attachButtonFeedback(newSeriesBtn);
    footerBox.add_child(newSeriesBtn);

    const inlineInputBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        y_align: Clutter.ActorAlign.CENTER,
        visible: false,
    });
    footerBox.add_child(inlineInputBox);

    const entry = new St.Entry({
        hint_text: 'Series title...',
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

    function openAddForm() {
        state.isAdding = true;
        newSeriesBtn.visible = false;
        inlineInputBox.visible = true;
        entry.grab_key_focus();
    }

    function closeAddForm() {
        state.isAdding = false;
        inlineInputBox.visible = false;
        newSeriesBtn.visible = true;
        entry.set_text('');
    }

    function triggerAdd() {
        const title = entry.get_text().trim();
        if (title.length > 0) {
            const newId = Date.now();
            const defaultType = state.filterType || 'streaming';
            seriesList.push({
                id: newId,
                title,
                type: defaultType,
                season: 1,
                disc: 1,
                episode: 1
            });
            state.expandedId = newId; // Az újonnan hozzáadott sorozat rögtön lenyílik beállításra
            saveSeries();
            renderList();
        }
        closeAddForm();
    }

    newSeriesBtn.connect('clicked', openAddForm);
    saveAddBtn.connect('clicked', triggerAdd);
    entry.clutter_text.connect('activate', triggerAdd);
    cancelAddBtn.connect('clicked', closeAddForm);

    // ── Számválasztó sor generátor (1-10, 11-20, 21-30... dinamikus léptetéssel) ──
    function createNumberSelector(labelText, currentValue, onChange) {
        const blockStart = Math.floor((Math.max(1, currentValue) - 1) / 10) * 10 + 1;

        const wrapper = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style: `margin-top: ${Math.round(7 * scale)}px;`
        });

        const topLabelRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            y_align: Clutter.ActorAlign.CENTER,
            style: `margin-bottom: ${Math.round(4 * scale)}px;`
        });

        const lbl = new St.Label({
            text: blockStart > 1 ? `${labelText} (${blockStart}–${blockStart + 9})` : labelText,
            style: `${fontCss}font-size: ${Math.max(9, Math.round(10.5 * scale))}px; font-weight: 600; color: ${textColor}; opacity: 0.75;`
        });
        topLabelRow.add_child(lbl);
        wrapper.add_child(topLabelRow);

        const numbersRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            y_align: Clutter.ActorAlign.CENTER,
            style: `spacing: ${Math.max(2, Math.round(3 * scale))}px;`
        });

        const circleSize = Math.max(18, Math.round(21 * scale));
        const numFontSize = Math.max(8, Math.round(9.5 * scale));

        // Előző 10-es blokk gomb ("<"), ha 10 fölött vagyunk
        if (blockStart > 1) {
            const prevBtn = new St.Button({
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
                style: `width: ${circleSize}px; height: ${circleSize}px; border-radius: 9999px; background-color: rgba(${textRgb()}, 0.14);`,
                child: new St.Label({
                    text: '‹',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                    style: `${fontCss}font-size: ${numFontSize + 2}px; font-weight: bold; color: ${textColor}; text-align: center; width: ${circleSize}px;`
                })
            });
            attachButtonFeedback(prevBtn);
            prevBtn.connect('clicked', () => onChange(blockStart - 1));
            numbersRow.add_child(prevBtn);
        }

        // 10 db számgomb az aktuális blokkban
        for (let i = 0; i < 10; i++) {
            const num = blockStart + i;
            const isSelected = num === currentValue;
            const bg = isSelected ? textColor : `rgba(${textRgb()}, 0.14)`;
            const fg = isSelected ? '#1E1E1E' : textColor;

            const numBtn = new St.Button({
                reactive: true,
                can_focus: true,
                y_align: Clutter.ActorAlign.CENTER,
                style: `width: ${circleSize}px; height: ${circleSize}px; border-radius: 9999px; background-color: ${bg};`,
                child: new St.Label({
                    text: `${num}`,
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                    style: `${fontCss}font-size: ${numFontSize}px; font-weight: bold; color: ${fg}; text-align: center; width: ${circleSize}px;`
                })
            });
            attachButtonFeedback(numBtn);
            numBtn.connect('clicked', () => onChange(num));
            numbersRow.add_child(numBtn);
        }

        // Következő 10-es blokk gomb (">") a 10+ epizódokhoz/évadokhoz
        const nextBtn = new St.Button({
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: `width: ${circleSize}px; height: ${circleSize}px; border-radius: 9999px; background-color: rgba(${textRgb()}, 0.14);`,
            child: new St.Label({
                text: '›',
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style: `${fontCss}font-size: ${numFontSize + 2}px; font-weight: bold; color: ${textColor}; text-align: center; width: ${circleSize}px;`
            })
        });
        attachButtonFeedback(nextBtn);
        nextBtn.connect('clicked', () => onChange(blockStart + 10));
        numbersRow.add_child(nextBtn);

        wrapper.add_child(numbersRow);
        return wrapper;
    }

    // ── Lista újrarenderelése ──
    function renderList() {
        listContainer.destroy_all_children();

        const visibleSeries = state.filterType
            ? seriesList.filter(s => s.type === state.filterType)
            : seriesList;

        const cardPadV = Math.max(6, Math.round(8 * scale));
        const cardPadH = Math.max(8, Math.round(10 * scale));
        const cardRadius = Math.max(8, Math.round(12 * scale));
        const rowGap = Math.max(4, Math.round(6 * scale));
        const rightScrollGap = Math.max(3, Math.round(5 * scale));
        const titleFontSize = Math.max(11, Math.round(13.5 * scale));
        const subFontSize = Math.max(9.5, Math.round(11 * scale));
        const mediaIconSize = Math.max(13, Math.round(15 * scale));

        visibleSeries.forEach(item => {
            const isExpanded = state.expandedId === item.id;
            const meta = getMediaMeta(item.type);

            const cardBg = isExpanded
                ? `rgba(${textRgb()}, 0.12)`
                : `rgba(${textRgb()}, 0.05)`;

            const card = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
                style: `background-color: ${cardBg}; `
                     + `padding: ${cardPadV}px ${cardPadH}px; `
                     + `border-radius: ${cardRadius}px; `
                     + `margin-bottom: ${rowGap}px; `
                     + `margin-right: ${rightScrollGap}px;`
            });

            // Kártya fejléc (kattintható a lenyitáshoz/becsukáshoz)
            const cardHeaderBtn = new St.Button({
                reactive: true,
                can_focus: true,
                x_expand: true,
            });

            const cardHeaderRow = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true,
            });
            cardHeaderBtn.set_child(cardHeaderRow);

            const typeIcon = new St.Icon({
                icon_name: meta.icon,
                icon_size: mediaIconSize,
                y_align: Clutter.ActorAlign.START,
                style: `color: ${textColor}; opacity: 0.85; margin-right: ${Math.round(8 * scale)}px; margin-top: 2px;`
            });
            cardHeaderRow.add_child(typeIcon);

            const textCol = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
            });

            const itemTitle = new St.Label({
                text: item.title,
                style: `${fontCss}font-size: ${titleFontSize}px; font-weight: bold; color: ${textColor};`
            });
            itemTitle.clutter_text.set_ellipsize(3);
            textCol.add_child(itemTitle);

            const itemSub = new St.Label({
                text: formatSubtitle(item),
                style: `${fontCss}font-size: ${subFontSize}px; color: ${textColor}; opacity: 0.78; margin-top: 1px;`
            });
            textCol.add_child(itemSub);

            cardHeaderRow.add_child(textCol);

            // Törlés gomb csak nyitott állapotban, hogy csukva ne lehessen véletlenül rányomni
            if (isExpanded) {
                const deleteBtn = new St.Button({
                    reactive: true,
                    can_focus: true,
                    y_align: Clutter.ActorAlign.CENTER,
                    style: `padding: 3px; border-radius: 9999px; opacity: 0.65; margin-right: ${Math.round(4 * scale)}px;`,
                    child: new St.Icon({
                        icon_name: 'user-trash-symbolic',
                        icon_size: Math.max(12, Math.round(13 * scale)),
                        style: `color: ${textColor};`
                    })
                });
                attachButtonFeedback(deleteBtn);
                deleteBtn.connect('clicked', () => {
                    seriesList = seriesList.filter(s => s.id !== item.id);
                    if (state.expandedId === item.id) state.expandedId = null;
                    saveSeries();
                    renderList();
                });
                cardHeaderRow.add_child(deleteBtn);
            }

            const chevronIcon = new St.Icon({
                icon_name: isExpanded ? 'pan-up-symbolic' : 'pan-down-symbolic',
                icon_size: Math.max(13, Math.round(15 * scale)),
                y_align: Clutter.ActorAlign.CENTER,
                style: `color: ${textColor}; opacity: 0.8;`
            });
            cardHeaderRow.add_child(chevronIcon);

            cardHeaderBtn.connect('clicked', () => {
                state.expandedId = isExpanded ? null : item.id;
                renderList();
            });

            card.add_child(cardHeaderBtn);

            // ── Lenyitott részletek ──
            if (isExpanded) {
                // Média típus választó tabletták (DVD / Blu-ray / Streaming)
                const pillsRow = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    y_align: Clutter.ActorAlign.CENTER,
                    style: `spacing: ${Math.round(6 * scale)}px; margin-top: ${Math.round(8 * scale)}px;`
                });

                MEDIA_TYPES.forEach(t => {
                    const active = item.type === t.id;
                    const pillBg = active ? textColor : `rgba(${textRgb()}, 0.14)`;
                    const pillFg = active ? '#1E1E1E' : textColor;

                    const pillBtn = new St.Button({
                        reactive: true,
                        can_focus: true,
                        style: `background-color: ${pillBg}; border-radius: 9999px; padding: ${Math.round(3 * scale)}px ${Math.round(9 * scale)}px;`
                    });

                    const pillContent = new St.BoxLayout({
                        orientation: Clutter.Orientation.HORIZONTAL,
                        y_align: Clutter.ActorAlign.CENTER,
                        style: `spacing: ${Math.round(4 * scale)}px;`
                    });

                    pillContent.add_child(new St.Icon({
                        icon_name: t.icon,
                        icon_size: Math.max(11, Math.round(12 * scale)),
                        style: `color: ${pillFg};`
                    }));

                    pillContent.add_child(new St.Label({
                        text: t.label,
                        style: `${fontCss}font-size: ${Math.max(9.5, Math.round(10.5 * scale))}px; font-weight: bold; color: ${pillFg};`
                    }));

                    pillBtn.set_child(pillContent);
                    attachButtonFeedback(pillBtn);

                    pillBtn.connect('clicked', () => {
                        item.type = t.id;
                        if (t.hasDisc && !item.disc) item.disc = 1;
                        saveSeries();
                        renderList();
                    });

                    pillsRow.add_child(pillBtn);
                });

                card.add_child(pillsRow);

                // Season választó
                card.add_child(createNumberSelector('Season', item.season, val => {
                    item.season = val;
                    saveSeries();
                    renderList();
                }));

                // Disc választó (csak ha DVD vagy Blu-ray)
                if (meta.hasDisc) {
                    card.add_child(createNumberSelector('Disc', item.disc || 1, val => {
                        item.disc = val;
                        saveSeries();
                        renderList();
                    }));
                }

                // Episode választó
                card.add_child(createNumberSelector('Episode', item.episode, val => {
                    item.episode = val;
                    saveSeries();
                    renderList();
                }));
            }

            listContainer.add_child(card);
        });
    }

    function applyScale(newScale) {
        scale = newScale;

        const pad = Math.max(10, Math.round(12 * scale));
        const titleFontSize = Math.max(12, Math.round(14 * scale));
        const iconSize = Math.round(17 * scale);

        mainBox.style = `padding: ${pad}px;`;

        headerRow.style = `margin-bottom: ${Math.round(8 * scale)}px;`;
        headerIcon.icon_size = iconSize;
        headerIcon.style = `color: ${textColor}; margin-right: 7px;`;

        titleLabel.style = `${fontCss}font-size: ${titleFontSize}px; font-weight: bold; color: ${textColor}; opacity: 0.95;`;

        filterBox.style = `spacing: ${Math.round(5 * scale)}px;`;
        updateFilterStyles();

        footerBox.style = `margin-top: ${Math.round(6 * scale)}px;`;
        newSeriesBtn.style = `padding: ${Math.round(3 * scale)}px ${Math.round(6 * scale)}px; border-radius: 9999px;`;
        newSeriesBtnContent.style = `spacing: ${Math.round(6 * scale)}px;`;
        newSeriesIcon.icon_size = Math.max(13, Math.round(15 * scale));
        newSeriesIcon.style = `color: ${textColor}; opacity: 0.85;`;
        newSeriesLabel.style = `${fontCss}font-size: ${Math.max(10.5, Math.round(12 * scale))}px; font-weight: bold; color: ${textColor}; opacity: 0.85;`;

        inlineInputBox.style = `spacing: ${Math.round(6 * scale)}px;`;
        entry.style = `${fontCss}font-size: ${Math.max(10.5, Math.round(12 * scale))}px; padding: 4px 8px; border-radius: 6px;`;

        saveAddBtn.style = `border-radius: 9999px; background-color: rgba(${textRgb()}, 0.15); padding: 4px;`;
        if (saveAddBtn.child) saveAddBtn.child.icon_size = 12;

        cancelAddBtn.style = `border-radius: 9999px; background-color: rgba(${textRgb()}, 0.1); padding: 4px;`;
        if (cancelAddBtn.child) cancelAddBtn.child.icon_size = 12;

        renderList();
    }

    applyScale(scale);

    loadJsonFromFileAsync(filePath, (data, _error) => {
        if (isActorDestroyed(container)) return;
        if (Array.isArray(data) && data.length > 0) {
            seriesList = data;
            renderList();
        }
    });

    attachResponsiveScaler(container, BASE_CONTAINER_WIDTH_PX, BASE_CONTAINER_HEIGHT_PX, (_ratio, w, h) => {
        if (isActorDestroyed(container)) return;
        applyScale(Math.max(0.65, Math.min(w / BASE_CONTAINER_WIDTH_PX, h / BASE_CONTAINER_HEIGHT_PX)));
    });

    return container;
}