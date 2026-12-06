import sharp from 'sharp';

/*
 * Estúdio de Artes: SVG 1080×1080 renderizado com Sharp (sem navegador, roda no plano gratuito).
 * Escudos reais entram quando houver fonte autorizada em clubs.crest_url; até lá, usa monograma.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function wrap(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of text.split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > max) {
      out.push(cur.trim());
      cur = w;
    } else cur += ' ' + w;
  }
  if (cur.trim()) out.push(cur.trim());
  if (out.length > lines) {
    const cut = out.slice(0, lines);
    cut[lines - 1] = cut[lines - 1]!.replace(/\s*\S*$/, '') + '…';
    return cut;
  }
  return out;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-Z]/.test(w))
    .map((w) => w[0])
    .join('')
    .slice(0, 3)
    .toUpperCase() || name.slice(0, 3).toUpperCase();

/** Cor estável a partir do nome do clube, para o monograma. */
function hue(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function crest(name: string, x: number, y: number, size: number, image?: string | null) {
  // escudo real quando disponível; monograma como reserva
  if (image) return `<image href="${image}" x="${x}" y="${y - 10}" width="${size}" height="${size * 1.1}" preserveAspectRatio="xMidYMid meet"/>`;
  const h = hue(name);
  const s = size / 40;
  return `<g transform="translate(${x},${y}) scale(${s})"><path d="M20 1 3 6v13c0 11 7 19 17 24 10-5 17-13 17-24V6z" fill="hsl(${h} 55% 38%)" stroke="#EDF0F3" stroke-width="1.4"/><text x="20" y="27" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, Arial, sans-serif" font-weight="800" font-size="12" fill="#fff">${esc(initials(name))}</text></g>`;
}

export interface ArtInput {
  program: string;
  title: string;
  subtitle?: string;
  league: string;
  /** Um clube (notícia) ou dois (confronto). */
  clubs?: string[];
  /** Escudos em data URI (PNG), na mesma ordem de clubs. */
  crestImages?: Array<string | null>;
  /** Placar, quando houver. */
  score?: string;
  lines?: string[];
}

export function artSvg(a: ArtInput): string {
  const titleLines = wrap(a.title, 24, 3);
  const clubs = a.clubs ?? [];
  const head =
    clubs.length === 2
      ? `${crest(clubs[0]!, 150, 170, 230, a.crestImages?.[0])}${crest(clubs[1]!, 700, 170, 230, a.crestImages?.[1])}
         <text x="540" y="330" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, Arial, sans-serif" font-weight="800" font-size="${a.score ? 120 : 110}" fill="#EDF0F3">${esc(a.score ?? '×')}</text>
         <text x="265" y="470" text-anchor="middle" font-family="Barlow, Arial, sans-serif" font-weight="600" font-size="34" fill="#8E98A6">${esc(clubs[0]!)}</text>
         <text x="815" y="470" text-anchor="middle" font-family="Barlow, Arial, sans-serif" font-weight="600" font-size="34" fill="#8E98A6">${esc(clubs[1]!)}</text>`
      : clubs.length === 1
        ? crest(clubs[0]!, 425, 170, 230, a.crestImages?.[0])
        : `<rect x="430" y="180" width="220" height="220" rx="28" fill="#1B2027"/><text x="540" y="320" text-anchor="middle" font-family="Barlow Condensed, Arial Narrow, Arial, sans-serif" font-weight="800" font-size="84" fill="#FF4D2E">SM</text>`;
  const body = (a.lines ?? []).slice(0, 4);
  const yTitle = 600;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
  <rect width="1080" height="1080" fill="#0C0F12"/>
  <rect width="1080" height="104" fill="#FF4D2E"/>
  <text x="56" y="70" font-family="Barlow Condensed, Arial Narrow, Arial, sans-serif" font-weight="800" font-size="46" fill="#fff">SM INSIDER · ${esc(a.program.toUpperCase())}</text>
  ${head}
  ${titleLines.map((l, i) => `<text x="56" y="${yTitle + i * 76}" font-family="Barlow Condensed, Arial Narrow, Arial, sans-serif" font-weight="800" font-size="72" fill="#EDF0F3">${esc(l)}</text>`).join('')}
  ${body.map((l, i) => `<text x="56" y="${yTitle + titleLines.length * 76 + 20 + i * 44}" font-family="Barlow, Arial, sans-serif" font-size="32" fill="#B9C1CC">${esc(l.slice(0, 58))}</text>`).join('')}
  <text x="56" y="1036" font-family="Barlow, Arial, sans-serif" font-size="28" fill="#8E98A6">${esc(a.league)}${a.subtitle ? ' · ' + esc(a.subtitle) : ''}</text>
</svg>`;
}

/** Lê o escudo do clube (apps/web/public/crests/<id>.png) como data URI. */
export async function crestDataUri(smClubId: string | null | undefined): Promise<string | null> {
  if (!smClubId || !/^\d+$/.test(smClubId)) return null;
  try {
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(new URL(`../../web/public/crests/${smClubId}.png`, import.meta.url));
    return `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

export async function renderArt(a: ArtInput): Promise<Buffer> {
  return sharp(Buffer.from(artSvg(a))).png({ compressionLevel: 9 }).toBuffer();
}
