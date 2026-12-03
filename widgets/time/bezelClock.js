import St from 'gi://St';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Cairo from 'gi://cairo';

import {
    resolveExplicitFontFamily,
    resolveWidgetForegroundColor,
} from '../../utils/widgetUtils.js';

import {
    createWidgetContainer,
    registerWidgetCleanup,
    attachResponsiveScaler,
} from '../../shell/widgetUIUtils.js';

import { isActorDestroyed } from '../../utils/actorLifecycle.js';

const BASE_SIZE_PX = 200;
const TICK_COUNT = 60;

function parseRgbaColor(colorStr) {
    if (!colorStr || typeof colorStr !== 'string')
        return { r: 1, g: 1, b: 1, a: 1 };

    const rgbaMatch = colorStr.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (rgbaMatch) {
        return {
            r: Math.min(255, Number(rgbaMatch[1])) / 255,
            g: Math.min(255, Number(rgbaMatch[2])) / 255,
            b: Math.min(255, Number(rgbaMatch[3])) / 255,
            a: rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1,
        };
    }

    const hex = colorStr.replace('#', '').trim();
    if (hex.length === 3 || hex.length === 4) {
        const r = parseInt(hex[0] + hex[0], 16) / 255;
        const g = parseInt(hex[1] + hex[1], 16) / 255;
        const b = parseInt(hex[2] + hex[2], 16) / 255;
        const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
        return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16) / 255;
        const g = parseInt(hex.slice(2, 4), 16) / 255;
        const b = parseInt(hex.slice(4, 6), 16) / 255;
        const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        return { r, g, b, a };
    }
    return { r: 1, g: 1, b: 1, a: 1 };
}

/**
 * Lekerekített téglalap peremén futó 60 rovátka geometriája.
 * i = 0 a felső él közepe (12 óra), az óramutató járásával megegyezően halad.
 */
function roundedRectTickPoint(w, h, cornerR, inset, tNorm) {
    const rw = Math.max(10, w - 2 * inset);
    const rh = Math.max(10, h - 2 * inset);
    const r = Math.max(0, Math.min(cornerR, rw / 2, rh / 2));

    const straightTop = rw - 2 * r;
    const straightRight = rh - 2 * r;
    const straightBottom = rw - 2 * r;
    const straightLeft = rh - 2 * r;
    const arcLen = (Math.PI / 2) * r;

    const perimeter = straightTop + straightRight + straightBottom + straightLeft + 4 * arcLen;
    // Indulás a felső él közepétől (12 óra)
    let d = ((tNorm % 1) + 1) % 1 * perimeter;

    const segments = [
        // 1. Felső él jobb fele
        { len: straightTop / 2, fn: s => ({ x: inset + rw / 2 + s, y: inset, nx: 0, ny: -1 }) },
        // 2. Jobb felső sarokív
        {
            len: arcLen,
            fn: s => {
                const a = -Math.PI / 2 + (s / r);
                const cx = inset + rw - r;
                const cy = inset + r;
                return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
            },
        },
        // 3. Jobb él
        { len: straightRight, fn: s => ({ x: inset + rw, y: inset + r + s, nx: 1, ny: 0 }) },
        // 4. Jobb alsó sarokív
        {
            len: arcLen,
            fn: s => {
                const a = 0 + (s / r);
                const cx = inset + rw - r;
                const cy = inset + rh - r;
                return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
            },
        },
        // 5. Alsó él
        { len: straightBottom, fn: s => ({ x: inset + rw - r - s, y: inset + rh, nx: 0, ny: 1 }) },
        // 6. Bal alsó sarokív
        {
            len: arcLen,
            fn: s => {
                const a = Math.PI / 2 + (s / r);
                const cx = inset + r;
                const cy = inset + rh - r;
                return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
            },
        },
        // 7. Bal él
        { len: straightLeft, fn: s => ({ x: inset, y: inset + rh - r - s, nx: -1, ny: 0 }) },
        // 8. Bal felső sarokív
        {
            len: arcLen,
            fn: s => {
                const a = Math.PI + (s / r);
                const cx = inset + r;
                const cy = inset + r;
                return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, nx: Math.cos(a), ny: Math.sin(a) };
            },
        },
        // 9. Felső él bal fele
        { len: straightTop / 2, fn: s => ({ x: inset + r + s, y: inset, nx: 0, ny: -1 }) },
    ];

    for (const seg of segments) {
        if (d <= seg.len || seg === segments[segments.length - 1])
            return seg.fn(Math.min(d, seg.len));
        d -= seg.len;
    }
    return { x: inset + rw / 2, y: inset, nx: 0, ny: -1 };
}

export function createBezelClockNode(config, width, height, xPosition, yPosition) {
    const rawFont = resolveExplicitFontFamily(config) || '';
    const cleanFontFamily = rawFont.replace(/['"]/g, '').split(',')[0].trim();
    const fontCss = cleanFontFamily ? `font-family: '${cleanFontFamily}'; ` : '';

    const textColor = resolveWidgetForegroundColor(config);
    const parsedColor = parseRgbaColor(textColor);
    const containerRadius = Number.isFinite(config.cornerRadius) ? config.cornerRadius : 22;
    const container = createWidgetContainer(config, width, height, xPosition, yPosition);

    let scale = Math.max(0.65, Math.min(width / BASE_SIZE_PX, height / BASE_SIZE_PX));
    let currentSecond = 0;
    let timerId = null;

    // 1. réteg: Cairo vászon a 60 másodperc-rovátkához
    const bezelCanvas = new St.DrawingArea({
        x_expand: true,
        y_expand: true,
    });

    bezelCanvas.connect('repaint', (area) => {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        if (w <= 0 || h <= 0) {
            cr.$dispose();
            return;
        }

        cr.setOperator(Cairo.Operator.CLEAR);
        cr.paint();
        cr.setOperator(Cairo.Operator.OVER);

        const inset = Math.max(8, Math.round(10 * scale));
        const tickLenBase = Math.max(7, Math.round(10 * scale));
        const tickWidth = Math.max(1.4, 1.8 * scale);
        const cornerR = Math.max(10, containerRadius - inset * 0.6);

        cr.setLineCap(Cairo.LineCap.ROUND);

        for (let i = 0; i < TICK_COUNT; i++) {
            const pt = roundedRectTickPoint(w, h, cornerR, inset, i / TICK_COUNT);

            // Távolság az aktuális másodperctől visszafelé (0 = aktuális mp, 1..4 = csóva)
            const diff = (currentSecond - i + TICK_COUNT) % TICK_COUNT;
            const isMajor = (i % 5 === 0);

            let alpha = isMajor ? 0.32 : 0.18;
            let len = isMajor ? tickLenBase * 1.15 : tickLenBase;
            let lw = isMajor ? tickWidth * 1.15 : tickWidth;

            if (diff === 0) {
                alpha = 0.98;
                len = tickLenBase * 1.25;
                lw = tickWidth * 1.35;
            } else if (diff === 1) {
                alpha = 0.65;
            } else if (diff === 2) {
                alpha = 0.42;
            } else if (diff === 3) {
                alpha = 0.28;
            }

            cr.setSourceRGBA(parsedColor.r, parsedColor.g, parsedColor.b, alpha * parsedColor.a);
            cr.setLineWidth(lw);

            const x1 = pt.x;
            const y1 = pt.y;
            const x2 = pt.x - pt.nx * len;
            const y2 = pt.y - pt.ny * len;

            cr.moveTo(x1, y1);
            cr.lineTo(x2, y2);
            cr.stroke();
        }

        cr.$dispose();
    });

    // 2. réteg: Középső digitális óra kijelzés
    const timeBox = new St.BoxLayout({
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_expand: true,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });

    const hourLabel = new St.Label({
        text: '00',
        y_align: Clutter.ActorAlign.CENTER,
    });
    const colonLabel = new St.Label({
        text: ':',
        y_align: Clutter.ActorAlign.CENTER,
    });
    const minLabel = new St.Label({
        text: '00',
        y_align: Clutter.ActorAlign.CENTER,
    });

    timeBox.add_child(hourLabel);
    timeBox.add_child(colonLabel);
    timeBox.add_child(minLabel);

    container.add_child(bezelCanvas);
    container.add_child(timeBox);

    function updateTime() {
        if (isActorDestroyed(container))
            return GLib.SOURCE_REMOVE;

        const now = GLib.DateTime.new_now_local();
        if (now) {
            hourLabel.set_text(now.format('%H'));
            minLabel.set_text(now.format('%M'));
            currentSecond = now.get_second();
            bezelCanvas.queue_repaint();
        }
        return GLib.SOURCE_CONTINUE;
    }

    function applyScale(newScale) {
        scale = newScale;
        const fontSize = Math.max(22, Math.round(42 * scale));
        const colonGap = Math.max(2, Math.round(4 * scale));

        const numStyle = `${fontCss}color: ${textColor}; font-size: ${fontSize}px; font-weight: 800; font-feature-settings: "tnum";`;
        hourLabel.set_style(numStyle);
        minLabel.set_style(numStyle);
        colonLabel.set_style(`${numStyle} margin: 0 ${colonGap}px; opacity: 0.9;`);

        bezelCanvas.queue_repaint();
    }

    applyScale(scale);
    updateTime();

    timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, updateTime);

    registerWidgetCleanup(container, () => {
        if (timerId) {
            GLib.Source.remove(timerId);
            timerId = null;
        }
    });

    attachResponsiveScaler(container, BASE_SIZE_PX, BASE_SIZE_PX, (_ratio, w, h) => {
        if (isActorDestroyed(container)) return;
        applyScale(Math.max(0.65, Math.min(w / BASE_SIZE_PX, h / BASE_SIZE_PX)));
    });

    return container;
}