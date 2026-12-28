import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { getWidgets, saveWidgets, calculateGridDimensions, COLUMNS_COUNT } from './widgetUtils.js';
import { getMountedDeviceIcons } from './mountedDeviceIcons.js';
import { getNetworkLocationIcons } from './networkLocationIcons.js';
import { getTargetMonitor, getPanelHeight } from '../desktopGrid/helpers.js';
import { DesktopGrid } from '../desktopGrid/index.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';


let _DesktopAppInfo = null;
try {
    const GioUnix = (await import('gi://GioUnix')).default;
    if (GioUnix?.DesktopAppInfo) {
        _DesktopAppInfo = GioUnix.DesktopAppInfo;
    }
} catch (e) {}
if (!_DesktopAppInfo) {
    _DesktopAppInfo = Gio.DesktopAppInfo;
}


const TAG_KEYS = ['Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Gray'];

function syncDesktopTagSymlinks(gfile) {
    try {
        const path = gfile.get_path();
        if (!path) return;

        // Külön try-catch az attribútum lekérdezésre: ha törölték az xattr-t,
        // a query_info hibát dobhat, de nekünk akkor is tovább kell mennünk üres listával!
        let raw = '';
        try {
            const info = gfile.query_info('xattr::user.xdg.tags', Gio.FileQueryInfoFlags.NONE, null);
            raw = info.get_attribute_string('xattr::user.xdg.tags') || '';
        } catch (e) {
            raw = '';
        }

        const activeTags = new Set(raw.split(',').map(t => t.trim()).filter(Boolean));
        const baseDir = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share', 'grid-desktop', 'tags']);
        const fileName = GLib.path_get_basename(path);

        for (const key of TAG_KEYS) {
            const tagDir = GLib.build_filenamev([baseDir, key]);
            GLib.mkdir_with_parents(tagDir, 0o755);
            const linkPath = GLib.build_filenamev([tagDir, fileName]);
            const linkFile = Gio.File.new_for_path(linkPath);

            if (activeTags.has(key)) {
                if (!GLib.file_test(linkPath, GLib.FileTest.IS_SYMLINK) && !GLib.file_test(linkPath, GLib.FileTest.EXISTS)) {
                    linkFile.make_symbolic_link(path, null);
                }
            } else {
                // Célzottan a symlinket nézzük (IS_SYMLINK), és töröljük
                if (GLib.file_test(linkPath, GLib.FileTest.IS_SYMLINK)) {
                    linkFile.delete(null);
                }
            }
        }
    } catch (e) {}
}

function getThumbnailForUri(uri) {
    try {
        const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, uri, -1);
        const home = GLib.get_home_dir();
        const candidatePaths = [
            GLib.build_filenamev([home, '.cache', 'thumbnails', 'large', `${checksum}.png`]),
            GLib.build_filenamev([home, '.cache', 'thumbnails', 'normal', `${checksum}.png`]),
        ];

        for (const p of candidatePaths) {
            if (GLib.file_test(p, GLib.FileTest.EXISTS)) {
                return p;
            }
        }
    } catch (e) {}
    return null;
}

let _monitor = null;
let _monitorTimeoutId = null;
let _mountIdleId = 0;
let _initialIdleId = 0;
let _sleepTimerIds = [];
let _trashMonitor = null;
let _trashSignalId = 0;
let _volumeMonitor = null;
let _mountSignals = [];
let _loginManager = null;
let _sleepSignalId = 0;

function _clearSleepTimers() {
    if (_sleepTimerIds.length > 0) {
        _sleepTimerIds.forEach(id => GLib.Source.remove(id));
        _sleepTimerIds = [];
    }
}

export function syncDesktopIcons(settings, forceOrganize = false) {
    if (!settings) return false;

    let modified = false;
    const showDesktopIcons = settings.get_boolean('show-desktop-icons');
    let widgets = getWidgets(settings);

    if (!showDesktopIcons) {
        const countBefore = widgets.length;
        widgets = widgets.filter(w => !w.isDesktopIcon);
        if (widgets.length !== countBefore) {
            saveWidgets(settings, widgets);
            return true;
        }
        return false;
    }

    const seenIds = new Set();
    widgets.forEach((w, idx) => {
        if (!w.id || seenIds.has(w.id)) {
            w.id = `widget-desktop-fixed-${Date.now()}-${idx}`;
            modified = true;
        } else {
            seenIds.add(w.id);
        }
    });

    const desktopPath = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP) || `${GLib.get_home_dir()}/Desktop`;
    const directory = Gio.File.new_for_path(desktopPath);

    const showLabels = settings.get_boolean('desktop-icons-show-labels');
    const size = 1;

    const showHome = settings.get_boolean('desktop-icons-show-home');
    const showTrash = settings.get_boolean('desktop-icons-show-trash');
    const showMounts = settings.get_boolean('desktop-icons-show-mounts');
    const showNetworks = settings.get_boolean('desktop-icons-show-networks');

    const globalMonitorSetting = settings.get_string('global-monitor') || 'primary';
    const targetMonitor = (globalMonitorSetting === 'each' || globalMonitorSetting === 'all')
        ? 'primary'
        : globalMonitorSetting;

    let cols, rows;
    const monitors = Main.layoutManager?.monitors || [];
    const rawPrimary = Main.layoutManager?.primaryIndex ?? 0;
    const primaryIdx = (rawPrimary >= 0 && rawPrimary < monitors.length) ? rawPrimary : 0;
    const grids = DesktopGrid._activeInstances ? [...DesktopGrid._activeInstances] : [];
    const activeGrid = grids.find(g => g.targetMonitorIndex === primaryIdx || g.targetMonitorIndex === null) || grids[0];

    if (activeGrid && activeGrid.gridCols > 0 && activeGrid.gridRows > 0) {
        cols = activeGrid.gridCols;
        rows = activeGrid.gridRows;
    } else {
        const target = getTargetMonitor(null, settings);
        const panelHeight = getPanelHeight();
        const currentW = target ? target.geom.width : (global.stage ? global.stage.width : 1920);
        const currentH = target
            ? (target.geom.height - ((target.index === primaryIdx) ? panelHeight : 0))
            : ((global.stage ? global.stage.height : 1080) - panelHeight);

        const cellSize = settings.get_int('grid-cell-size') || 80;
        const gridGap = settings.get_int('grid-gap-size') || 16;
        const gridDimensions = calculateGridDimensions(currentW, currentH, COLUMNS_COUNT, cellSize, gridGap);
        cols = gridDimensions.gridCols;
        rows = gridDimensions.gridRows;
    }

    let currentFiles = [];

    if (showHome) {
        currentFiles.push({
            name: GLib.get_user_name() || 'Home',
            uri: Gio.File.new_for_path(GLib.get_home_dir()).get_uri(),
            icon: 'user-home',
            isSpecial: true,
        });
    }

    if (showTrash) {
        const trashFile = Gio.File.new_for_uri('trash:///');
        let trashIcon = 'user-trash';
        try {
            const trashInfo = trashFile.query_info('trash::item-count', Gio.FileQueryInfoFlags.NONE, null);
            const count = trashInfo.get_attribute_uint32('trash::item-count');
            if (count > 0) {
                trashIcon = 'user-trash-full';
            }
        } catch (e) {}

        currentFiles.push({
            name: 'Trash',
            uri: 'trash:///',
            icon: trashIcon,
            isSpecial: true,
        });
    }

    if (showMounts)
        currentFiles.push(...getMountedDeviceIcons());
    if (showNetworks)
        currentFiles.push(...getNetworkLocationIcons());

    try {
        const enumerator = directory.enumerate_children(
            'standard::name,standard::display-name,standard::icon,standard::type',
            Gio.FileQueryInfoFlags.NONE,
            null
        );
        try {
            let info;
            while ((info = enumerator.next_file(null)) !== null) {
                const fileName = info.get_name();
                if (fileName.startsWith('.')) continue;

                const childFile = directory.get_child(fileName);
                let displayName = info.get_display_name() || fileName;
                let iconString = info.get_icon() ? info.get_icon().to_string() : 'text-x-generic';
                let isDesktopEntry = false;

                const filePath = childFile.get_path();
                const fileUri = childFile.get_uri();

                const isImage = /\.(png|jpe?g|webp|gif|svg)$/i.test(fileName);
                if (isImage && filePath) {
                    iconString = filePath;
                } else {
                    const thumb = getThumbnailForUri(fileUri);
                    if (thumb) {
                        iconString = thumb;
                    }
                }

                if (fileName.endsWith('.desktop')) {
                    try {
                        const appInfo = _DesktopAppInfo?.new_from_filename
                            ? _DesktopAppInfo.new_from_filename(childFile.get_path())
                            : null;
                        if (appInfo) {
                            displayName = appInfo.get_name() || displayName;
                            const gicon = appInfo.get_icon();
                            if (gicon) {
                                iconString = gicon.to_string();

                                if (!iconString.startsWith('/')) {
                                    const userIconDir = `${GLib.get_home_dir()}/.local/share/icons/hicolor`;
                                    const sizes = ['128x128', '256x256', '48x48', '64x64', '32x32'];
                                    for (const sz of sizes) {
                                        const testPath = `${userIconDir}/${sz}/apps/${iconString}.png`;
                                        if (GLib.file_test(testPath, GLib.FileTest.EXISTS)) {
                                            iconString = testPath;
                                            break;
                                        }
                                    }
                                }
                            }
                            isDesktopEntry = true;
                        }
                    } catch (err) {}
                }

                currentFiles.push({
                    name: displayName,
                    uri: childFile.get_uri(),
                    path: childFile.get_path(),
                    icon: iconString,
                    isDesktopEntry: isDesktopEntry
                });
            }
        } finally {
            try { enumerator.close(null); } catch (e) {}
        }
    } catch (e) {
        return false;
    }

    const countBefore = widgets.length;
    widgets = widgets.filter(w => {
        if (!w.isDesktopIcon) return true;

        const isMountWidget = Boolean(
            w.isMount ||
            (w.uri && (
                w.uri.startsWith('google-drive://') ||
                w.uri.startsWith('sftp://') ||
                w.uri.startsWith('smb://') ||
                w.uri.startsWith('smb-share://') ||
                w.uri.startsWith('nfs://')
            ))
        );

        if (isMountWidget) {
            const existsInCurrent = currentFiles.some(f => f.isMount && f.uri === w.uri);
            return existsInCurrent;
        }

        return currentFiles.some(f => {
            if (f.uri === w.uri) return true;
            try {
                return decodeURIComponent(f.uri) === decodeURIComponent(w.uri) || f.name === w.name;
            } catch (e) {
                return f.name === w.name;
            }
        });
    });

    if (widgets.length !== countBefore) modified = true;

    let maxIdNum = 0;
    const prefix = 'widget-desktop-';
    widgets.forEach(w => {
        if (typeof w.id === 'string' && w.id.startsWith(prefix)) {
            const num = parseInt(w.id.slice(prefix.length), 10);
            if (!isNaN(num) && num > maxIdNum) maxIdNum = num;
        }
    });

    currentFiles.forEach(file => {
        let w = widgets.find(icon => {
            if (!icon.isDesktopIcon) return false;
            if (icon.uri === file.uri) return true;
            try {
                return decodeURIComponent(icon.uri) === decodeURIComponent(file.uri) || icon.name === file.name;
            } catch (e) {
                return icon.name === file.name;
            }
        });

        if (!w) {
            maxIdNum++;
            const newId = `${prefix}${maxIdNum}`;

            const isRight = (settings.get_enum('desktop-icons-side') === 1);
            const isVertical = (settings.get_enum('desktop-icons-direction') === 0);

            let spot = null;

            if (isVertical) {
                const startCol = isRight ? (cols - size) : 0;
                const colStep = isRight ? -1 : 1;

                for (let cStep = 0; cStep <= cols - size; cStep++) {
                    const c = startCol + (cStep * colStep);
                    for (let r = 0; r <= rows - size; r++) {
                        const isOccupied = widgets.some(other => {
                        if (other.monitor && other.monitor !== targetMonitor)
                                return false;
                            const oW = other.width || size;
                            const oH = other.height || size;
                            return c < (other.x + oW) &&
                                   (c + size) > other.x &&
                                   r < (other.y + oH) &&
                                   (r + size) > other.y;
                        });
                        if (!isOccupied) {
                            spot = { x: c, y: r };
                            break;
                        }
                    }
                    if (spot) break;
                }
            } else {
                const startCol = isRight ? (cols - size) : 0;
                const colStep = isRight ? -1 : 1;

                for (let r = 0; r <= rows - size; r++) {
                    for (let cStep = 0; cStep <= cols - size; cStep++) {
                        const c = startCol + (cStep * colStep);
                        const isOccupied = widgets.some(other => {
                            if (other.monitor && other.monitor !== targetMonitor)
                                return false;
                            const oW = other.width || size;
                            const oH = other.height || size;
                            return c < (other.x + oW) &&
                                   (c + size) > other.x &&
                                   r < (other.y + oH) &&
                                   (r + size) > other.y;
                        });
                        if (!isOccupied) {
                            spot = { x: c, y: r };
                            break;
                        }
                    }
                    if (spot) break;
                }
            }

            w = {
                id: newId,
                type: 'desktop-icon',
                isDesktopIcon: true,
                isMount: Boolean(file.isMount),
                uri: file.uri,
                name: file.name,
                icon: file.icon,
                width: size,
                height: size,
                showLabel: showLabels,
                monitor: targetMonitor,
                x: spot ? spot.x : 0,
                y: spot ? spot.y : 0
            };
            widgets.push(w);
            modified = true;
        } else {
            let updated = false;
            if (file.isSpecial && !w.isSpecial) { w.isSpecial = true; updated = true; }
            if (w.name !== file.name) { w.name = file.name; updated = true; }
            if (w.icon !== file.icon) { w.icon = file.icon; updated = true; }
            if (w.showLabel !== showLabels) { w.showLabel = showLabels; updated = true; }
            if (w.width !== size || w.height !== size) {
                w.width = size;
                w.height = size;
                updated = true;
            }
            if (!w.monitor) {
                w.monitor = targetMonitor;
                updated = true;
            }
            if (updated) modified = true;
        }
    });

    if (forceOrganize) {
        let desktopIcons = widgets.filter(w => w.isDesktopIcon);
        let otherWidgets = widgets.filter(w => !w.isDesktopIcon);

        const isRight = (settings.get_enum('desktop-icons-side') === 1);
        const isVertical = (settings.get_enum('desktop-icons-direction') === 0);

        let startX = isRight ? (cols - size) : 0;
        let curX = startX;
        let curY = 0;

        desktopIcons.forEach(icon => {
            icon.width = size;
            icon.height = size;

            let placed = false;
            let safetyCount = 0;

            while (!placed && safetyCount < 300) {
                safetyCount++;

                const overlap = otherWidgets.some(other => {
                    return curX < (other.x + other.width) &&
                           (curX + size) > other.x &&
                           curY < (other.y + other.height) &&
                           (curY + size) > other.y;
                });

                if (!overlap) {
                    icon.x = curX;
                    icon.y = curY;
                    placed = true;
                }

                if (isVertical) {
                    curY += size;
                    if (curY + size > rows) {
                        curY = 0;
                        curX = isRight ? (curX - size) : (curX + size);
                    }
                } else {
                    curX = isRight ? (curX - size) : (curX + size);
                    if (curX < 0 || (curX + size) > cols) {
                        curX = startX;
                        curY += size;
                    }
                }
            }
        });

        modified = true;
    }

    if (modified) {
        saveWidgets(settings, widgets);
    }
    return modified;
}

export function updateDesktopIconUri(settings, oldUri, newUri, newName) {
    if (!settings || !oldUri || !newUri) return;
    const widgets = getWidgets(settings);
    const target = widgets.find(w => w.isDesktopIcon && (w.uri === oldUri || decodeURIComponent(w.uri) === decodeURIComponent(oldUri)));
    if (target) {
        target.uri = newUri;
        if (newName) target.name = newName;
        saveWidgets(settings, widgets);
    }
}

export function monitorDesktop(settings, callback) {
    if (_monitor || !settings) return;

    const desktopPath = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP) || `${GLib.get_home_dir()}/Desktop`;
    const desktopFile = Gio.File.new_for_path(desktopPath);
    try {
        _monitor = desktopFile.monitor_directory(Gio.FileMonitorFlags.WATCH_MOUNTS, null);
        _monitor.connect('changed', (_monitorObj, file, _otherFile, eventType) => {
            if (eventType === Gio.FileMonitorEvent.ATTRIBUTE_CHANGED && file) {
                const changedUri = file.get_uri();
                syncDesktopTagSymlinks(file);
                if (DesktopGrid._activeInstances) {
                    DesktopGrid._activeInstances.forEach(grid => {
                        for (const [, node] of grid.widgetNodes) {
                            if (node?.widgetData?.isDesktopIcon &&
                                (node.widgetData.uri === changedUri || decodeURIComponent(node.widgetData.uri) === decodeURIComponent(changedUri))) {
                                node.refreshTags?.();
                            }
                        }
                    });
                }
                return;
            }

            if (_monitorTimeoutId) {
                GLib.Source.remove(_monitorTimeoutId);
                _monitorTimeoutId = null;
            }
            _monitorTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                _monitorTimeoutId = null;
                if (global.stage && global.stage._isGridgetsDragging) {
                    return GLib.SOURCE_REMOVE;
                }
                const modified = syncDesktopIcons(settings, false);
                if (modified && callback) callback();
                return GLib.SOURCE_REMOVE;
            });
        });
    } catch (e) {}

    try {
        const trashFile = Gio.File.new_for_uri('trash:///');
        _trashMonitor = trashFile.monitor_directory(Gio.FileMonitorFlags.WATCH_MOUNTS, null);
        _trashSignalId = _trashMonitor.connect('changed', () => {
            if (_monitorTimeoutId) {
                GLib.Source.remove(_monitorTimeoutId);
                _monitorTimeoutId = null;
            }
            _monitorTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                _monitorTimeoutId = null;
                const modified = syncDesktopIcons(settings, false);
                if (modified && callback) callback();
                return GLib.SOURCE_REMOVE;
            });
        });
    } catch (e) {}

    try {
        _volumeMonitor = Gio.VolumeMonitor.get();
        const onMountChange = () => {
            if (_monitorTimeoutId) {
                GLib.Source.remove(_monitorTimeoutId);
                _monitorTimeoutId = null;
            }
            _monitorTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                _monitorTimeoutId = null;
                if (global.stage && global.stage._isGridgetsDragging) {
                    return GLib.SOURCE_REMOVE;
                }
                const modified = syncDesktopIcons(settings, false);
                if (modified && callback) {
                    if (_mountIdleId) {
                        GLib.Source.remove(_mountIdleId);
                        _mountIdleId = 0;
                    }
                    _mountIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                        _mountIdleId = 0;
                        callback();
                        return GLib.SOURCE_REMOVE;
                    });
                }
                return GLib.SOURCE_REMOVE;
            });
        };

        _mountSignals.push(_volumeMonitor.connect('mount-added', onMountChange));
        _mountSignals.push(_volumeMonitor.connect('mount-removed', onMountChange));
        _mountSignals.push(_volumeMonitor.connect('mount-changed', onMountChange));
        _mountSignals.push(_volumeMonitor.connect('volume-changed', onMountChange));
        _mountSignals.push(_volumeMonitor.connect('volume-removed', onMountChange));
    } catch (e) {}

    try {
        Gio.DBusProxy.new_for_bus(
            Gio.BusType.SYSTEM,
            Gio.DBusProxyFlags.NONE,
            null,
            'org.freedesktop.login1',
            '/org/freedesktop/login1',
            'org.freedesktop.login1.Manager',
            null,
            (_proxy, res) => {
                try {
                    const proxy = Gio.DBusProxy.new_for_bus_finish(res);
                    if (!_monitor)
                        return;
                    _loginManager = proxy;
                    _sleepSignalId = _loginManager.connect('g-signal', (_p, _sender, [signalName, params]) => {
                        if (signalName === 'PrepareForSleep') {
                            const isSleeping = params.get_child_value(0).get_boolean();
                            if (!isSleeping) {
                                _clearSleepTimers();
                                [1000, 3000, 6000].forEach(delay => {
                                    const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
                                        _sleepTimerIds = _sleepTimerIds.filter(t => t !== id);
                                        const mod = syncDesktopIcons(settings, false);
                                        if (mod && callback) callback();
                                        return GLib.SOURCE_REMOVE;
                                    });
                                    _sleepTimerIds.push(id);
                                });
                            }
                        }
                    });
                } catch (e) {}
            }
        );
    } catch (e) {}

    if (_initialIdleId) {
        GLib.Source.remove(_initialIdleId);
        _initialIdleId = 0;
    }
    _initialIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
        _initialIdleId = 0;
        const mod = syncDesktopIcons(settings, false);
        if (mod && callback) callback();
        return GLib.SOURCE_REMOVE;
    });
}

export function stopMonitor() {
    if (_monitorTimeoutId) {
        GLib.Source.remove(_monitorTimeoutId);
        _monitorTimeoutId = null;
    }
    if (_mountIdleId) {
        GLib.Source.remove(_mountIdleId);
        _mountIdleId = 0;
    }
    if (_initialIdleId) {
        GLib.Source.remove(_initialIdleId);
        _initialIdleId = 0;
    }
    _clearSleepTimers();
    if (_monitor) {
        _monitor.cancel();
        _monitor = null;
    }
    if (_trashMonitor) {
        if (_trashSignalId) {
            _trashMonitor.disconnect(_trashSignalId);
            _trashSignalId = 0;
        }
        _trashMonitor.cancel();
        _trashMonitor = null;
    }
    if (_volumeMonitor && _mountSignals.length > 0) {
        _mountSignals.forEach(id => _volumeMonitor.disconnect(id));
        _mountSignals = [];
        _volumeMonitor = null;
    }
    if (_loginManager && _sleepSignalId) {
        _loginManager.disconnect(_sleepSignalId);
        _sleepSignalId = 0;
        _loginManager = null;
    }
}