'use strict';

// Extract icon files from asar to userData on startup. This avoids relying on
// app.asar.unpacked which NSIS silent updates can fail to properly recreate.
// Electron's patched fs reads from asar transparently; we write to real disk.

const { app, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { IS_MAC, IS_LINUX, INSTALL_CHANNEL, USER_DATA } = require('./constants');

const APP_DIR = path.join(__dirname, '..');
const ICONS_DIR = path.join(USER_DATA, 'icons');
const APP_ICON_DIR = path.join(ICONS_DIR, 'app');

function copyDir(src, dest) {
    try {
        fs.mkdirSync(dest, { recursive: true });
        for (const file of fs.readdirSync(src)) {
            fs.writeFileSync(path.join(dest, file), fs.readFileSync(path.join(src, file)));
        }
    } catch {}
}

function ensureIconsExtracted() {
    const versionFile = path.join(ICONS_DIR, '.version');
    const currentVersion = app.getVersion();

    try {
        if (fs.existsSync(versionFile) &&
            fs.readFileSync(versionFile, 'utf8') === currentVersion) {
            return; // Already extracted for this version
        }
    } catch {}

    copyDir(path.join(APP_DIR, 'build', 'app-icon'), APP_ICON_DIR);
    copyDir(path.join(APP_DIR, 'build', 'tray'), path.join(ICONS_DIR, 'tray'));
    // The variants older versions extracted.
    try { fs.rmSync(path.join(ICONS_DIR, 'variants'), { recursive: true, force: true }); } catch {}

    try { fs.writeFileSync(versionFile, currentVersion); } catch {}
}

function buildMultiSizeIcon(iconDir) {
    // Build a nativeImage with multiple size representations.
    // Windows uses the appropriate size for each context (taskbar=32, alt-tab=64, etc.)
    const sizes = [16, 32, 48, 64, 256];
    let img = null;

    for (const size of sizes) {
        const p = path.join(iconDir, `icon-${size}.png`);
        if (!fs.existsSync(p)) continue;

        if (!img) {
            img = nativeImage.createFromPath(p);
        } else {
            img.addRepresentation({ width: size, height: size, filename: p });
        }
    }

    return img;
}

/**
 * Puts the app icon where the system looks for it: the Windows .ico our shortcuts point
 * at, and the AppImage's desktop entry.
 */
function applyIcon() {
    if (process.platform === 'win32') {
        const srcIco = path.join(APP_ICON_DIR, 'icon.ico');
        const fixedIco = path.join(USER_DATA, 'app-icon.ico');
        if (fs.existsSync(srcIco)) {
            try { fs.copyFileSync(srcIco, fixedIco); } catch {}
        }
    }

    if (IS_LINUX) installLinuxDesktopIcon(APP_ICON_DIR);
}

function installLinuxDesktopIcon(iconDir) {
    // Only AppImage lacks system-installed .desktop/icons. RPM installs
    // (electron-builder /opt/Lala or Copr /usr/lib/lala) ship a valid
    // /usr/share/applications/lala-desktop.desktop — a user-level override
    // written here would shadow it with an absolute Exec path that goes
    // stale after an upgrade, making the launcher entry vanish.
    if (INSTALL_CHANNEL !== 'appimage') return;

    const home = os.homedir();
    const sizes = [16, 32, 48, 64, 256];

    // Copy the PNGs to the user's hicolor theme (overrides system icons)
    for (const size of sizes) {
        const src = path.join(iconDir, `icon-${size}.png`);
        if (!fs.existsSync(src)) continue;

        const destDir = path.join(home, '.local', 'share', 'icons',
            'hicolor', `${size}x${size}`, 'apps');
        try {
            fs.mkdirSync(destDir, { recursive: true });
            fs.copyFileSync(src, path.join(destDir, 'lala-desktop.png'));
        } catch (_) { /* best-effort */ }
    }

    // Write .desktop override (especially needed for AppImage where no system .desktop exists)
    const appsDir = path.join(home, '.local', 'share', 'applications');
    try {
        fs.mkdirSync(appsDir, { recursive: true });
        const execPath = process.env.APPIMAGE || process.execPath;
        fs.writeFileSync(path.join(appsDir, 'lala-desktop.desktop'),
            `[Desktop Entry]\nName=Lala\nComment=Voice & Video Chat\nExec="${execPath}" %U\nIcon=lala-desktop\nType=Application\nCategories=Network;\nStartupWMClass=lala-desktop\nTerminal=false\n`);
    } catch (_) { /* best-effort */ }

    // Update icon cache (best-effort, commands may not be installed)
    const hicolorDir = path.join(home, '.local', 'share', 'icons', 'hicolor');
    execFile('gtk-update-icon-cache', ['-f', '-t', hicolorDir], () => {});
    execFile('update-desktop-database', [appsDir], () => {});
}

// ─── Window and Tray Icons ───────────────────────────────────────────────────

function getInitialWindowIcon() {
    // On Windows, prefer the fixed .ico in userData (written by applyIcon on a previous run)
    if (process.platform === 'win32') {
        for (const ico of [path.join(USER_DATA, 'app-icon.ico'), path.join(APP_ICON_DIR, 'icon.ico')]) {
            if (fs.existsSync(ico)) return nativeImage.createFromPath(ico);
        }
    }

    const icon = buildMultiSizeIcon(APP_ICON_DIR);
    if (icon) return icon;
    // Fallback to default build icon
    const fallbackPath = path.join(APP_DIR, 'build', 'icon.png');
    if (fs.existsSync(fallbackPath)) return nativeImage.createFromPath(fallbackPath);
    return undefined;
}

function getTrayIcon() {
    // Platform-aware tray icon selection
    const trayDir = path.join(ICONS_DIR, 'tray');

    if (IS_MAC) {
        // macOS uses Template images (auto-adapts to dark/light menu bar)
        const templatePath = path.join(trayDir, 'trayTemplate-16.png');
        if (fs.existsSync(templatePath)) {
            const img = nativeImage.createFromPath(templatePath);
            // Load @2x for Retina
            const retina = path.join(trayDir, 'trayTemplate-16@2x.png');
            if (fs.existsSync(retina)) {
                img.addRepresentation({ scaleFactor: 2, filename: retina });
            }
            img.setTemplateImage(true);
            return img;
        }
    }

    // Windows — build nativeImage with 16px + 32px (high DPI) representations
    if (process.platform === 'win32') {
        const p16 = path.join(trayDir, 'tray-16.png');
        const p32 = path.join(trayDir, 'tray-32.png');
        if (fs.existsSync(p16)) {
            const img = nativeImage.createFromPath(p16);
            if (fs.existsSync(p32)) {
                img.addRepresentation({ scaleFactor: 2, filename: p32 });
            }
            return img;
        }
    }

    // Linux — use largest available colored icon
    const sizes = [48, 32, 24, 16];
    for (const size of sizes) {
        const p = path.join(trayDir, `tray-${size}.png`);
        if (fs.existsSync(p)) return nativeImage.createFromPath(p);
    }

    // Ultimate fallback — use app icon
    const appIcon = path.join(APP_DIR, 'build', 'icon.png');
    if (fs.existsSync(appIcon)) {
        return nativeImage.createFromPath(appIcon).resize({ width: 32, height: 32 });
    }

    return null;
}

module.exports = {
    ensureIconsExtracted,
    applyIcon,
    getInitialWindowIcon,
    getTrayIcon,
};
