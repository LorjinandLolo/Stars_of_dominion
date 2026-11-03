// scripts/generate-app-icons.ts
// Draws the installed-app icons into public/icons/. The PNGs are committed; run
// this only when the mark changes: npx tsx scripts/generate-app-icons.ts
//
// `maskable` keeps the mark inside the middle 80%, because Android crops the
// icon to whatever shape the phone's launcher uses. `badge` is the small
// monochrome glyph in the Android status bar: only its alpha channel is drawn.

import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';

const OUT = path.resolve(process.cwd(), 'public/icons');

/** Four-pointed star centred on 256,256. */
const star = (outer: number, inner: number, fill: string) => {
    const points = Array.from({ length: 8 }, (_, i) => {
        const r = i % 2 === 0 ? outer : inner;
        const a = (Math.PI / 4) * i - Math.PI / 2;
        return `${(256 + r * Math.cos(a)).toFixed(1)},${(256 + r * Math.sin(a)).toFixed(1)}`;
    });
    return `<polygon points="${points.join(' ')}" fill="${fill}"/>`;
};

const mark = (scale: number) => `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <ellipse cx="256" cy="256" rx="205" ry="82" fill="none" stroke="#22d3ee" stroke-width="16" transform="rotate(-24 256 256)"/>
    <circle cx="256" cy="256" r="150" fill="url(#glow)"/>
    ${star(170, 42, '#eab308')}
    ${star(92, 24, '#fef9c3')}
    <circle cx="443" cy="172" r="20" fill="#22d3ee"/>
  </g>`;

const icon = (scale: number) => `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="50%" cy="45%" r="75%">
      <stop offset="0%" stop-color="#0f2a4a"/>
      <stop offset="100%" stop-color="#020617"/>
    </radialGradient>
    <radialGradient id="glow">
      <stop offset="0%" stop-color="#eab308" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#eab308" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  ${mark(scale)}
</svg>`;

const badge = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  ${star(240, 60, '#ffffff')}
</svg>`;

async function main() {
    fs.mkdirSync(OUT, { recursive: true });
    const files: Array<[string, string, number]> = [
        ['icon-192.png', icon(1), 192],
        ['icon-512.png', icon(1), 512],
        ['maskable-512.png', icon(0.8), 512],
        ['apple-touch-icon.png', icon(0.92), 180],
        ['badge-96.png', badge, 96],
    ];
    for (const [name, svg, size] of files) {
        await sharp(Buffer.from(svg)).resize(size, size).png().toFile(path.join(OUT, name));
        console.log(`  ${name} (${size}px)`);
    }
}

main().catch((e) => { console.error(e); process.exit(1); });
