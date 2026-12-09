import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { DEFAULT_PANEL_HEIGHT_PX } from './constants.js';

export function getWidgetsForMonitor(widgets, effectiveMonitorIndex, isEachMode = false) {
    if (effectiveMonitorIndex === null || effectiveMonitorIndex === undefined) return widgets;

    const monitors = Main.layoutManager.monitors;
    const primaryMon = Main.layoutManager.primaryMonitor;
    const primaryIndex = monitors.length ? Math.max(0, monitors.indexOf(primaryMon)) : 0;
    const isTargetingPrimaryMonitor = (effectiveMonitorIndex === primaryIndex);

    return widgets.filter(widget => {
        if (!widget.monitor || widget.monitor === 'global') {
            return isEachMode ? isTargetingPrimaryMonitor : true;
        }
        if (widget.monitor === 'primary') {
            return isTargetingPrimaryMonitor;
        }
        const monitorIndex = parseInt(widget.monitor, 10);
        if (!isNaN(monitorIndex)) {
            return monitorIndex === effectiveMonitorIndex;
        }
        return true;
    });
}

export function getPanelHeight() {
    if (Main.panel.height > 0)
        return Main.panel.height;
    if (Main.layoutManager.panelBox.height > 0)
        return Main.layoutManager.panelBox.height;
    return DEFAULT_PANEL_HEIGHT_PX;
}

function resolveMonitorIndex(targetMonitorIndex, settings) {
    const monitorSetting = settings ? (settings.get_string('global-monitor') || 'primary') : 'primary';
    const nMonitors = Main.layoutManager.monitors.length;
    if (nMonitors === 0) return null;

    const safePrimary = (Main.layoutManager.primaryIndex >= 0 && Main.layoutManager.primaryIndex < nMonitors)
        ? Main.layoutManager.primaryIndex
        : 0;

    if (monitorSetting === 'primary') {
        return safePrimary;
    }

    if (monitorSetting === 'all') {
        return null;
    }

    if (targetMonitorIndex !== null && typeof targetMonitorIndex === 'number') {
        if (targetMonitorIndex >= 0 && targetMonitorIndex < nMonitors) {
            return targetMonitorIndex;
        }
    }

    const monitorIndex = parseInt(monitorSetting, 10);
    if (!isNaN(monitorIndex) && monitorIndex >= 0 && monitorIndex < nMonitors) {
        return monitorIndex;
    }

    return safePrimary;
}

export function getTargetMonitor(targetMonitorIndex, settings) {
    const monitors = Main.layoutManager.monitors;
    if (!monitors || monitors.length === 0) return null;

    const index = resolveMonitorIndex(targetMonitorIndex, settings);
    if (index === null) return null;

    const mon = monitors[index];
    if (!mon || mon.width <= 0 || mon.height <= 0) return null;

    return {
        geom: { x: mon.x, y: mon.y, width: mon.width, height: mon.height },
        index,
    };
}

export function getEffectiveMonitorIndex(targetMonitorIndex, settings) {
    return resolveMonitorIndex(targetMonitorIndex, settings);
}
