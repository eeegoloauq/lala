'use strict';

// Window, tray, and (for AppImage) Linux desktop-entry icons.
// PNGs are read directly from build/ inside app.asar via Electron's patched fs / nativeImage,
// so no runtime extraction to userData is needed.

const { nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { IS_MAC, IS_LINUX, INSTALL_CHANNEL } = require('./constants');

const BUILD_DIR = path.join(__dirname, '..', 'build');
const ICONS_DIR = path.join(BUILD_DIR, 'icons');
const TRAY_DIR = path.join(BUILD_DIR, 'tray');
const WINDOW_ICON_SIZES = [16, 32, 48, 64, 256];

function buildMultiSizeIcon() {
    let img = null;
    for (const size of WINDOW_ICON_SIZES) {
        const p = path.join(ICONS_DIR, `${size}x${size}.png`);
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
 * Only AppImage lacks system-installed .desktop/icons (RPM packages ship
 * /usr/share/applications/lala-desktop.desktop and hicolor icons).
 * Idempotent: skips rewriting and cache refreshes when already up to date.
 */
function installAppImageDesktopEntry() {
    if (!IS_LINUX || INSTALL_CHANNEL !== 'appimage') return;

    const home = os.homedir();
    const appsDir = path.join(home, '.local', 'share', 'applications');
    const desktopPath = path.join(appsDir, 'lala-desktop.desktop');
    const hicolorDir = path.join(home, '.local', 'share', 'icons', 'hicolor');
    const scalablePath = path.join(hicolorDir, 'scalable', 'apps', 'lala-desktop.svg');

    const execPath = process.env.APPIMAGE || process.execPath;
    const expectedEntry = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=Lala',
        'Comment=Voice & Video Chat',
        `Exec="${execPath}" %U`,
        'Icon=lala-desktop',
        'Terminal=false',
        'Categories=Network;Chat;AudioVideo;',
        'StartupWMClass=lala-desktop',
        '',
    ].join('\n');

    try {
        if (fs.existsSync(desktopPath) &&
            fs.existsSync(scalablePath) &&
            fs.readFileSync(desktopPath, 'utf8') === expectedEntry) {
            return;
        }
    } catch {}

    for (const size of WINDOW_ICON_SIZES) {
        const src = path.join(ICONS_DIR, `${size}x${size}.png`);
        if (!fs.existsSync(src)) continue;
        const destDir = path.join(hicolorDir, `${size}x${size}`, 'apps');
        try {
            fs.mkdirSync(destDir, { recursive: true });
            fs.writeFileSync(path.join(destDir, 'lala-desktop.png'), fs.readFileSync(src));
        } catch {}
    }

    const svgSrc = path.join(ICONS_DIR, 'icon.svg');
    if (fs.existsSync(svgSrc)) {
        try {
            fs.mkdirSync(path.dirname(scalablePath), { recursive: true });
            fs.writeFileSync(scalablePath, fs.readFileSync(svgSrc));
        } catch {}
    }

    try {
        fs.mkdirSync(appsDir, { recursive: true });
        fs.writeFileSync(desktopPath, expectedEntry);
    } catch {}

    execFile('gtk-update-icon-cache', ['-f', '-t', hicolorDir], () => {});
    execFile('update-desktop-database', [appsDir], () => {});
}

function getInitialWindowIcon() {
    const icon = buildMultiSizeIcon();
    if (icon) return icon;
    const fallbackPath = path.join(BUILD_DIR, 'icon.png');
    if (fs.existsSync(fallbackPath)) return nativeImage.createFromPath(fallbackPath);
    return undefined;
}

function getTrayIcon() {
    if (IS_MAC) {
        const templatePath = path.join(TRAY_DIR, 'trayTemplate-16.png');
        if (fs.existsSync(templatePath)) {
            const img = nativeImage.createFromPath(templatePath);
            const retina = path.join(TRAY_DIR, 'trayTemplate-16@2x.png');
            if (fs.existsSync(retina)) {
                img.addRepresentation({ scaleFactor: 2, filename: retina });
            }
            img.setTemplateImage(true);
            return img;
        }
    }

    if (process.platform === 'win32') {
        const p16 = path.join(TRAY_DIR, 'tray-16.png');
        const p32 = path.join(TRAY_DIR, 'tray-32.png');
        if (fs.existsSync(p16)) {
            const img = nativeImage.createFromPath(p16);
            if (fs.existsSync(p32)) {
                img.addRepresentation({ scaleFactor: 2, filename: p32 });
            }
            return img;
        }
    }

    for (const size of [48, 32, 24, 16]) {
        const p = path.join(TRAY_DIR, `tray-${size}.png`);
        if (fs.existsSync(p)) return nativeImage.createFromPath(p);
    }

    const fallback = path.join(ICONS_DIR, '64x64.png');
    if (fs.existsSync(fallback)) {
        return nativeImage.createFromPath(fallback).resize({ width: 32, height: 32 });
    }
    return null;
}

module.exports = {
    installAppImageDesktopEntry,
    getInitialWindowIcon,
    getTrayIcon,
};
