// Gera os ícones do PWA a partir de um SVG (node scripts/icons.mjs).
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';

const shield = (pad) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#0C0F12"/>
  <g transform="translate(${pad},${pad}) scale(${(512 - pad * 2) / 512})">
    <path d="M256 40 76 108v118c0 116 76 198 180 244 104-46 180-128 180-244V108z" fill="#FF4D2E"/>
    <text x="256" y="318" text-anchor="middle" font-family="Arial Narrow, Arial, sans-serif" font-weight="800" font-size="170" fill="#fff">SM</text>
  </g>
</svg>`;

const out = 'public';
writeFileSync(`${out}/favicon.svg`, shield(24));
await sharp(Buffer.from(shield(24))).resize(192).png().toFile(`${out}/icon-192.png`);
await sharp(Buffer.from(shield(24))).resize(512).png().toFile(`${out}/icon-512.png`);
await sharp(Buffer.from(shield(96))).resize(512).png().toFile(`${out}/icon-maskable-512.png`);
await sharp(Buffer.from(shield(40))).resize(180).png().toFile(`${out}/apple-touch-icon.png`);
console.log('ícones gerados em public/');
