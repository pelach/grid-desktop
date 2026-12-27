import Gio from 'gi://Gio';

function isMountActuallyActive(uri) {
    return Boolean(uri);
}

export function getNetworkLocationIcons() {
    const icons = [];
    try {
        const mounts = Gio.VolumeMonitor.get().get_mounts();
        mounts.forEach(mount => {
            const root = mount.get_root();
            if (!root) return;

            const uri = root.get_uri();
            // Csak akkor lépünk tovább, ha NEM lokális fájlrendszer (nem file://)
            if (!uri || uri.startsWith('file://'))
                return;

            if (!isMountActuallyActive(uri))
                return;

            icons.push({
                name: mount.get_name(),
                uri: uri,
                icon: mount.get_icon() ? mount.get_icon().to_string() : 'network-server',
                isSpecial: true,
                isMount: true,
            });
        });
    } catch (e) {}

    return icons;
}