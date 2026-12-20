import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {
    resolveExplicitFontFamily,
    resolveWidgetForegroundColor,
    resolveWidgetBackgroundColor,
    cssColorToRgba,
    isDarkBackgroundColor,
} from '../../utils/widgetUtils.js';

import {
    createWidgetContainer,
    attachResponsiveScaler,
    attachButtonFeedback,
} from '../../shell/widgetUIUtils.js';

import { BUTTON_PRIMARY } from '../../desktopGrid/constants.js';
import { isActorDestroyed } from '../../utils/actorLifecycle.js';

const BASE_CONTAINER_WIDTH_PX = 360;
const BASE_CONTAINER_HEIGHT_PX = 250;

const CARD_BG_DARK_ALPHA = 0.06;
const CARD_BG_LIGHT_ALPHA = 0.05;
const CARD_BORDER_DARK_ALPHA = 0.08;
const CARD_BORDER_LIGHT_ALPHA = 0.12;
const LABEL_OPACITY = 0.65;

const DEBOUNCE_MS = 450;

const SOURCE_LANGS = [
    { code: 'auto', label: 'AUTO' },
    { code: 'en',   label: 'EN' },
    { code: 'hu',   label: 'HU' },
    { code: 'de',   label: 'DE' },
    { code: 'fr',   label: 'FR' },
    { code: 'es',   label: 'ES' },
    { code: 'it',   label: 'IT' },
];

const TARGET_LANGS = [
    { code: 'hu', label: 'HU' },
    { code: 'en', label: 'EN' },
    { code: 'de', label: 'DE' },
    { code: 'fr', label: 'FR' },
    { code: 'es', label: 'ES' },
    { code: 'it', label: 'IT' },
];

function formatLangLabel(code) {
    if (!code) return '??';
    return code.toUpperCase();
}

export function createTranslatorNode(config, width, height, xPosition, yPosition) {
    const fontFamily = resolveExplicitFontFamily(config);
    const fontCss = fontFamily ? `font-family: ${fontFamily}; ` : '';
    const textColor = resolveWidgetForegroundColor(config);
    const accentHex = config.globalAccentColor || '#3584e4';
    const container = createWidgetContainer(config, width, height, xPosition, yPosition);

    let scale = Math.max(0.65, Math.min(width / BASE_CONTAINER_WIDTH_PX, height / BASE_CONTAINER_HEIGHT_PX));

    const isDarkSurface = isDarkBackgroundColor(resolveWidgetBackgroundColor(config));
    const cardBgAlpha = isDarkSurface ? CARD_BG_DARK_ALPHA : CARD_BG_LIGHT_ALPHA;
    const cardBorderAlpha = isDarkSurface ? CARD_BORDER_DARK_ALPHA : CARD_BORDER_LIGHT_ALPHA;

    let sourceLang = 'auto';
    let targetLang = (config.targetLang && config.targetLang.trim() !== '') ? config.targetLang.trim() : 'hu';
    let activePicker = null; // null | 'source' | 'target'
    let lastTranslatedText = '';
    let debounceTimerId = null;
    let copyResetTimerId = null;
    let isTranslating = false;

    const httpSession = new Soup.Session({ timeout: 8 });
    const decoder = new TextDecoder('utf-8');

    // Fő konténer
    const contentBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });
    container.add_child(contentBox);

    // ── 1. Fejléc ──
    const headerBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const headerIcon = new St.Icon({
        icon_name: 'preferences-desktop-locale-symbolic',
        style: `color: ${textColor};`,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const headerLabel = new St.Label({
        text: 'Translator',
        y_align: Clutter.ActorAlign.CENTER,
    });
    headerLabel.clutter_text.set_ellipsize(0);

    headerBox.add_child(headerIcon);
    headerBox.add_child(headerLabel);
    contentBox.add_child(headerBox);

    // ── 2. Nyelvválasztó sor a beviteli mező felett ──
    const langBar = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const sourceBtn = new St.Button({
        reactive: true,
        can_focus: true,
        x_expand: true,
        child: new St.Label({
            text: `${formatLangLabel(sourceLang)} ▾`,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        }),
    });
    attachButtonFeedback(sourceBtn);

    const swapBtn = new St.Button({
        reactive: true,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        child: new St.Label({
            text: '⇄',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        }),
    });
    attachButtonFeedback(swapBtn);

    const targetBtn = new St.Button({
        reactive: true,
        can_focus: true,
        x_expand: true,
        child: new St.Label({
            text: `${formatLangLabel(targetLang)} ▾`,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        }),
    });
    attachButtonFeedback(targetBtn);

    langBar.add_child(sourceBtn);
    langBar.add_child(swapBtn);
    langBar.add_child(targetBtn);
    contentBox.add_child(langBar);

    // Lenyyíló választósáv (a widgeten belül, css nélkül)
    const pickerBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        visible: false,
    });
    contentBox.add_child(pickerBox);

    // ── 3. Beviteli kártya (St.Entry + Törlés gomb) ──
    const inputBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const inputEntry = new St.Entry({
        hint_text: 'Type text to translate...',
        can_focus: true,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    inputEntry.clutter_text.set_single_line_mode(true);

    const clearBtn = new St.Button({
        reactive: true,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        visible: false,
        child: new St.Icon({
            icon_name: 'edit-clear-symbolic',
            style: `color: ${textColor}; opacity: ${LABEL_OPACITY};`,
        }),
    });
    attachButtonFeedback(clearBtn);

    inputBox.add_child(inputEntry);
    inputBox.add_child(clearBtn);
    contentBox.add_child(inputBox);

    // ── 4. Eredménykártya (fordítás + másolás gomb) ──
    const outputBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
    });

    const outputHeaderRow = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const statusLabel = new St.Label({
        text: formatLangLabel(targetLang),
        y_align: Clutter.ActorAlign.CENTER,
    });

    const outputSpacer = new St.Widget({ x_expand: true });

    const copyBtn = new St.Button({
        reactive: true,
        can_focus: true,
        y_align: Clutter.ActorAlign.CENTER,
        visible: false,
        child: new St.Icon({
            icon_name: 'edit-copy-symbolic',
            style: `color: ${textColor};`,
        }),
    });
    attachButtonFeedback(copyBtn);

    outputHeaderRow.add_child(statusLabel);
    outputHeaderRow.add_child(outputSpacer);
    outputHeaderRow.add_child(copyBtn);

    const outputLabel = new St.Label({
        text: '—',
        x_expand: true,
        y_expand: true,
        y_align: Clutter.ActorAlign.START,
    });
    outputLabel.clutter_text.set_line_wrap(true);
    outputLabel.clutter_text.set_line_wrap_mode(2); // WORD_CHAR
    outputLabel.clutter_text.set_ellipsize(0); // NONE

    outputBox.add_child(outputHeaderRow);
    outputBox.add_child(outputLabel);
    contentBox.add_child(outputBox);

    // ── Segédfüggvények ──
    function clearTimers() {
        if (debounceTimerId) {
            GLib.Source.remove(debounceTimerId);
            debounceTimerId = null;
        }
        if (copyResetTimerId) {
            GLib.Source.remove(copyResetTimerId);
            copyResetTimerId = null;
        }
    }

    function updateLangButtons() {
        sourceBtn.child.set_text(`${formatLangLabel(sourceLang)} ${activePicker === 'source' ? '▴' : '▾'}`);
        targetBtn.child.set_text(`${formatLangLabel(targetLang)} ${activePicker === 'target' ? '▴' : '▾'}`);
        if (!isTranslating) {
            statusLabel.set_text(formatLangLabel(targetLang));
        }
    }

    function closePicker() {
        activePicker = null;
        pickerBox.visible = false;
        pickerBox.destroy_all_children();
        updateLangButtons();
    }

    function openPicker(which) {
        if (activePicker === which) {
            closePicker();
            return;
        }
        activePicker = which;
        pickerBox.destroy_all_children();

        const px = (v) => Math.max(1, Math.round(v * scale));
        const badgeFontSize = Math.max(9, px(10));
        const options = which === 'source' ? SOURCE_LANGS : TARGET_LANGS;
        const currentCode = which === 'source' ? sourceLang : targetLang;

        options.forEach(opt => {
            const isActive = opt.code === currentCode;
            const btn = new St.Button({
                reactive: true,
                can_focus: true,
                x_expand: true,
                style: `${fontCss}color: ${textColor}; font-size: ${badgeFontSize}px; `
                    + `font-weight: ${isActive ? 'bold' : 'normal'}; `
                    + `background-color: ${isActive ? cssColorToRgba(accentHex, 0.28) : 'transparent'}; `
                    + `border-radius: ${Math.max(4, px(6))}px; `
                    + `padding: ${px(3)}px ${px(2)}px;`,
                child: new St.Label({
                    text: opt.label,
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                }),
            });
            attachButtonFeedback(btn);

            btn.connect('button-press-event', (_actor, event) => {
                if (event.get_button() !== BUTTON_PRIMARY || container.actionOverlay)
                    return Clutter.EVENT_PROPAGATE;

                if (which === 'source') {
                    sourceLang = opt.code;
                } else {
                    targetLang = opt.code;
                }
                closePicker();
                if (inputEntry.get_text().trim() !== '') {
                    performTranslation(inputEntry.get_text());
                }
                return Clutter.EVENT_STOP;
            });

            pickerBox.add_child(btn);
        });

        pickerBox.visible = true;
        updateLangButtons();
    }

    function performTranslation(rawText) {
        if (isActorDestroyed(container)) return;
        const text = (rawText || '').trim();

        if (text === '') {
            lastTranslatedText = '';
            isTranslating = false;
            outputLabel.set_text('—');
            statusLabel.set_text(formatLangLabel(targetLang));
            copyBtn.visible = false;
            return;
        }

        isTranslating = true;
        statusLabel.set_text('Translating…');
        copyBtn.visible = false;

        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sourceLang)}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
        const message = Soup.Message.new('GET', url);

        if (!message) {
            isTranslating = false;
            statusLabel.set_text('Error');
            outputLabel.set_text('Invalid request URL.');
            return;
        }

        httpSession.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            null,
            (session, result) => {
                if (isActorDestroyed(container)) return;
                isTranslating = false;

                try {
                    const bytes = session.send_and_read_finish(result);
                    if (message.get_status() !== Soup.Status.OK) {
                        statusLabel.set_text('Network error');
                        outputLabel.set_text(`HTTP ${message.get_status()}`);
                        return;
                    }

                    const rawJson = decoder.decode(bytes.get_data());
                    const parsed = JSON.parse(rawJson);

                    if (Array.isArray(parsed) && Array.isArray(parsed[0])) {
                        const translated = parsed[0]
                            .map(chunk => (Array.isArray(chunk) && chunk[0]) ? chunk[0] : '')
                            .join('');
                        const detectedLang = typeof parsed[2] === 'string' ? parsed[2] : null;
                        lastTranslatedText = translated;
                        outputLabel.set_text(translated || '—');
                        if (sourceLang === 'auto' && detectedLang) {
                            statusLabel.set_text(`${formatLangLabel(detectedLang)} → ${formatLangLabel(targetLang)}`);
                        } else {
                            statusLabel.set_text(formatLangLabel(targetLang));
                        }
                        copyBtn.visible = translated.length > 0;
                    } else {
                        statusLabel.set_text('Error');
                        outputLabel.set_text('Unexpected response.');
                    }
                } catch (e) {
                    if (!isActorDestroyed(container)) {
                        statusLabel.set_text('Offline / Error');
                        outputLabel.set_text('Could not translate.');
                        console.debug('[TranslatorWidget] Translation failed:', e);
                    }
                }
            }
        );
    }

    function scheduleTranslation() {
        if (debounceTimerId) {
            GLib.Source.remove(debounceTimerId);
            debounceTimerId = null;
        }
        const currentText = inputEntry.get_text();
        clearBtn.visible = currentText.length > 0;

        if (currentText.trim() === '') {
            performTranslation('');
            return;
        }

        debounceTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEBOUNCE_MS, () => {
            debounceTimerId = null;
            performTranslation(inputEntry.get_text());
            return GLib.SOURCE_REMOVE;
        });
    }

    // ── Eseménykezelők ──
    const textChangedId = inputEntry.clutter_text.connect('text-changed', () => {
        scheduleTranslation();
    });

    const activateId = inputEntry.clutter_text.connect('activate', () => {
        if (debounceTimerId) {
            GLib.Source.remove(debounceTimerId);
            debounceTimerId = null;
        }
        performTranslation(inputEntry.get_text());
    });

    sourceBtn.connect('button-press-event', (_actor, event) => {
        if (event.get_button() !== BUTTON_PRIMARY || container.actionOverlay)
            return Clutter.EVENT_PROPAGATE;
        openPicker('source');
        return Clutter.EVENT_STOP;
    });

    targetBtn.connect('button-press-event', (_actor, event) => {
        if (event.get_button() !== BUTTON_PRIMARY || container.actionOverlay)
            return Clutter.EVENT_PROPAGATE;
        openPicker('target');
        return Clutter.EVENT_STOP;
    });

    swapBtn.connect('button-press-event', (_actor, event) => {
        if (event.get_button() !== BUTTON_PRIMARY || container.actionOverlay)
            return Clutter.EVENT_PROPAGATE;
        const prevSource = sourceLang;
        sourceLang = targetLang;
        targetLang = prevSource === 'auto' ? 'en' : prevSource;
        closePicker();
        if (inputEntry.get_text().trim() !== '') {
            performTranslation(inputEntry.get_text());
        }
        return Clutter.EVENT_STOP;
    });

    clearBtn.connect('button-press-event', (_actor, event) => {
        if (event.get_button() !== BUTTON_PRIMARY || container.actionOverlay)
            return Clutter.EVENT_PROPAGATE;
        inputEntry.set_text('');
        performTranslation('');
        return Clutter.EVENT_STOP;
    });

    copyBtn.connect('button-press-event', (_actor, event) => {
        if (event.get_button() !== BUTTON_PRIMARY || container.actionOverlay || !lastTranslatedText)
            return Clutter.EVENT_PROPAGATE;

        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, lastTranslatedText);
        statusLabel.set_text('Copied!');

        if (copyResetTimerId) {
            GLib.Source.remove(copyResetTimerId);
        }
        copyResetTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1400, () => {
            copyResetTimerId = null;
            if (!isActorDestroyed(container) && !isTranslating) {
                statusLabel.set_text(formatLangLabel(targetLang));
            }
            return GLib.SOURCE_REMOVE;
        });

        return Clutter.EVENT_STOP;
    });

    // Memóriaszivárgás elleni takarítás
    container.connect('destroy', () => {
        clearTimers();
        httpSession.abort();
        if (inputEntry && !isActorDestroyed(inputEntry)) {
            inputEntry.clutter_text.disconnect(textChangedId);
            inputEntry.clutter_text.disconnect(activateId);
        }
    });

    // ── Reszponzív stílusozás ──
    function applyScale(newScale) {
        scale = newScale;
        const px = (v) => Math.max(1, Math.round(v * scale));

        const titleFontSize = Math.max(11, px(13));
        const badgeFontSize = Math.max(10, px(11));
        const inputFontSize = Math.max(11, px(13));
        const outputFontSize = Math.max(12, px(14));
        const cardRadius = Math.max(6, px(10));
        const cardPadding = Math.max(6, px(9));
        const outerPad = Math.max(8, px(11));
        const gap = Math.max(4, px(6));

        const cardBg = cssColorToRgba(textColor, cardBgAlpha);
        const cardBorder = cssColorToRgba(textColor, cardBorderAlpha);

        contentBox.style = `padding: ${outerPad}px; spacing: ${gap}px;`;

        headerBox.style = `margin-bottom: ${px(1)}px;`;
        headerIcon.icon_size = px(16);
        headerIcon.style = `color: ${textColor}; margin-right: ${px(6)}px;`;
        headerLabel.style = `${fontCss}color: ${textColor}; font-size: ${titleFontSize}px; font-weight: bold; opacity: 0.9;`;

        langBar.style = `spacing: ${px(6)}px;`;
        const langBtnStyle = `${fontCss}color: ${textColor}; font-size: ${badgeFontSize}px; font-weight: bold; `
            + `background-color: ${cardBg}; `
            + `border: 1px solid ${cardBorder}; `
            + `border-radius: ${Math.max(5, px(7))}px; `
            + `padding: ${px(4)}px ${px(6)}px;`;
        sourceBtn.style = langBtnStyle;
        targetBtn.style = langBtnStyle;

        swapBtn.style = `${fontCss}color: ${textColor}; font-size: ${badgeFontSize}px; font-weight: bold; `
            + `background-color: ${cssColorToRgba(accentHex, 0.2)}; `
            + `border: 1px solid ${cssColorToRgba(accentHex, 0.35)}; `
            + `border-radius: ${Math.max(5, px(7))}px; `
            + `padding: ${px(4)}px ${px(10)}px;`;

        pickerBox.style = `background-color: ${cardBg}; `
            + `border: 1px solid ${cardBorder}; `
            + `border-radius: ${Math.max(5, px(8))}px; `
            + `padding: ${px(3)}px; spacing: ${px(2)}px;`;

        inputBox.style = `background-color: ${cardBg}; `
            + `border: 1px solid ${cardBorder}; `
            + `border-radius: ${cardRadius}px; `
            + `padding: ${px(4)}px ${cardPadding}px;`;

        inputEntry.style = `${fontCss}color: ${textColor}; font-size: ${inputFontSize}px; `
            + `background-color: transparent; border: none; box-shadow: none; padding: ${px(2)}px 0;`;

        clearBtn.child.icon_size = Math.max(12, px(14));
        clearBtn.style = `padding: ${px(2)}px;`;

        outputBox.style = `background-color: ${cardBg}; `
            + `border: 1px solid ${cardBorder}; `
            + `border-radius: ${cardRadius}px; `
            + `padding: ${cardPadding}px; spacing: ${px(4)}px;`;

        statusLabel.style = `${fontCss}color: ${textColor}; font-size: ${badgeFontSize}px; font-weight: bold; opacity: ${LABEL_OPACITY};`;
        copyBtn.child.icon_size = Math.max(12, px(14));
        copyBtn.style = `padding: ${px(2)}px;`;

        outputLabel.style = `${fontCss}color: ${textColor}; font-size: ${outputFontSize}px;`;
    }

    applyScale(scale);

    attachResponsiveScaler(container, BASE_CONTAINER_WIDTH_PX, BASE_CONTAINER_HEIGHT_PX, (_ratio, w, h) => {
        if (isActorDestroyed(container)) return;
        applyScale(Math.max(0.65, Math.min(w / BASE_CONTAINER_WIDTH_PX, h / BASE_CONTAINER_HEIGHT_PX)));
    });

    return container;
}