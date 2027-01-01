#!/usr/bin/env node
/**
 * Generate all app icons from build/icon.svg.
 * Single canonical layout:
 *   build/icons/{16..1024}x{16..1024}.png + build/icons/icon.svg  (Linux hicolor + runtime window icon)
 *   build/icon.ico                                                (Windows multi-size .ico)
 *   build/icon.png                                                (macOS 1024x1024)
 *   build/tray/tray-*.png + trayTemplate-*.png                    (system tray)
 *
 * Usage: node scripts/generate-icons.js
 */
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

const BUILD_DIR = path.join(__dirname, '..', 'build');
const SVG_PATH = path.join(BUILD_DIR, 'icon.svg');

const SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 32, 48, 64, 256];
const TRAY_SIZES = [16, 22, 24, 32, 48];

/** Build a Windows .ico file from PNG buffers (PNG-in-ICO, supported since Vista). */
function buildIco(pngBuffers) {
    const count = pngBuffers.length;
    const headerSize = 6;
    const dirEntrySize = 16;
    let dataOffset = headerSize + dirEntrySize * count;

    const header = Buffer.alloc(headerSize);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(count, 4);

    const dirEntries = [];
    for (const png of pngBuffers) {
        const w = png.readUInt32BE(16);
        const h = png.readUInt32BE(20);
        const entry = Buffer.alloc(dirEntrySize);
        entry.writeUInt8(w >= 256 ? 0 : w, 0);
        entry.writeUInt8(h >= 256 ? 0 : h, 1);
        entry.writeUInt8(0, 2);
        entry.writeUInt8(0, 3);
        entry.writeUInt16LE(1, 4);
        entry.writeUInt16LE(32, 6);
        entry.writeUInt32LE(png.length, 8);
        entry.writeUInt32LE(dataOffset, 12);
        dirEntries.push(entry);
        dataOffset += png.length;
    }

    return Buffer.concat([header, ...dirEntries, ...pngBuffers]);
}

async function generate() {
    console.log('Generating icons from build/icon.svg...');
    const svg = fs.readFileSync(SVG_PATH);

    const iconsDir = path.join(BUILD_DIR, 'icons');
    fs.mkdirSync(iconsDir, { recursive: true });
    fs.copyFileSync(SVG_PATH, path.join(iconsDir, 'icon.svg'));
    console.log('  icons/icon.svg');

    const icoBuffers = [];
    for (const size of SIZES) {
        const png = await sharp(svg)
            .resize(size, size)
            .png({ compressionLevel: 9 })
            .toBuffer();
        fs.writeFileSync(path.join(iconsDir, `${size}x${size}.png`), png);
        console.log(`  icons/${size}x${size}.png`);
        if (ICO_SIZES.includes(size)) icoBuffers.push(png);
        if (size === 1024) {
            fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), png);
            console.log('  icon.png (1024x1024)');
        }
    }

    fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), buildIco(icoBuffers));
    console.log('  icon.ico');

    const trayDir = path.join(BUILD_DIR, 'tray');
    fs.mkdirSync(trayDir, { recursive: true });

    for (const size of TRAY_SIZES) {
        await sharp(svg)
            .resize(size, size)
            .png({ compressionLevel: 9 })
            .toFile(path.join(trayDir, `tray-${size}.png`));
        console.log(`  tray/tray-${size}.png`);
    }

    // macOS template icons (white silhouette for dark/light menu bar)
    const templateSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" fill="none">
  <g fill="white">
    <rect x="192" y="384" width="96" height="256" rx="48"/>
    <rect x="320" y="288" width="96" height="448" rx="48"/>
    <rect x="464" y="200" width="96" height="624" rx="48"/>
    <rect x="608" y="288" width="96" height="448" rx="48"/>
    <rect x="736" y="384" width="96" height="256" rx="48"/>
  </g>
</svg>`;

    const templateBuf = await sharp(Buffer.from(templateSvg))
        .resize(1024, 1024)
        .extract({ left: 170, top: 178, width: 684, height: 668 })
        .png()
        .toBuffer();

    for (const size of [16, 22, 32]) {
        await sharp(templateBuf)
            .resize(size, size)
            .png({ compressionLevel: 9 })
            .toFile(path.join(trayDir, `trayTemplate-${size}.png`));
        await sharp(templateBuf)
            .resize(size * 2, size * 2)
            .png({ compressionLevel: 9 })
            .toFile(path.join(trayDir, `trayTemplate-${size}@2x.png`));
        console.log(`  tray/trayTemplate-${size}.png + @2x`);
    }

    console.log('\nDone! All icons generated in build/');
}

generate().catch(err => {
    console.error('Icon generation failed:', err);
    process.exit(1);
});
