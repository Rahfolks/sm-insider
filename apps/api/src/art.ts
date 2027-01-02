import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import opentype from 'opentype.js';
import sharp from 'sharp';
import type { FormResult } from '@sm/core';

/*
 * Estúdio de Artes — 1080×1350 (4:5), renderizado com Sharp.
 * Todo texto vira <path> com as fontes Barlow embutidas no repositório (OFL),
 * então a arte sai idêntica no Render, sem depender de fontes do sistema.
 */

const W = 1080;
const H = 1350;
const PAD = 64;
const C = {
  bg: '#0A0D12',
  panel: '#121821',
  panel2: '#18202B',
  line: '#26303D',
  text: '#F2F4F7',
  muted: '#8C97A6',
  faint: '#5A6575',
  red: '#FF4D2E',
  win: '#2FD07F',
  loss: '#F0444B',
  draw: '#6B7686',
};

/* ---------------- fontes e texto ---------------- */
const fontFile = (f: string) => new URL(`../assets/fonts/${f}`, import.meta.url);
const load = (f: string) => {
  const b = readFileSync(fontFile(f));
  return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const F = {
  black: load('BarlowCondensed-ExtraBold.ttf'),
  bold: load('BarlowCondensed-Bold.ttf'),
  semi: load('BarlowCondensed-SemiBold.ttf'),
  body: load('Barlow-Medium.ttf'),
  bodyBold: load('Barlow-SemiBold.ttf'),
  pop: load('Poppins-Regular.ttf'),
  popMed: load('Poppins-Medium.ttf'),
  popBold: load('Poppins-Bold.ttf'),
};
type Font = opentype.Font;

interface TextOpts {
  font: Font;
  size: number;
  fill?: string;
  anchor?: 'start' | 'middle' | 'end';
  /** em; 0.04 = 4% do tamanho */
  tracking?: number;
  /** reduz o tamanho até caber */
  maxWidth?: number;
  opacity?: number;
}

const width = (s: string, font: Font, size: number, tracking = 0) => font.getAdvanceWidth(s, size, { letterSpacing: tracking } as opentype.RenderOptions) + Math.max(0, s.length - 1) * 0;

function text(s: string, x: number, y: number, o: TextOpts): string {
  if (!s) return '';
  let size = o.size;
  if (o.maxWidth) while (size > 10 && width(s, o.font, size, o.tracking) > o.maxWidth) size -= 2;
  const w = width(s, o.font, size, o.tracking);
  const x0 = o.anchor === 'middle' ? x - w / 2 : o.anchor === 'end' ? x - w : x;
  const d = o.font.getPath(s, x0, y, size, { letterSpacing: o.tracking ?? 0 } as opentype.RenderOptions).toPathData(2);
  return `<path d="${d}" fill="${o.fill ?? C.text}"${o.opacity !== undefined ? ` opacity="${o.opacity}"` : ''}/>`;
}

/** Quebra em linhas pela largura real da fonte. */
function wrap(s: string, font: Font, size: number, maxWidth: number, maxLines: number): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (width(next, font, size) > maxWidth && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const cut = lines.slice(0, maxLines);
    let last = cut[maxLines - 1]!;
    while (width(`${last}…`, font, size) > maxWidth && last.includes(' ')) last = last.replace(/\s+\S+$/, '');
    cut[maxLines - 1] = `${last}…`;
    return cut;
  }
  return lines;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const up = (s: string) => s.toLocaleUpperCase('pt-BR');

/* ---------------- escudos ---------------- */
const crestCache = new Map<string, string | null>();
export async function crestDataUri(smClubId: string | null | undefined): Promise<string | null> {
  if (!smClubId || !/^\d+$/.test(smClubId)) return null;
  if (crestCache.has(smClubId)) return crestCache.get(smClubId)!;
  let v: string | null = null;
  try {
    const buf = await readFile(new URL(`../../web/public/crests/${smClubId}.png`, import.meta.url));
    v = `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    v = null;
  }
  crestCache.set(smClubId, v);
  return v;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-Z]/.test(w))
    .map((w) => w[0])
    .join('')
    .slice(0, 3)
    .toUpperCase() || name.slice(0, 3).toUpperCase();

/** Escudo centrado no ponto (cx, cy) com altura h; monograma se não houver imagem. */
function crest(img: string | null | undefined, name: string, cx: number, cy: number, h: number): string {
  const w = h * 0.86;
  if (img) {
    // contorno branco que acompanha o formato do escudo: escudos escuros (Juventus, Tottenham, Inter…) aparecem no fundo escuro
    const r = Math.max(1.5, Math.min(5, h * 0.028));
    return `<defs><filter id="crHalo${Math.round(r * 10)}" x="-15%" y="-15%" width="130%" height="130%"><feMorphology in="SourceAlpha" operator="dilate" radius="${r.toFixed(1)}" result="d"/><feFlood flood-color="white" flood-opacity="0.92"/><feComposite in2="d" operator="in" result="o"/><feGaussianBlur in="o" stdDeviation="${(r * 0.35).toFixed(2)}" result="ob"/><feMerge><feMergeNode in="ob"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><image href="${img}" x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" filter="url(#crHalo${Math.round(r * 10)})"/>`;
  }
  const s = h / 44;
  return `<g transform="translate(${cx - 20 * s},${cy - 22 * s}) scale(${s})"><path d="M20 1 3 6v13c0 11 7 19 17 24 10-5 17-13 17-24V6z" fill="${C.panel2}" stroke="${C.muted}" stroke-width="1.2"/></g>${text(initials(name), cx, cy + h * 0.12, { font: F.black, size: h * 0.3, anchor: 'middle', fill: C.text })}`;
}

/* ---------------- peças reutilizáveis ---------------- */
function formPills(form: FormResult[], x: number, y: number, size = 28, gap = 6, anchor: 'start' | 'end' | 'middle' = 'start'): string {
  const f = form.slice(-5);
  const total = f.length * size + Math.max(0, f.length - 1) * gap;
  const x0 = anchor === 'end' ? x - total : anchor === 'middle' ? x - total / 2 : x;
  return f
    .map((r, i) => {
      const px = x0 + i * (size + gap);
      const fill = r === 'V' ? C.win : r === 'D' ? C.loss : C.draw;
      return `<rect x="${px}" y="${y}" width="${size}" height="${size}" rx="6" fill="${fill}"/>${text(r, px + size / 2, y + size * 0.74, { font: F.black, size: size * 0.66, anchor: 'middle', fill: '#0A0D12' })}`;
    })
    .join('');
}

function delta(d: number | null, x: number, y: number): string {
  if (d === null) return text('NOVO', x, y, { font: F.bold, size: 24, anchor: 'end', fill: C.faint });
  if (d === 0) return text('=', x, y, { font: F.black, size: 34, anchor: 'end', fill: C.faint });
  const upA = d > 0;
  const col = upA ? C.win : C.loss;
  const n = String(Math.abs(d));
  const tw = width(n, F.black, 34);
  const ax = x - tw - 14;
  const tri = upA ? `M${ax - 10} ${y - 4}l10 -16l10 16z` : `M${ax - 10} ${y - 20}l10 16l10 -16z`;
  return `<path d="${tri}" fill="${col}"/>${text(n, x, y, { font: F.black, size: 34, anchor: 'end', fill: col })}`;
}

function statBox(x: number, y: number, w: number, h: number, value: string, label: string, accent = false): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="${accent ? C.red : C.panel}"/>${text(value, x + w / 2, y + h * 0.6, {
    font: F.black,
    size: h * 0.5,
    anchor: 'middle',
    maxWidth: w - 28,
    fill: accent ? '#fff' : C.text,
  })}${text(up(label), x + w / 2, y + h - 22, { font: F.bold, size: 22, anchor: 'middle', tracking: 0.08, maxWidth: w - 24, fill: accent ? '#FFE3DC' : C.muted })}`;
}

/* ---------------- moldura ---------------- */
interface Frame {
  kicker: string;
  title?: string;
  subtitle?: string;
  footer: string;
}

function frame(f: Frame, body: string, titleLines = 2): { svg: string; top: number } {
  const titleSize = 104;
  const lines = f.title ? wrap(up(f.title), F.black, titleSize, W - PAD * 2, titleLines) : [];
  let y = 286;
  let title = '';
  lines.forEach((l, i) => {
    title += text(l, PAD, y + i * (titleSize * 0.92), { font: F.black, size: titleSize, fill: C.text });
  });
  y += lines.length ? (lines.length - 1) * titleSize * 0.92 : -titleSize;
  const sub = f.subtitle ? text(f.subtitle, PAD, y + 58, { font: F.body, size: 32, fill: C.muted, maxWidth: W - PAD * 2 }) : '';
  const top = y + (f.subtitle ? 110 : 60);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <pattern id="hatch" width="22" height="22" patternUnits="userSpaceOnUse" patternTransform="rotate(-30)"><rect width="2" height="22" fill="#FFFFFF" opacity="0.035"/></pattern>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bg}" stop-opacity="0"/><stop offset="1" stop-color="${C.bg}"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="${C.bg}"/>
  <polygon points="${W * 0.52},0 ${W},0 ${W},${H * 0.42} ${W * 0.2},${H * 0.42}" fill="url(#hatch)"/>
  <polygon points="${W - 250},0 ${W},0 ${W},250" fill="${C.red}"/>
  <rect x="0" y="${H * 0.3}" width="${W}" height="${H * 0.14}" fill="url(#fade)"/>
  <g>
    ${brandAvatar(PAD + 34, 86, 38)}
    ${text(BRAND.full, PAD + 88, 102, { font: F.black, size: 42, fill: C.text, tracking: 0.02 })}
  </g>
  ${text(up(f.kicker), PAD, f.title ? 182 : 196, { font: F.bold, size: 34, fill: C.red, tracking: 0.12 })}
  ${title}
  ${sub}
  ${body}
  <rect x="${PAD}" y="${H - 92}" width="${W - PAD * 2}" height="2" fill="${C.line}"/>
  ${text(up(f.footer), PAD, H - 44, { font: F.bold, size: 26, fill: C.muted, tracking: 0.1, maxWidth: W - PAD * 2 - 220 })}
  ${text(BRAND.full, W - PAD, H - 44, { font: F.black, size: 26, anchor: 'end', fill: C.text, tracking: 0.1 })}
</svg>`;
  return { svg, top };
}

/* ---------------- modelos ---------------- */
export interface ClubRef {
  name: string;
  smId: string;
  crest?: string | null;
}
export interface RankRow extends ClubRef {
  rank: number;
  points: number;
  form: FormResult[];
  delta: number | null;
}
export interface FixtureRow {
  home: ClubRef;
  away: ClubRef;
  score?: string | null;
}
export interface TableRow extends ClubRef {
  pos: number;
  p: number;
  j: number;
  v: number;
  e: number;
  d: number;
  sg: number;
}
export interface ScoutSide { name: string; crest: string | null; color: string; coach: string | null; score: number; pen: number | null; goals: Array<{ name: string; mins: string }>; tactic: string | null }

export interface Side extends ClubRef {
  pos?: number;
  points?: number;
  form?: FormResult[];
  coach?: string | null;
}

export interface ChaveSide { id: string; name: string; coach: string | null; crest: string | null }
export type ArtSpec =
  | { kind: 'ranking'; kicker: string; title: string; subtitle?: string; footer: string; rows: RankRow[] }
  | { kind: 'match'; kicker: string; footer: string; when?: string; home: Side; away: Side; score?: string | null; headline?: string; quotes?: Array<{ to: string; text: string }> }
  | { kind: 'fixtures'; kicker: string; title: string; subtitle?: string; footer: string; rows: FixtureRow[]; cta?: string }
  | { kind: 'table'; kicker: string; title: string; subtitle?: string; footer: string; rows: TableRow[]; stats?: Array<{ value: string; label: string }> }
  | { kind: 'player'; kicker: string; footer: string; name: string; club: ClubRef; stats: Array<{ value: string; label: string }>; others?: Array<{ name: string; value: string }> }
  | { kind: 'headline'; kicker: string; title: string; footer: string; club?: ClubRef; lines?: string[]; stats?: Array<{ value: string; label: string }>; form?: FormResult[] }
  | { kind: 'quotes'; kicker: string; title: string; footer: string; quotes: Array<{ who: string; club?: ClubRef; text: string }> }
  | { kind: 'newspaper'; edition: string; date: string; headline: string; sub: string; win?: ClubRef; lose?: ClubRef; score?: string; notes: string[]; ads: string[]; question?: string; footer: string; masthead?: string; tagline?: string; notesTitle?: string; questionTitle?: string }
  | { kind: 'classifieds'; title: string; edition: string; ads: Array<{ tipo: string; text: string; crest?: string | null; name?: string }>; footer: string }
  | { kind: 'rumor'; title: string; edition: string; footer: string; tier?: 1 | 2; main: { tag: string; manchete: string; text: string; cred: number; crest?: string | null; name: string; colors: string[] }; others: Array<{ tag: string; manchete: string; crest?: string | null; name: string }> }
  | { kind: 'classifiedMeme'; title: string; edition: string; footer: string; tier?: 1 | 2; main: { tipo: string; produto: string; detalhe: string; preco: string; aviso: string; coach: string | null; rating: number; crest?: string | null; name: string; colors: string[] }; others: Array<{ tipo: string; produto: string; crest?: string | null; name: string }> }
  | { kind: 'headlines'; kicker: string; title: string; subtitle?: string; footer: string; items: Array<{ text: string; sub: string; club?: ClubRef }> }
  | { kind: 'reforcos'; kicker: string; title: string; subtitle?: string; footer: string; club?: ClubRef; players: Array<{ name: string; line1: string; line2: string; status: 'concluida' | 'aceita'; to?: ClubRef }> }
  | { kind: 'facada'; kicker: string; title: string; subtitle?: string; footer: string; items: Array<{ player: string; to?: ClubRef; paid: string; value: string; pct: number }> }
  | { kind: 'coletiva'; footer: string; club?: ClubRef; coach: string; subtitle: string; questions: string[] }
  | { kind: 'players'; kicker: string; title: string; subtitle?: string; footer: string; sections: Array<{ label: string; tone: 'win' | 'loss'; items: Array<{ name: string; club?: ClubRef; badge: string; line: string }> }> }
  | { kind: 'meme'; kicker: string; footer: string; text: string; club?: ClubRef; handle?: string; index?: string }
  | { kind: 'stat'; text: string; tiles: StatTile[]; photos?: string[] }
  | { kind: 'craque'; round: number; items: CraqueArtItem[]; winner?: { item: CraqueArtItem; votes: number; total: number }; footer: string; colors?: string[]; bg?: string }
  | { kind: 'capa'; kicker: string; headline: string; sub?: string; footer: string; home?: Side; away?: Side; score?: string | null; club?: ClubRef; colors: string[]; bg?: string; scene?: CapaScene; sceneColors?: [string[], string[]]; liga?: { coach: string | null; pos: number | null; division: string | null }; mood?: CapaMood; sticker?: [string, string, string]; market?: ClubRef[]; marketLabel?: string; preUni?: { date: string | null; round: number; division: string; uel: boolean } }
  | { kind: 'scout'; kicker: string; footer: string; venue: string | null; verdict: string | null; home: ScoutSide; away: ScoutSide; stats: Array<{ label: string; h: number; a: number; unit?: string }>; highlights: Array<{ tag: string; name: string; club: string; crest: string | null; nota: number | null; line: string; tone: 'gold' | 'green' | 'red' }> }
  | { kind: 'destaque'; kicker: string; footer: string; gold?: boolean; player: { name: string; pos: string; rating: number; goals: number; assists: number; minutes: number; mom: boolean; crest: string | null; club: string; coach: string | null; donos?: number }; match: { home: string; away: string; homeCrest: string | null; awayCrest: string | null; score: string; pens: string | null }; line: string | null; colors: [string, string]; division?: string | null }
  | { kind: 'mercadoBola'; date: string; source: string; rows: Array<{ player: string; from: string | null; to: string | null; fromCrest: string | null; toCrest: string | null; status: string; league: string | null }> }
  | { kind: 'tabloid'; division: string; round: number; lead: { home: string; away: string; homeCrest: string | null; awayCrest: string | null; homeColors: [string, string]; awayColors: [string, string]; manchete: string; boato: string; tag: string; cred: number }; others: Array<{ home: string; away: string; homeCrest: string | null; awayCrest: string | null; manchete: string; tag: string }> }
  | { kind: 'chaveamento'; style: 'ucl' | 'uel'; comp: string; footer: string; phases: Array<{ label: string; kind: string; date: string | null; ties: Array<{ home: ChaveSide; away: ChaveSide; hs: number | null; as: number | null; hp: number | null; ap: number | null; played: boolean; winner: 'home' | 'away' | null }> }>; byes: ChaveSide[] }
  | { kind: 'timeRodada'; round: number; formation: string; footer: string; players: Array<{ name: string; club: string; crest: string | null; colors?: [string, string]; nota: number; rating: number; goals: number; assists: number; mom?: boolean; minutes?: number; pos?: string; group: 'GK' | 'DEF' | 'MID' | 'ATT'; craque: boolean }>; craque: string; coachLine: string | null; division?: string | null }
  | { kind: 'enquete'; round: number; division: string; items: Array<{ home: string; away: string; homeCrest: string | null; awayCrest: string | null; score: string; context: string; question: string }> }
  | { kind: 'tecnicos'; mode: 'ranking' | 'top' | 'bottom'; season: number; total: number; rows: TecRow[] }
  | { kind: 'atualizacoes'; date: string; mode?: 'nota' | 'valor'; up: Array<{ name: string; club: string; crest: string | null; coach: string | null; old: number; new: number }>; down: Array<{ name: string; club: string; crest: string | null; coach: string | null; old: number; new: number }> }
  | { kind: 'bolao'; kicker: string; title: string; footer: string; games: Array<{ home: ClubRef & { pos?: number | null; coach?: string | null }; away: ClubRef & { pos?: number | null; coach?: string | null }; when?: string | null }>; cta: string }
  | { kind: 'sorteio'; title: string; d1: SorteioRow[]; d2: SorteioRow[] }
  | { kind: 'sorteio_cta'; title: string; total: number; when: string | null; test: boolean }
  | { kind: 'clubes_confirmados'; title: string; season?: string; groups: Array<{ country: string; clubs: string[] }>; voted: string[] }
  | { kind: 'clubes_parcial'; title: string; pick: number; final: boolean; voters: number; members: number | null; results: Array<{ club: string; votes: number }>; none: string[] }
  | { kind: 'clubes'; style?: 'banner' | 'lista'; title: string; pick: number; polls: number; groups: Array<{ country: string; clubs: string[] }> }
  | { kind: 'partida'; mode: 'pre' | 'pos'; round: number; division: string; season: number; venue: string | null; crowd: string | null; poss?: [number, number] | null; date: string | null; headline: string; score: [number, number] | null; home: PartidaSide; away: PartidaSide }
  | { kind: 'scoreboard'; kicker: string; title: string; subtitle?: string; footer: string; comp: string; compRight?: string; games: ScoreGame[]; cta?: string }
  | { kind: 'genio_unlock'; style: 'ucl' | 'uel'; tier: number; tierName: string; rarity: string; holders: number; club: ClubRef; coach: string | null; pts: number; record: string; others: string[]; footer: string }
  | { kind: 'genio_mural'; style: 'ucl' | 'uel'; comp: string; date: string; rows: Array<{ club: ClubRef; coach: string | null; pts: number; tier: number; tierShort: string | null; rarity: string | null; next: string | null }>; footer: string }
  | { kind: 'brilhar'; style: 'ucl' | 'uel'; comp: string; picks: Array<{ club: ClubRef; coach: string | null; player: string; pos: string; rating: number; isNew: boolean }>; footer: string }
  | { kind: 'gastos_rank'; style: 'ucl' | 'uel'; comp: string; date: string; max: number; rows: Array<{ rank: number; club: ClubRef; coach: string | null; total: number; totalTxt: string; arrivals: number; top: string | null; pending: boolean }>; footer: string }
  | { kind: 'power_pre'; style: 'ucl' | 'uel'; comp: string; date: string; rows: Array<{ rank: number; club: ClubRef; coach: string | null; score: number; star: { name: string; rating: number } | null; arrivals: number; spent: string }>; footer: string }
  | { kind: 'reforcos_clube'; style: 'ucl' | 'uel'; club: ClubRef; coach: string | null; kicker: string; date: string; count: number; spent: string; departures: number; rows: Array<{ name: string; pos: string; rating: number | null; from: string; price: string; pending: boolean; announced?: boolean; star?: boolean }>; more: number; footer: string }
  | { kind: 'painel'; style: 'ucl' | 'uel'; kicker: string; title: string; subtitle?: string; footer: string; games: ScoreGame[]; heading?: string; label?: string; band?: string; banner?: string }
  | { kind: 'confronto'; style: 'ucl' | 'uel'; top: string; venue: string | null; home: ClubRef & { goals: string[]; coach: string | null }; away: ClubRef & { goals: string[]; coach: string | null }; hs: number | null; as: number | null; mom: string | null; footer: string; poss?: [number, number] | null; crowd?: string | null };

export interface SorteioRow { pot: number; club: string; coach: string; crest: string | null }

export interface PartidaSide {
  name: string;
  crest: string | null;
  coach: string | null;
  photo: string | null;
  pos: number | null;
  points: number | null;
  form: FormResult[];
  /** "BELLINGHAM 2'" já agrupado por jogador */
  goals: string[];
}

/** Jogo no placar estilo "ao vivo": placar ou status no centro, palpites do Bolão (1/X/2) e autores dos gols. */
export interface ScoreGame {
  home: ClubRef;
  away: ClubRef;
  hg: number | null;
  ag: number | null;
  status: string;
  /** % de palpites em casa / empate / fora (0–100) e total de palpites */
  bolao?: { h: number; d: number; a: number; n: number } | null;
  homeGoals?: string[];
  awayGoals?: string[];
}

function ranking(s: Extract<ArtSpec, { kind: 'ranking' }>): string {
  const rows = s.rows.slice(0, 10);
  const { svg: _ignored, top } = frame(s, '');
  void _ignored;
  const rowH = Math.min(84, Math.floor((H - 130 - top) / Math.max(rows.length, 1)));
  let body = '';
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    const mid = y + rowH / 2;
    const lead = i === 0;
    body += `<rect x="${PAD - 16}" y="${y + 4}" width="${W - PAD * 2 + 32}" height="${rowH - 8}" rx="14" fill="${lead ? C.red : i % 2 ? C.panel : C.panel2}"/>`;
    body += text(String(r.rank), PAD + 34, mid + rowH * 0.2, { font: F.black, size: rowH * 0.6, anchor: 'middle', fill: lead ? '#fff' : C.muted });
    body += crest(r.crest, r.name, PAD + 116, mid, rowH * 0.7);
    body += text(up(r.name), PAD + 170, mid + rowH * 0.15, { font: F.bold, size: rowH * 0.46, fill: lead ? '#fff' : C.text, maxWidth: 380 });
    body += text(`${r.points} PTS`, PAD + 590, mid + rowH * 0.12, { font: F.semi, size: rowH * 0.34, anchor: 'end', fill: lead ? '#FFE3DC' : C.muted });
    if (lead) body += `<rect x="${PAD + 608}" y="${mid - 20}" width="${5 * 28 + 4 * 5 + 16}" height="40" rx="10" fill="${C.bg}"/>`;
    body += formPills(r.form, PAD + 616, mid - 14, 28, 5);
    body += lead ? text(r.delta === null ? 'LÍDER' : r.delta > 0 ? `▲${r.delta}` : r.delta < 0 ? `▼${-r.delta}` : '=', W - PAD, mid + 12, { font: F.black, size: 34, anchor: 'end', fill: '#fff' }) : delta(r.delta, W - PAD, mid + 12);
  });
  return frame(s, body).svg;
}

function match(s: Extract<ArtSpec, { kind: 'match' }>): string {
  const cy = 480;
  const ch = 320;
  const L = 270;
  const R = W - 270;
  let body = '';
  body += `<rect x="${PAD - 16}" y="${cy - ch / 2 - 40}" width="${W - PAD * 2 + 32}" height="${ch + 300}" rx="28" fill="${C.panel}"/>`;
  body += crest(s.home.crest, s.home.name, L, cy, ch);
  body += crest(s.away.crest, s.away.name, R, cy, ch);
  body += s.score
    ? text(s.score, W / 2, cy + 46, { font: F.black, size: 150, anchor: 'middle', fill: C.text })
    : text('VS', W / 2, cy + 38, { font: F.black, size: 110, anchor: 'middle', fill: C.red });
  const side = (p: Side, x: number) =>
    text(up(p.name), x, cy + ch / 2 + 66, { font: F.black, size: 50, anchor: 'middle', fill: C.text, maxWidth: 400 }) +
    (p.pos ? text(`${p.pos}º  ·  ${p.points ?? 0} PTS`, x, cy + ch / 2 + 112, { font: F.bold, size: 32, anchor: 'middle', fill: C.muted, tracking: 0.06 }) : '') +
    (p.form?.length ? formPills(p.form, x, cy + ch / 2 + 136, 30, 6, 'middle') : '');
  body += side(s.home, L) + side(s.away, R);
  if (s.when) {
    const ww = width(up(s.when), F.bold, 28, 0.08) + 48;
    body += `<rect x="${W / 2 - ww / 2}" y="${cy + ch / 2 + 188}" width="${ww}" height="52" rx="26" fill="${C.bg}" stroke="${C.line}" stroke-width="2"/>${text(up(s.when), W / 2, cy + ch / 2 + 223, {
      font: F.bold,
      size: 28,
      anchor: 'middle',
      fill: C.text,
      tracking: 0.08,
    })}`;
  }
  let y = cy + ch / 2 + (s.quotes?.length ? 266 : 300);
  if (s.headline) {
    const lines = wrap(up(s.headline), F.black, 64, W - PAD * 2, 2);
    lines.forEach((l, i) => (body += text(l, PAD, y + 30 + i * 62, { font: F.black, size: 64, fill: C.text })));
    y += 30 + lines.length * 62 + 10;
  }
  for (const q of s.quotes ?? []) {
    const lines = wrap(q.text, F.body, 32, W - PAD * 2 - 60, 2);
    const boxH = 58 + lines.length * 40;
    if (y + boxH > H - 110) break;
    body += `<rect x="${PAD}" y="${y}" width="8" height="${boxH}" rx="4" fill="${C.red}"/>`;
    body += text(up(`Para ${q.to}`), PAD + 36, y + 32, { font: F.bold, size: 28, fill: C.red, tracking: 0.1, maxWidth: W - PAD * 2 - 60 });
    lines.forEach((l, i) => (body += text(l, PAD + 36, y + 76 + i * 40, { font: F.body, size: 32, fill: C.text })));
    y += boxH + 26;
  }
  return frame({ kicker: s.kicker, footer: s.footer }, body).svg;
}

function fixtures(s: Extract<ArtSpec, { kind: 'fixtures' }>): string {
  const { top } = frame(s, '');
  const rows = s.rows.slice(0, 8);
  const rowH = Math.min(176, Math.floor((H - 150 - top - (s.cta ? 100 : 0)) / Math.max(rows.length, 1)));
  let body = '';
  rows.forEach((f, i) => {
    const y = top + i * rowH;
    const mid = y + rowH / 2;
    body += `<rect x="${PAD - 16}" y="${y + 6}" width="${W - PAD * 2 + 32}" height="${rowH - 12}" rx="18" fill="${i % 2 ? C.panel : C.panel2}"/>`;
    body += crest(f.home.crest, f.home.name, PAD + rowH * 0.31 + 6, mid, rowH * 0.62);
    const ts = Math.min(46, rowH * 0.32);
    const off = rowH * 0.62 + 30;
    body += text(up(f.home.name), PAD + off, mid + ts * 0.36, { font: F.bold, size: ts, fill: C.text, maxWidth: W / 2 - PAD - off - 50 });
    body += text(f.score ?? '×', W / 2, mid + 16, { font: F.black, size: f.score ? 56 : 48, anchor: 'middle', fill: f.score ? C.text : C.red });
    body += text(up(f.away.name), W - PAD - off, mid + ts * 0.36, { font: F.bold, size: ts, anchor: 'end', fill: C.text, maxWidth: W / 2 - PAD - off - 50 });
    body += crest(f.away.crest, f.away.name, W - PAD - rowH * 0.31 - 6, mid, rowH * 0.62);
  });
  if (s.cta) {
    const y = top + rows.length * rowH + 24;
    body += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="72" rx="36" fill="${C.red}"/>${text(up(s.cta), W / 2, y + 48, { font: F.black, size: 36, anchor: 'middle', fill: '#fff', tracking: 0.06 })}`;
  }
  return frame(s, body).svg;
}

function table(s: Extract<ArtSpec, { kind: 'table' }>): string {
  const { top } = frame(s, '');
  let body = '';
  let y = top;
  if (s.stats?.length) {
    const n = s.stats.length;
    const gap = 18;
    const bw = (W - PAD * 2 - gap * (n - 1)) / n;
    s.stats.forEach((st, i) => (body += statBox(PAD + i * (bw + gap), y, bw, 150, st.value, st.label, i === 0)));
    y += 180;
  }
  const cols = [
    { k: 'J', x: 640 },
    { k: 'V', x: 710 },
    { k: 'E', x: 780 },
    { k: 'D', x: 850 },
    { k: 'SG', x: 930 },
    { k: 'PTS', x: W - PAD },
  ];
  cols.forEach((c) => (body += text(c.k, c.x, y + 30, { font: F.bold, size: 26, anchor: 'end', fill: C.faint, tracking: 0.08 })));
  y += 46;
  const rowH = Math.min(72, Math.floor((H - 130 - y) / Math.max(s.rows.length, 1)));
  s.rows.forEach((r, i) => {
    const ry = y + i * rowH;
    const mid = ry + rowH / 2;
    if (i % 2 === 0) body += `<rect x="${PAD - 16}" y="${ry}" width="${W - PAD * 2 + 32}" height="${rowH}" rx="10" fill="${C.panel}"/>`;
    body += text(String(r.pos), PAD + 18, mid + 12, { font: F.black, size: 34, anchor: 'middle', fill: i === 0 ? C.red : C.muted });
    body += crest(r.crest, r.name, PAD + 76, mid, rowH * 0.7);
    body += text(up(r.name), PAD + 120, mid + 12, { font: F.bold, size: 34, fill: C.text, maxWidth: 430 });
    const vals = [r.j, r.v, r.e, r.d, r.sg > 0 ? `+${r.sg}` : r.sg, r.p];
    cols.forEach((c, k) => (body += text(String(vals[k]), c.x, mid + 12, { font: k === 5 ? F.black : F.semi, size: k === 5 ? 38 : 32, anchor: 'end', fill: k === 5 ? C.text : C.muted })));
  });
  return frame(s, body).svg;
}

function player(s: Extract<ArtSpec, { kind: 'player' }>): string {
  let body = '';
  const nameLines = wrap(up(s.name), F.black, 132, W - PAD * 2 - 260, 2);
  nameLines.forEach((l, i) => (body += text(l, PAD, 330 + i * 120, { font: F.black, size: 132, fill: C.text })));
  body += crest(s.club.crest, s.club.name, W - PAD - 110, 330, 240);
  let y = 330 + nameLines.length * 120;
  body += text(up(s.club.name), PAD, y, { font: F.bold, size: 40, fill: C.red, tracking: 0.08 });
  y += 50;
  const n = s.stats.length;
  const gap = 20;
  const bw = (W - PAD * 2 - gap * (n - 1)) / n;
  s.stats.forEach((st, i) => (body += statBox(PAD + i * (bw + gap), y, bw, 230, st.value, st.label, i === 0)));
  y += 290;
  if (s.others?.length) {
    body += text('NA COLA', PAD, y, { font: F.bold, size: 30, fill: C.muted, tracking: 0.12 });
    s.others.slice(0, 3).forEach((o, i) => {
      const ry = y + 30 + i * 84;
      body += `<rect x="${PAD - 16}" y="${ry}" width="${W - PAD * 2 + 32}" height="70" rx="14" fill="${C.panel}"/>`;
      body += text(up(o.name), PAD + 10, ry + 48, { font: F.bold, size: 36, fill: C.text, maxWidth: 700 });
      body += text(o.value, W - PAD - 10, ry + 50, { font: F.black, size: 40, anchor: 'end', fill: C.text });
    });
  }
  return frame({ kicker: s.kicker, footer: s.footer }, body).svg;
}

function headline(s: Extract<ArtSpec, { kind: 'headline' }>): string {
  const { top } = frame({ ...s }, '', 4);
  let body = '';
  let y = top;
  if (s.club) {
    body += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="300" rx="28" fill="${C.panel}"/>`;
    body += crest(s.club.crest, s.club.name, PAD + 140, y + 150, 230);
    body += text(up(s.club.name), PAD + 290, y + 130, { font: F.black, size: 62, fill: C.text, maxWidth: W - PAD * 2 - 300 });
    if (s.form?.length) body += formPills(s.form, PAD + 292, y + 168, 40, 8);
    y += 330;
  }
  if (s.stats?.length) {
    const n = s.stats.length;
    const gap = 18;
    const bw = (W - PAD * 2 - gap * (n - 1)) / n;
    s.stats.forEach((st, i) => (body += statBox(PAD + i * (bw + gap), y, bw, 170, st.value, st.label, i === 0)));
    y += 200;
  }
  (s.lines ?? []).forEach((l) => {
    const ls = wrap(l, F.body, 36, W - PAD * 2, 3);
    ls.forEach((t) => {
      if (y < H - 140) body += text(t, PAD, y + 40, { font: F.body, size: 36, fill: C.muted });
      y += 48;
    });
    y += 16;
  });
  return frame(s, body, 4).svg;
}

function quotes(s: Extract<ArtSpec, { kind: 'quotes' }>): string {
  const { top } = frame(s, '');
  let body = '';
  let y = top;
  for (const q of s.quotes.slice(0, 3)) {
    const lines = wrap(`“${q.text}”`, F.bodyBold, 38, W - PAD * 2 - 60, 3);
    const h = 110 + lines.length * 50;
    if (y + h > H - 120) break;
    body += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="${h}" rx="22" fill="${C.panel}"/>`;
    lines.forEach((l, i) => (body += text(l, PAD + 20, y + 62 + i * 50, { font: F.bodyBold, size: 38, fill: C.text })));
    const fy = y + 62 + lines.length * 50 + 6;
    if (q.club) body += crest(q.club.crest, q.club.name, PAD + 40, fy, 44);
    body += text(up(q.who) + (q.club ? `  ·  ${up(q.club.name)}` : ''), PAD + (q.club ? 74 : 20), fy + 10, { font: F.bold, size: 28, fill: C.red, tracking: 0.06, maxWidth: W - PAD * 2 - 100 });
    y += h + 22;
  }
  return frame(s, body).svg;
}

function trophyIcon(cx: number, cy: number, r: number, fill: string): string {
  const s = r / 12;
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${C.panel2}"/><g transform="translate(${cx - 12 * s},${cy - 12 * s}) scale(${s})"><path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3m10-4h3v1a3 3 0 0 1-3 3M12 14v4m-4 3h8" fill="none" stroke="${fill}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
}

/** Pastilha do Bolão: "1 · 45%". */
function pill(x: number, y: number, w: number, h: number, label: string, value: string, on: boolean): string {
  const lw = width(label, F.black, h * 0.52);
  const vw = value ? width(value, F.bold, h * 0.48) + 14 : 0;
  const x0 = x + w / 2 - (lw + vw) / 2;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${on ? C.text : '#06080B'}"${on ? '' : ` stroke="${C.line}" stroke-width="2"`}/>${text(label, x0, y + h * 0.7, { font: F.black, size: h * 0.52, fill: on ? C.bg : C.text })}${value ? text(value, x0 + lw + 14, y + h * 0.69, { font: F.bold, size: h * 0.48, fill: on ? C.bg : C.muted }) : ''}`;
}

function scoreboard(s: Extract<ArtSpec, { kind: 'scoreboard' }>): string {
  const { top } = frame(s, '');
  const games = s.games.slice(0, 10);
  const headH = 92;
  const hasPills = games.some((g) => g.bolao !== undefined);
  const labelH = hasPills ? 60 : 0;
  const ctaH = s.cta ? 92 : 0;
  const avail = H - 116 - top - headH - ctaH - labelH;
  const hasGoals = games.some((g) => (g.homeGoals?.length ?? 0) + (g.awayGoals?.length ?? 0) > 0);
  const rowH = Math.min(hasPills || hasGoals ? 190 : 140, Math.floor(avail / Math.max(games.length, 1)));
  const x0 = PAD - 16;
  const cw = W - PAD * 2 + 32;
  const cardH = headH + rowH * games.length;
  let body = `<rect x="${x0}" y="${top}" width="${cw}" height="${cardH}" rx="30" fill="${C.panel}"/>`;
  // cabeçalho da competição
  body += trophyIcon(PAD + 30, top + headH / 2, 28, C.red);
  body += text(s.comp, PAD + 76, top + headH / 2 + 13, { font: F.bodyBold, size: 36, fill: C.text, maxWidth: cw / 2 });
  if (s.compRight) body += text(s.compRight, x0 + cw - 28, top + headH / 2 + 11, { font: F.body, size: 30, anchor: 'end', fill: C.muted, maxWidth: cw / 2 - 120 });
  body += `<rect x="${x0}" y="${top + headH}" width="${cw}" height="2" fill="${C.line}"/>`;
  const cx = W / 2;
  const nameW = cx - 150 - PAD - 8;
  games.forEach((g, i) => {
    const y = top + headH + i * rowH;
    const extra = (g.bolao !== undefined ? 1 : 0) + ((g.homeGoals?.length || g.awayGoals?.length) ? 1 : 0);
    const mid = y + (extra ? rowH * 0.36 : rowH / 2);
    if (i) body += `<rect x="${x0 + 24}" y="${y}" width="${cw - 48}" height="2" fill="${C.line}" opacity="0.7"/>`;
    const played = g.hg !== null && g.ag !== null;
    const hw = played && g.hg! > g.ag!;
    const aw = played && g.ag! > g.hg!;
    const nameSize = Math.min(42, rowH * 0.3);
    body += text(g.home.name, cx - 150, mid + nameSize * 0.34, { font: hw ? F.black : F.semi, size: nameSize, anchor: 'end', fill: played && !hw ? C.muted : C.text, maxWidth: nameW });
    body += crest(g.home.crest, g.home.name, cx - 104, mid, Math.min(64, rowH * 0.42));
    body += crest(g.away.crest, g.away.name, cx + 104, mid, Math.min(64, rowH * 0.42));
    body += text(g.away.name, cx + 150, mid + nameSize * 0.34, { font: aw ? F.black : F.semi, size: nameSize, fill: played && !aw ? C.muted : C.text, maxWidth: nameW });
    if (g.status) body += text(up(g.status), cx, mid - rowH * 0.17, { font: F.bold, size: Math.min(24, rowH * 0.15), anchor: 'middle', fill: C.muted, tracking: 0.08 });
    body += played
      ? text(`${g.hg} - ${g.ag}`, cx, mid + rowH * 0.15, { font: F.black, size: Math.min(58, rowH * 0.4), anchor: 'middle', fill: C.text })
      : text('×', cx, mid + rowH * 0.13, { font: F.black, size: Math.min(50, rowH * 0.34), anchor: 'middle', fill: C.red });
    let ly = mid + rowH * 0.3;
    if (g.homeGoals?.length || g.awayGoals?.length) {
      const gs = Math.min(24, rowH * 0.13);
      body += text(wrap((g.homeGoals ?? []).join(', '), F.body, gs, nameW + 60, 1)[0] ?? '', cx - 70, ly + gs * 0.4, { font: F.body, size: gs, anchor: 'end', fill: C.muted });
      body += text(wrap((g.awayGoals ?? []).join(', '), F.body, gs, nameW + 60, 1)[0] ?? '', cx + 70, ly + gs * 0.4, { font: F.body, size: gs, fill: C.muted });
      ly += gs + 14;
    }
    if (g.bolao !== undefined) {
      const ph = Math.min(52, rowH * 0.34);
      const pw = 196;
      const b = g.bolao;
      const pcts = b ? [b.h, b.d, b.a] : [0, 0, 0];
      const winner = played ? (hw ? 0 : aw ? 2 : 1) : b && b.n ? pcts.indexOf(Math.max(...pcts)) : -1;
      ['1', 'X', '2'].forEach((lab, k) => {
        body += pill(cx - pw * 1.5 - 20 + k * (pw + 20), ly - ph * 0.35, pw, ph, lab, b && b.n ? `${pcts[k]}%` : '', k === winner);
      });
    }
  });
  if (hasPills) {
    const n = games.reduce((t, g) => t + (g.bolao?.n ?? 0), 0);
    body += text(n ? `PALPITES DO BOLÃO · ${n} NO TOTAL` : 'PALPITES DO BOLÃO · RESPONDA NO GRUPO', W / 2, top + cardH + 42, { font: F.bold, size: 24, anchor: 'middle', fill: C.faint, tracking: 0.1 });
  }
  if (s.cta) {
    const y = top + cardH + labelH + 12;
    body += `<rect x="${x0}" y="${y}" width="${cw}" height="72" rx="36" fill="${C.red}"/>${text(up(s.cta), W / 2, y + 48, { font: F.black, size: 36, anchor: 'middle', fill: '#fff', tracking: 0.06 })}`;
  }
  return frame(s, body).svg;
}


/* ---------- Painel de resultados/jogos (amistosos): azul estilo noite de Champions ou preto e laranja estilo Europa ---------- */
/* ---------- Painel de placares no layout de transmissão da Champions (cabeçalho, faixa da data, placar em paralelogramo) ---------- */
function painelUclArt(s: Extract<ArtSpec, { kind: 'painel' }>): string {
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const games = s.games.slice(0, 10);
  const n = Math.max(games.length, 1), cx = W / 2, x0 = 52, x1 = W - 52;
  // fundo limpo de transmissão: azul profundo e estrelas gigantes em tons de azul, cortadas nas bordas
  let b = `<defs>
    <radialGradient id="puBg" cx="${cx}" cy="${H * 0.42}" r="${H * 0.75}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#0D2378"/><stop offset="0.55" stop-color="#081857"/><stop offset="1" stop-color="#030B33"/></radialGradient>
    <linearGradient id="puSt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2E57D6"/><stop offset="0.5" stop-color="#16359F"/><stop offset="1" stop-color="#0B1F6E"/></linearGradient>
    <linearGradient id="puSt2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3B67E8"/><stop offset="1" stop-color="#0E2680"/></linearGradient>
  </defs><rect width="${W}" height="${H}" fill="url(#puBg)"/>`;
  const giant = (x: number, y: number, r: number, fill: string, op: number, rot: number) => {
    let d = '';
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + rot + (k * Math.PI) / 5, rr = k % 2 ? r * 0.4 : r;
      d += `${k ? 'L' : 'M'}${(x + rr * Math.cos(a)).toFixed(1)} ${(y + rr * Math.sin(a)).toFixed(1)}`;
    }
    return `<path d="${d}Z" fill="${fill}" opacity="${op}" stroke="#4A74F0" stroke-opacity="0.25" stroke-width="2" stroke-linejoin="round"/>`;
  };
  const ph = uclPhoto('pu', W, H, 1, 0.4);
  if (ph) b += ph;
  else b += giant(-60, 150, 330, 'url(#puSt)', 0.55, 0.15) + giant(W + 70, 330, 260, 'url(#puSt2)', 0.45, -0.25) + giant(-20, H - 60, 250, 'url(#puSt2)', 0.4, 0.6) + giant(W + 20, H + 40, 320, 'url(#puSt)', 0.45, 0.05);
  // leve escurecimento atrás da tabela para o texto respirar
  b += `<defs><radialGradient id="puV" cx="${cx}" cy="${H * 0.6}" r="${W * 0.6}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#040C3A" stop-opacity="0.55"/><stop offset="1" stop-color="#040C3A" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#puV)"/>`;
  // logo da Champions no topo (arquivo enviado pelo dono da liga); sem ele, o selo próprio
  const logo = brandAsset('ucl-logo.png', 'image/png');
  const icon = brandAsset('ucl-icon.png', 'image/png');
  let hy = 0;
  if (logo) {
    const lh = 140, lw = Math.round((lh * 386) / 360);
    b += `<image href="${logo}" x="${cx - lw / 2}" y="26" width="${lw}" height="${lh}" preserveAspectRatio="xMidYMid meet"/>`;
    hy = 46;
  } else {
    if (icon) b += `<image href="${icon}" x="${cx - 44}" y="30" width="88" height="88" preserveAspectRatio="xMidYMid meet"/>`;
    else b += uclMark(cx, 74, 42);
    b += text(up(s.title), cx, 150, { font: F.popBold, size: 24, anchor: 'middle', fill: '#FFFFFF', tracking: 0.06, maxWidth: W - 300 });
  }
  // faixa do título inclinada, com borda prateada (ex.: RESULTADOS DOS AMISTOSOS)
  const banner = up(s.banner ?? s.heading ?? s.kicker);
  const tw = Math.min(W - 180, Math.max(620, width(banner, F.popBold, 46) + 140)), th = 78, ty = 196 + hy, sk2 = 22;
  b += `<defs><linearGradient id="puBn" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16308F"/><stop offset="1" stop-color="#081650"/></linearGradient><linearGradient id="puSv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="0.5" stop-color="#AFC0EA"/><stop offset="1" stop-color="#E9EEFF"/></linearGradient></defs>`;
  b += `<path d="M${cx - tw / 2 + sk2} ${ty} L${cx + tw / 2 + sk2} ${ty} L${cx + tw / 2 - sk2} ${ty + th} L${cx - tw / 2 - sk2} ${ty + th} Z" fill="url(#puBn)" stroke="url(#puSv)" stroke-width="3"/>`;
  // texto em itálico (inclinado como a faixa)
  b += `<g transform="translate(${cx} ${ty + th / 2 + 16}) skewX(-12)">${text(banner, 0, 0, { font: F.popBold, size: 46, anchor: 'middle', fill: '#FFFFFF', maxWidth: tw - 90 })}</g>`;
  // data e total de gols logo abaixo
  const band = up(s.band ?? s.subtitle ?? '');
  if (band) b += text(band, cx, ty + th + 40, { font: F.popMed, size: 22, anchor: 'middle', fill: '#DCE5FF', tracking: 0.12, maxWidth: W - 200 });
  const top = ty + th + (band ? 70 : 36);
  const bottom = H - 70, gap = n > 8 ? 9 : 13;
  const rowH = Math.min(100, Math.floor((bottom - top - gap * (n - 1)) / n));
  const blockH = n * rowH + (n - 1) * gap, y0 = top + Math.min(30, Math.max(0, (bottom - top - blockH) / 2 - 10));
  b += `<defs><linearGradient id="puRow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#13297E" stop-opacity="0.95"/><stop offset="1" stop-color="#06134A" stop-opacity="0.95"/></linearGradient><linearGradient id="puEd" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8FA6E8"/><stop offset="0.5" stop-color="#F2F5FF"/><stop offset="1" stop-color="#8FA6E8"/></linearGradient><linearGradient id="puSc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="0.55" stop-color="#E3E9F8"/><stop offset="1" stop-color="#B9C6E6"/></linearGradient></defs>`;
  const ns = Math.min(28, rowH * 0.3), cs = Math.min(66, rowH * 0.72), sw = 168;
  games.forEach((g, i) => {
    const y = y0 + i * (rowH + gap), mid = y + rowH / 2;
    const played = g.hg !== null && g.ag !== null;
    // linha com contorno metálico e brilho no topo
    b += `<rect x="${x0}" y="${y}" width="${x1 - x0}" height="${rowH}" rx="10" fill="url(#puRow)" stroke="url(#puEd)" stroke-width="2.5"/><rect x="${x0 + 14}" y="${y + 3}" width="${x1 - x0 - 28}" height="2" rx="1" fill="#FFFFFF" opacity="0.28"/>`;
    b += crest(g.home.crest, g.home.name, x0 + 16 + cs / 2, mid, cs);
    b += crest(g.away.crest, g.away.name, x1 - 16 - cs / 2, mid, cs);
    // nomes em caixa alta, centralizados em cada metade
    const lA = x0 + 26 + cs, lB = cx - sw / 2 - 12, rA = cx + sw / 2 + 12, rB = x1 - 26 - cs;
    b += text(up(g.home.name), (lA + lB) / 2, mid + ns * 0.36, { font: F.popBold, size: ns, anchor: 'middle', fill: '#FFFFFF', maxWidth: lB - lA - 10 });
    b += text(up(g.away.name), (rA + rB) / 2, mid + ns * 0.36, { font: F.popBold, size: ns, anchor: 'middle', fill: '#FFFFFF', maxWidth: rB - rA - 10 });
    // placar em caixa prateada
    const sh = rowH - 18;
    b += `<rect x="${cx - sw / 2}" y="${mid - sh / 2}" width="${sw}" height="${sh}" rx="7" fill="url(#puSc)" stroke="#7F93C9" stroke-width="1.5"/>`;
    const fs = Math.min(42, rowH * 0.46);
    b += text(played ? `${g.hg} - ${g.ag}` : 'VS', cx, mid + fs * 0.36, { font: F.popBold, size: fs, anchor: 'middle', fill: '#0A1A4F' });
  });
  b += text(up(s.footer), cx, H - 40, { font: F.popMed, size: 17, anchor: 'middle', fill: '#AFC2E8', tracking: 0.18, maxWidth: W - 200 });
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

function painelArt(s: Extract<ArtSpec, { kind: 'painel' }>): string {
  if (s.style !== 'uel') return painelUclArt(s);
  const uel = s.style === 'uel';
  const games = s.games.slice(0, 10);
  const n = Math.max(games.length, 1);
  const top = 318, bottom = H - 150;
  const gap = n > 8 ? 10 : 14;
  const rowH = Math.min(104, Math.floor((bottom - top - gap * (n - 1)) / n));
  const x0 = 58, x1 = W - 58, cx = W / 2;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  let bg = '';
  bg += uefaBackdrop(uel, 'pnb');
  let body = bg;
  // cabeçalho
  if (icon) body += `<image href="${icon}" x="${cx - 40}" y="30" width="80" height="80" preserveAspectRatio="xMidYMid meet"/>`;
  else if (!uel) body += uclMark(cx, 70, 40);
  body += text(up(s.title), cx, 190, { font: uel ? F.black : F.semi, size: uel ? 84 : 74, anchor: 'middle', fill: '#FFFFFF', tracking: uel ? 0.02 : 0.08, maxWidth: W - 140 });
  // selo da fase (ex.: PRÉ-TEMPORADA)
  const kw = width(up(s.kicker), F.black, 30, 0.16) + 56;
  body += `<rect x="${cx - kw / 2}" y="210" width="${kw}" height="46" rx="${uel ? 0 : 23}" fill="${uel ? '#FF6A13' : '#FFFFFF'}"/>`;
  body += text(up(s.kicker), cx, 244, { font: F.black, size: 30, anchor: 'middle', fill: uel ? '#111111' : '#0E2775', tracking: 0.16 });
  if (s.subtitle) body += text(s.subtitle, cx, 294, { font: F.body, size: 24, anchor: 'middle', fill: uel ? '#B9B9B9' : '#C9D6FF', maxWidth: W - 160 });
  const nameW = cx - x0 - 190;
  body += `<defs><linearGradient id="pnRowC" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0A2273" stop-opacity="0.92"/><stop offset="0.5" stop-color="#1A45D6" stop-opacity="0.92"/><stop offset="1" stop-color="#0A2273" stop-opacity="0.92"/></linearGradient><linearGradient id="pnRowU" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1B1B1D" stop-opacity="0.95"/><stop offset="0.5" stop-color="#262628" stop-opacity="0.95"/><stop offset="1" stop-color="#1B1B1D" stop-opacity="0.95"/></linearGradient><linearGradient id="pnScoreU" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF9A3C"/><stop offset="1" stop-color="#E5500C"/></linearGradient></defs>`;
  // poucos jogos: o bloco fica centralizado no espaço livre
  const blockH = n * rowH + (n - 1) * gap, top2 = top + Math.max(0, (bottom - top - blockH) / 2 - 20);
  games.forEach((g, i) => {
    const y = top2 + i * (rowH + gap), mid = y + rowH / 2;
    const played = g.hg !== null && g.ag !== null;
    const ns = Math.min(34, rowH * 0.36);
    const cs = Math.min(66, rowH * 0.66);
    if (uel) {
      body += `<rect x="${x0}" y="${y}" width="${x1 - x0}" height="${rowH}" fill="url(#pnRowU)"/><rect x="${x0}" y="${y}" width="6" height="${rowH}" fill="#FF6A13"/><rect x="${x1 - 6}" y="${y}" width="6" height="${rowH}" fill="#FF6A13"/>`;
      // placar num paralelogramo laranja (corte diagonal, como os chevrons da marca)
      body += `<path d="M${cx - 62} ${y + 6} L${cx + 82} ${y + 6} L${cx + 62} ${y + rowH - 6} L${cx - 82} ${y + rowH - 6} Z" fill="url(#pnScoreU)"/>`;
      body += text(up(g.home.name), cx - 150, mid + ns * 0.36, { font: F.black, size: ns, anchor: 'end', fill: '#FFFFFF', maxWidth: nameW });
      body += crest(g.home.crest, g.home.name, cx - 112, mid, cs * 0.82);
      body += crest(g.away.crest, g.away.name, cx + 112, mid, cs * 0.82);
      body += text(up(g.away.name), cx + 150, mid + ns * 0.36, { font: F.black, size: ns, fill: '#FFFFFF', maxWidth: nameW });
      body += text(played ? `${g.hg}-${g.ag}` : 'VS', cx, mid + Math.min(50, rowH * 0.5) * 0.36, { font: F.black, size: Math.min(50, rowH * 0.5), anchor: 'middle', fill: '#111111' });
    } else {
      body += `<rect x="${x0}" y="${y}" width="${x1 - x0}" height="${rowH}" rx="${rowH / 2}" fill="url(#pnRowC)" stroke="#8FA9FF" stroke-opacity="0.45" stroke-width="1.5"/><rect x="${x0 + rowH / 2}" y="${y + 1}" width="${x1 - x0 - rowH}" height="1.5" fill="#FFFFFF" opacity="0.35"/>`;
      body += `<rect x="${cx - 78}" y="${y + rowH * 0.18}" width="156" height="${rowH * 0.64}" rx="${rowH * 0.32}" fill="#FFFFFF"/>`;
      body += `<circle cx="${x0 + 18 + cs / 2}" cy="${mid}" r="${cs / 2}" fill="#FFFFFF"/>` + crest(g.home.crest, g.home.name, x0 + 18 + cs / 2, mid, cs * 0.72);
      body += `<circle cx="${x1 - 18 - cs / 2}" cy="${mid}" r="${cs / 2}" fill="#FFFFFF"/>` + crest(g.away.crest, g.away.name, x1 - 18 - cs / 2, mid, cs * 0.72);
      body += text(up(g.home.name), x0 + 36 + cs, mid + ns * 0.36, { font: F.semi, size: ns, fill: '#FFFFFF', maxWidth: cx - x0 - cs - 120 });
      body += text(up(g.away.name), x1 - 36 - cs, mid + ns * 0.36, { font: F.semi, size: ns, anchor: 'end', fill: '#FFFFFF', maxWidth: cx - x0 - cs - 120 });
      body += text(played ? `${g.hg} - ${g.ag}` : 'VS', cx, mid + Math.min(44, rowH * 0.42) * 0.36, { font: F.black, size: Math.min(44, rowH * 0.42), anchor: 'middle', fill: '#071C6B' });
    }
  });
  // rodapé
  const fy = H - 72;
  body += text(up(s.footer), cx, fy, { font: F.bold, size: 26, anchor: 'middle', fill: uel ? '#FFFFFF' : '#C9D6FF', tracking: 0.14, maxWidth: W - 160 });
  if (!uel && icon) body += `<image href="${icon}" x="${cx - 24}" y="${fy + 14}" width="48" height="48" preserveAspectRatio="xMidYMid meet"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`;
}








/* ---------- Tema Champions/Europa League para Time da Rodada e Craque da Rodada (estilo campo de fantasy) ---------- */

/* ---------- Kit visual próprio: Champions (noite de gala) e Europa League (noite laranja) ----------
 * Desenho original da liga, inspirado nas transmissões europeias, sem logotipos de terceiros. */
function prand(seed: number) {
  let x = seed % 2147483647 || 1;
  return () => ((x = (x * 16807) % 2147483647) / 2147483647);
}
function star5(x: number, y: number, r: number, fill: string, op = 1, rot = 0): string {
  let d = '';
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + rot + (k * Math.PI) / 5, rr = k % 2 ? r * 0.42 : r;
    d += `${k ? 'L' : 'M'}${(x + rr * Math.cos(a)).toFixed(1)} ${(y + rr * Math.sin(a)).toFixed(1)}`;
  }
  return `<path d="${d}Z" fill="${fill}" opacity="${op}"/>`;
}
/** Fundos fotográficos da Champions (imagens enviadas pelo dono da liga) com véu azul para o texto ficar legível.
 * 1: bola de estrelas em neon sobre o estádio · 2: estádio iluminado visto do alto · 3: céu limpo com o estádio no horizonte. */
function uclPhoto(id: string, w: number, h: number, pick?: 1 | 2 | 3, veil = 0.5): string | null {
  const n = pick ?? ((([...id].reduce((t, c) => t + c.charCodeAt(0), 0)) % 3) + 1) as 1 | 2 | 3;
  const img = brandAsset(`ucl-bg${n}.jpg`, 'image/jpeg');
  if (!img) return null;
  const align = n === 1 ? 'xMidYMid' : 'xMidYMax';
  return `<defs><linearGradient id="${id}ph" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#030B33" stop-opacity="${Math.min(0.9, veil + 0.15).toFixed(2)}"/><stop offset="0.6" stop-color="#030B33" stop-opacity="${veil.toFixed(2)}"/><stop offset="1" stop-color="#030B33" stop-opacity="${Math.max(0.05, veil - 0.35).toFixed(2)}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="#030B33"/><image href="${img}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="${align} slice"/><rect width="${w}" height="${h}" fill="url(#${id}ph)"/>`;
}
/** Fundo temático completo (BW×BH). `focus` é onde fica o brilho principal (normalmente atrás do título). */
function uefaBackdrop(uel: boolean, id: string, o: { w?: number; h?: number; focusY?: number; frame?: boolean; crown?: boolean; photo?: boolean; pick?: 1 | 2 | 3; veil?: number } = {}): string {
  const w = o.w ?? W, h = o.h ?? H, fy = o.focusY ?? Math.min(220, h * 0.18), cx = w / 2;
  const rnd = prand(uel ? 7331 : 4242);
  let b = '';
  const photo = !uel && o.photo !== false ? uclPhoto(id, w, h, o.pick, o.veil ?? 0.5) : null;
  if (photo) return photo + (o.frame !== false ? uefaFrame(false, id, w, h) : '');
  if (!uel) {
    b += `<defs>
      <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#030A2E"/><stop offset="0.45" stop-color="#071C6B"/><stop offset="1" stop-color="#020718"/></linearGradient>
      <radialGradient id="${id}s" cx="${cx}" cy="${fy}" r="${w * 0.75}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#3D6BFF" stop-opacity="0.55"/><stop offset="0.35" stop-color="#1A3BB8" stop-opacity="0.28"/><stop offset="1" stop-color="#1A3BB8" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#DDE7FF" stop-opacity="0.26"/><stop offset="1" stop-color="#DDE7FF" stop-opacity="0"/></linearGradient>
      <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020718" stop-opacity="0"/><stop offset="1" stop-color="#020718" stop-opacity="0.85"/></linearGradient>
      <linearGradient id="${id}ag" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9FB6FF" stop-opacity="0"/><stop offset="0.5" stop-color="#FFFFFF"/><stop offset="1" stop-color="#9FB6FF" stop-opacity="0"/></linearGradient>
    </defs>`;
    b += `<rect width="${w}" height="${h}" fill="url(#${id}b)"/><rect width="${w}" height="${h}" fill="url(#${id}s)"/>`;
    // feixes de luz do estádio saindo do alto
    for (const [x0, sk] of [[cx - w * 0.36, -1], [cx + w * 0.36, 1], [cx - w * 0.12, -0.4], [cx + w * 0.12, 0.4]] as Array<[number, number]>) {
      b += `<path d="M${x0 - 18} -10 L${x0 + 18} -10 L${x0 + sk * w * 0.22 + 120} ${h * 0.72} L${x0 + sk * w * 0.22 - 120} ${h * 0.72} Z" fill="url(#${id}r)" opacity="0.55"/>`;
    }
    // anéis concêntricos atrás do título
    for (let i = 0; i < 6; i++) b += `<ellipse cx="${cx}" cy="${fy}" rx="${170 + i * 125}" ry="${(170 + i * 125) * 0.92}" fill="none" stroke="#8FA9FF" stroke-width="${i === 1 ? 2.5 : 1.2}" opacity="${(0.24 - i * 0.032).toFixed(3)}"/>`;
    // coroa de estrelas em arco (8 grandes + poeira de estrelas)
    const R = Math.min(w * 0.42, 470);
    for (let i = 0; i < (o.crown === false ? 0 : 9); i++) {
      const a = Math.PI + (i / 8) * Math.PI, x = cx + Math.cos(a) * R, y = fy + 40 + Math.sin(a) * R * 0.38;
      if (y < -20) continue;
      b += star5(x, y, i % 2 ? 9 : 13, '#FFFFFF', i % 2 ? 0.55 : 0.85);
    }
    for (let i = 0; i < 130; i++) {
      const x = rnd() * w, y = rnd() * h * 0.62, r = 0.6 + rnd() * 1.8;
      b += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(1)}" fill="#E6EEFF" opacity="${(0.15 + rnd() * 0.5).toFixed(2)}"/>`;
    }
    for (let i = 0; i < 7; i++) b += star5(rnd() * w, 40 + rnd() * h * 0.5, 3 + rnd() * 4, '#FFFFFF', 0.35 + rnd() * 0.4, rnd());
    // ondas prateadas na base (assinatura da noite de gala)
    for (let i = 0; i < 4; i++) {
      const y0 = h - 170 + i * 26;
      b += `<path d="M-20 ${y0} C ${w * 0.25} ${y0 - 60 - i * 8}, ${w * 0.55} ${y0 + 50}, ${w + 20} ${y0 - 40 + i * 6}" fill="none" stroke="#8FA9FF" stroke-width="${i === 0 ? 2.5 : 1.3}" opacity="${(0.32 - i * 0.06).toFixed(2)}"/>`;
    }
    b += `<rect y="${h * 0.55}" width="${w}" height="${h * 0.45}" fill="url(#${id}f)"/>`;
  } else {
    b += `<defs>
      <radialGradient id="${id}g" cx="${cx}" cy="${fy}" r="${w * 0.8}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#3A1A06"/><stop offset="0.45" stop-color="#140A04"/><stop offset="1" stop-color="#050505"/></radialGradient>
      <linearGradient id="${id}o" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#FFB347"/><stop offset="0.5" stop-color="#FF6A13"/><stop offset="1" stop-color="#B8320A"/></linearGradient>
      <linearGradient id="${id}o2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF6A13" stop-opacity="0"/><stop offset="0.6" stop-color="#FF6A13" stop-opacity="0.9"/><stop offset="1" stop-color="#FFB347"/></linearGradient>
      <pattern id="${id}h" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)"><rect width="2" height="14" fill="#FFFFFF" opacity="0.035"/></pattern>
      <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050505" stop-opacity="0"/><stop offset="1" stop-color="#050505" stop-opacity="0.9"/></linearGradient>
      <linearGradient id="${id}ag" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FF6A13" stop-opacity="0"/><stop offset="0.5" stop-color="#FFB347"/><stop offset="1" stop-color="#FF6A13" stop-opacity="0"/></linearGradient>
    </defs>`;
    b += `<rect width="${w}" height="${h}" fill="url(#${id}g)"/><rect width="${w}" height="${h}" fill="url(#${id}h)"/>`;
    // arcos laranja varrendo do canto inferior esquerdo ao superior direito (movimento)
    for (let i = 0; i < 9; i++) {
      const k = i * 30, sw = i % 3 === 0 ? 22 : i % 3 === 1 ? 9 : 4;
      b += `<path d="M${-120 + k} ${h + 40} C ${w * 0.15 + k} ${h * 0.55}, ${w * 0.55 + k * 0.6} ${h * 0.18 - k * 0.3}, ${w + 160} ${-60 + k * 0.5}" fill="none" stroke="url(#${id}o)" stroke-width="${sw}" opacity="${(0.9 - i * 0.085).toFixed(2)}" stroke-linecap="round" transform="translate(${w * 0.52} 0)"/>`;
    }
    // cunha de chevrons no canto superior esquerdo
    for (let i = 0; i < 5; i++) {
      const o2 = i * 30;
      b += `<path d="M${-40} ${60 + o2} L${110 + o2 * 0.4} ${-20} " fill="none" stroke="url(#${id}o2)" stroke-width="${i === 0 ? 10 : 4}" opacity="${(0.75 - i * 0.12).toFixed(2)}"/>`;
    }
    // centro mais escuro para o texto respirar sobre os arcos
    b += `<defs><radialGradient id="${id}v" cx="${cx}" cy="${h * 0.5}" r="${Math.min(w, h) * 0.55}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#050505" stop-opacity="0.7"/><stop offset="1" stop-color="#050505" stop-opacity="0"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#${id}v)"/>`;
    // brasas
    for (let i = 0; i < 60; i++) {
      const x = rnd() * w, y = rnd() * h, r = 0.8 + rnd() * 2.2;
      b += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${r.toFixed(1)}" fill="#FFB347" opacity="${(0.08 + rnd() * 0.35).toFixed(2)}"/>`;
    }
    b += `<rect y="${h * 0.6}" width="${w}" height="${h * 0.4}" fill="url(#${id}f)"/>`;
  }
  if (o.frame !== false) b += uefaFrame(uel, id, w, h);
  return b;
}
/** Moldura fina com cantos marcados, como a vinheta das transmissões. */
function uefaFrame(uel: boolean, id: string, w = W, h = H): string {
  const m = 22, c = 46, col = uel ? '#FF8A3D' : '#C9D6FF';
  let f = `<rect x="${m}" y="${m}" width="${w - m * 2}" height="${h - m * 2}" fill="none" stroke="${col}" stroke-width="1.2" opacity="0.35"/>`;
  for (const [x, y, sx, sy] of [[m, m, 1, 1], [w - m, m, -1, 1], [m, h - m, 1, -1], [w - m, h - m, -1, -1]] as Array<[number, number, number, number]>)
    f += `<path d="M${x} ${y + sy * c} L${x} ${y} L${x + sx * c} ${y}" fill="none" stroke="${col}" stroke-width="4" opacity="0.9"/>`;
  // filete luminoso no topo
  f += `<defs><linearGradient id="${id}fl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${col}" stop-opacity="0"/><stop offset="0.5" stop-color="#FFFFFF"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs><rect x="${w * 0.25}" y="${m - 1}" width="${w * 0.5}" height="3" fill="url(#${id}fl)"/>`;
  return f;
}

function uefaBg(uel: boolean, id: string): string {
  return uefaBackdrop(uel, id);
}
function smallStar(x: number, y: number, r: number, fill: string) {
  let pts = '';
  for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.45 : r; pts += `${(x + rr * Math.cos(a)).toFixed(1)},${(y + rr * Math.sin(a)).toFixed(1)} `; }
  return `<polygon points="${pts}" fill="${fill}"/>`;
}

/* ---------- Seleção da Rodada v2 (Champions azul/ciano · Europa preto/laranja) ----------
 * Componentes: cabeçalho, campo tático em perspectiva, card de jogador (camisa do clube + escudo no lugar da foto,
 * nome, nota, gols e assistências), destaque dourado do craque e cards de craque, técnico e números da seleção. */
type TrPlayer = Extract<ArtSpec, { kind: 'timeRodada' }>['players'][number];
interface TrTheme { uel: boolean; acc: string; acc2: string; deep: string; card: string; card2: string; edge: string; line: string; note: [string, string]; noteInk: string }
const TR_GOLD = '#FFC93C';
function trTheme(uel: boolean): TrTheme {
  return uel
    ? { uel, acc: '#FF7A1A', acc2: '#FFB15A', deep: '#070605', card: '#1B1714', card2: '#0E0B09', edge: '#FF8A2B', line: '#FF8A2B', note: ['#FFB04A', '#FF6A13'], noteInk: '#1A0B00' }
    : { uel, acc: '#38D6FF', acc2: '#7FE8FF', deep: '#030A30', card: '#10257A', card2: '#081552', edge: '#5FA8FF', line: '#4F8BFF', note: ['#8CF0FF', '#2BC4F0'], noteInk: '#04183F' };
}
const trDec = (n: number) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
function trCrown(x: number, y: number, w: number, fill = TR_GOLD): string {
  const h = w * 0.62;
  return `<path d="M${x - w / 2} ${y + h} L${x - w / 2} ${y + h * 0.25} L${x - w / 4} ${y + h * 0.55} L${x} ${y} L${x + w / 4} ${y + h * 0.55} L${x + w / 2} ${y + h * 0.25} L${x + w / 2} ${y + h} Z" fill="${fill}" stroke="#7A5A00" stroke-width="1.5" stroke-linejoin="round"/>`;
}
function trAssistIcon(x: number, y: number, r: number, c: string): string {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${c}" stroke-width="2"/>` + text('A', x, y + r * 0.42, { font: F.popBold, size: r * 1.25, anchor: 'middle', fill: c });
}
/** Card de jogador. (x, y) = canto superior esquerdo. */
function trPlayerCard(p: TrPlayer, x: number, y: number, w: number, t: TrTheme, id: string): string {
  const h = Math.round(w * 0.78), top = Math.round(h * 0.5), r = 16;
  const gold = p.craque, edge = gold ? TR_GOLD : t.edge;
  const [c1, c2] = p.colors ?? ['#1F3A8A', '#FFFFFF'];
  let b = `<defs><linearGradient id="${id}k" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}" stop-opacity="0.95"/><stop offset="1" stop-color="${t.card2}" stop-opacity="0.95"/></linearGradient>
    <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.card}"/><stop offset="1" stop-color="${t.card2}"/></linearGradient>
    <linearGradient id="${id}n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${gold ? '#FFE27A' : t.note[0]}"/><stop offset="1" stop-color="${gold ? '#F2A900' : t.note[1]}"/></linearGradient>
    <clipPath id="${id}c"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath></defs>`;
  // sombra + brilho do craque
  b += `<rect x="${x}" y="${y + 6}" width="${w}" height="${h}" rx="${r}" fill="#000000" opacity="0.45"/>`;
  if (gold) b += `<rect x="${x - 5}" y="${y - 5}" width="${w + 10}" height="${h + 10}" rx="${r + 4}" fill="none" stroke="${TR_GOLD}" stroke-width="6" opacity="0.35"/>`;
  b += `<g clip-path="url(#${id}c)"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id}b)"/><rect x="${x}" y="${y}" width="${w}" height="${top}" fill="url(#${id}k)"/>`;
  // "foto": camisa do clube nas cores do time (sem imagem de pessoa real)
  b += kitShirt(x + w * 0.66, y + top * 0.62, top * 1.05, c1, c2, null, 0, false, true);
  b += `<rect x="${x}" y="${y + top - 2}" width="${w}" height="3" fill="${edge}" opacity="0.9"/></g>`;
  b += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="${edge}" stroke-width="${gold ? 3.5 : 2}"/>`;
  // escudo do clube em destaque
  const cs = top * 0.78;
  b += `<circle cx="${x + 12 + cs / 2}" cy="${y + top / 2}" r="${cs / 2 + 3}" fill="#FFFFFF"/>` + crest(p.crest, p.club, x + 12 + cs / 2, y + top / 2, cs * 0.86);
  // nome + nota
  const rowY = y + top + (h - top) * 0.42;
  const nw = Math.max(58, w * 0.3), nh = 32;
  b += text(p.name.toLocaleUpperCase('pt-BR'), x + 12, rowY + 7, { font: F.popBold, size: Math.min(20, w * 0.095), fill: '#FFFFFF', maxWidth: w - nw - 28 });
  b += `<rect x="${x + w - nw - 10}" y="${rowY - nh / 2}" width="${nw}" height="${nh}" rx="${nh / 2}" fill="url(#${id}n)"/>`;
  b += text(trDec(p.rating), x + w - nw / 2 - 10, rowY + 8, { font: F.popBold, size: 22, anchor: 'middle', fill: gold ? '#3A2600' : t.noteInk });
  // scouts: gols e assistências
  const sy = y + h - 17, ink = '#E8EEFF';
  b += `<rect x="${x + 10}" y="${sy - 15}" width="${w - 20}" height="1" fill="#FFFFFF" opacity="0.15"/>`;
  b += ballIcon(x + w * 0.2, sy - 1, 8, ink) + text(`${p.goals}G`, x + w * 0.2 + 14, sy + 5, { font: F.popBold, size: 16, fill: ink });
  b += trAssistIcon(x + w * 0.62, sy - 1, 8, ink) + text(`${p.assists}A`, x + w * 0.62 + 14, sy + 5, { font: F.popBold, size: 16, fill: ink });
  if (gold) b += trCrown(x + 28, y - 30, 34);
  return b;
}
/** Linhas de jogadores conforme a formação (atacantes no alto, goleiro embaixo). */
function trRows(players: TrPlayer[]): TrPlayer[][] {
  const order: Array<TrPlayer['group']> = ['ATT', 'MID', 'DEF', 'GK'];
  const rows = order.map((g) => players.filter((p) => p.group === g)).filter((r) => r.length);
  // linha com 6+ (ex.: 4-2-3-1 agrupado como MID) vira duas
  return rows.flatMap((r) => (r.length > 5 ? [r.slice(0, Math.ceil(r.length / 2)), r.slice(Math.ceil(r.length / 2))] : [r]));
}
function timeRodadaV2Art(s: Extract<ArtSpec, { kind: 'timeRodada' }>, uel: boolean, comp: string): string {
  const t = trTheme(uel), up = (x: string) => x.toLocaleUpperCase('pt-BR');
  const WW = 1080, HH = 1440, cx = WW / 2;
  // ---- fundo: estádio à noite, holofotes e estrelas/arcos (desenhado, sem imagem de referência) ----
  let b = `<defs><radialGradient id="v2bg" cx="${cx}" cy="560" r="900" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${uel ? '#2A1608' : '#0F2B8F'}"/><stop offset="0.55" stop-color="${uel ? '#110A05' : '#071A63'}"/><stop offset="1" stop-color="${t.deep}"/></radialGradient>
    <radialGradient id="v2sp" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.9"/><stop offset="0.25" stop-color="${uel ? '#FFD9A8' : '#BFE4FF'}" stop-opacity="0.5"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>
    <linearGradient id="v2beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#FFB36B' : '#9FD4FF'}" stop-opacity="0.22"/><stop offset="1" stop-color="${uel ? '#FFB36B' : '#9FD4FF'}" stop-opacity="0"/></linearGradient>
    <linearGradient id="v2ttl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${t.acc2}"/><stop offset="1" stop-color="${t.acc}"/></linearGradient>
    <linearGradient id="v2fld" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#140E0A' : '#0A1F6E'}" stop-opacity="0.85"/><stop offset="1" stop-color="${uel ? '#0A0806' : '#061450'}" stop-opacity="0.92"/></linearGradient>
    <filter id="v2gl" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="5"/></filter></defs>
    <rect width="${WW}" height="${HH}" fill="url(#v2bg)"/>`;
  // arquibancada iluminada nas laterais
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? 0 : WW;
    b += `<path d="M${x0} 300 L${x0 + side * 150} 360 L${x0 + side * 150} 760 L${x0} 820 Z" fill="${uel ? '#3A2210' : '#13307F'}" opacity="0.55"/>`;
    for (let i = 0; i < 7; i++) b += `<circle cx="${x0 + side * (40 + (i % 3) * 38)}" cy="${250 + i * 22}" r="${10 - (i % 3) * 2}" fill="url(#v2sp)"/>`;
    b += `<path d="M${x0 + side * 60} 250 L${x0 + side * 520} 900 L${x0 + side * 300} 900 Z" fill="url(#v2beam)"/>`;
  }
  if (!uel) {
    const star = (x: number, y: number, r: number, rot: number, op: number) => { let d = ''; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + rot + (k * Math.PI) / 5, rr = k % 2 ? r * 0.4 : r; d += `${k ? 'L' : 'M'}${(x + rr * Math.cos(a)).toFixed(1)} ${(y + rr * Math.sin(a)).toFixed(1)}`; } return `<path d="${d}Z" fill="#5FA8FF" fill-opacity="${op * 0.35}" stroke="#8FC8FF" stroke-opacity="${op}" stroke-width="3"/>`; };
    b += star(-20, 30, 190, 0.3, 0.5) + star(WW + 10, 40, 220, -0.2, 0.55) + star(WW - 40, HH - 200, 150, 0.5, 0.25);
    for (let i = 0; i < 60; i++) { const rx = (i * 137.5) % WW, ry = (i * 71.3) % 300; b += `<circle cx="${rx.toFixed(0)}" cy="${ry.toFixed(0)}" r="${(1 + (i % 3) * 0.6).toFixed(1)}" fill="#DDEBFF" opacity="${(0.25 + (i % 5) * 0.1).toFixed(2)}"/>`; }
  } else {
    for (let i = 0; i < 6; i++) b += `<path d="M${-80 + i * 26} -20 L${260 + i * 26} -20 L${-80 + i * 26} ${300 - i * 10} Z" fill="#FF6A13" opacity="${0.18 - i * 0.025}"/>` + `<path d="M${WW + 80 - i * 26} ${HH + 20} L${WW - 300 - i * 26} ${HH + 20} L${WW + 80 - i * 26} ${HH - 360 + i * 10} Z" fill="#FF6A13" opacity="${0.16 - i * 0.022}"/>`;
  }
  // ---- cabeçalho ----
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : brandAsset('uel-logo.png', 'image/png');
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (logo) b += `<image href="${logo}" x="60" y="40" width="190" height="178" preserveAspectRatio="xMidYMid meet"/>`;
  else if (icon) b += `<image href="${icon}" x="60" y="34" width="130" height="130" preserveAspectRatio="xMidYMid meet"/>` + text(up(comp), 125, 196, { font: F.popBold, size: 20, anchor: 'middle', fill: '#FFFFFF', maxWidth: 200 });
  if (uel) {
    // seletor de competição (Europa ativa)
    const px = cx - 270, pw = 540;
    b += `<rect x="${px}" y="30" width="${pw}" height="56" rx="28" fill="#000000" opacity="0.55" stroke="#5A4634" stroke-width="1.5"/><rect x="${cx}" y="33" width="${pw / 2 - 3}" height="50" rx="25" fill="#FF6A13" opacity="0.9"/>`;
    b += text('CHAMPIONS LEAGUE', px + pw / 4, 66, { font: F.popBold, size: 18, anchor: 'middle', fill: '#C9C2BA' }) + text('EUROPA LEAGUE', cx + pw / 4, 66, { font: F.popBold, size: 18, anchor: 'middle', fill: '#FFFFFF' });
    b += `<g transform="translate(${cx + 70} 160) skewX(-8)">${text('SELEÇÃO DA', -20, 0, { font: F.popBold, size: 62, anchor: 'end', fill: '#FFFFFF' })}${text('RODADA', -4, 0, { font: F.popBold, size: 62, fill: t.acc })}</g>`;
    b += `<rect x="${cx - 250}" y="205" width="130" height="2" fill="${t.acc}"/><rect x="${cx + 120}" y="205" width="130" height="2" fill="${t.acc}"/>`;
    b += text(`RODADA ${s.round}`, cx, 214, { font: F.popBold, size: 28, anchor: 'middle', fill: '#FFFFFF', tracking: 0.3 });
  } else {
    b += text(up(comp), cx, 46, { font: F.popMed, size: 20, anchor: 'middle', fill: '#FFFFFF', tracking: 0.4 });
    b += text('SELEÇÃO DA', cx, 118, { font: F.popBold, size: 64, anchor: 'middle', fill: '#FFFFFF' });
    b += `<g transform="translate(${cx} 198) skewX(-8)">${text('RODADA', 0, 0, { font: F.popBold, size: 96, anchor: 'middle', fill: 'url(#v2ttl)' })}</g>`;
    b += `<rect x="${cx - 120}" y="214" width="240" height="44" rx="22" fill="#0A1D66" stroke="${t.edge}" stroke-width="2"/>` + text(`RODADA ${s.round}`, cx, 245, { font: F.popBold, size: 24, anchor: 'middle', fill: t.acc2, tracking: 0.3 });
  }
  // esquema tático
  const fx = WW - 250, fy0 = uel ? 180 : 120;
  b += `<rect x="${fx}" y="${fy0}" width="200" height="${uel ? 56 : 86}" rx="14" fill="#000000" opacity="0.4" stroke="${t.edge}" stroke-width="2"/>`;
  if (uel) b += text(s.formation, fx + 100, fy0 + 38, { font: F.popBold, size: 30, anchor: 'middle', fill: '#FFFFFF' });
  else {
    b += `<path d="M${fx + 20} ${fy0 + 66} L${fx + 30} ${fy0 + 22} L${fx + 80} ${fy0 + 22} L${fx + 90} ${fy0 + 66} Z M${fx + 55} ${fy0 + 22} V${fy0 + 66} M${fx + 44} ${fy0 + 22} V${fy0 + 30} H${fx + 66} V${fy0 + 22}" fill="none" stroke="#DDEBFF" stroke-width="2"/>`;
    b += text('ESQUEMA', fx + 146, fy0 + 34, { font: F.popBold, size: 16, anchor: 'middle', fill: '#DDEBFF', tracking: 0.08 }) + text(s.formation, fx + 146, fy0 + 70, { font: F.popBold, size: 32, anchor: 'middle', fill: '#FFFFFF' });
  }
  // ---- campo tático em perspectiva ----
  const fT = 290, fB = 1080, wT = 800, wB = 1040;
  const xl = (y: number) => cx - (wT + ((wB - wT) * (y - fT)) / (fB - fT)) / 2, xr = (y: number) => WW - xl(y);
  const L = (d: string) => `<path d="${d}" fill="none" stroke="${t.line}" stroke-width="8" opacity="0.35" filter="url(#v2gl)"/><path d="${d}" fill="none" stroke="${uel ? '#FFC38A' : '#9CC8FF'}" stroke-width="2.5" opacity="0.85"/>`;
  b += `<path d="M${xl(fT)} ${fT} L${xr(fT)} ${fT} L${xr(fB)} ${fB} L${xl(fB)} ${fB} Z" fill="url(#v2fld)"/>`;
  const mY = fT + (fB - fT) * 0.33, pbY = fB - 160, gaY = fB - 70;
  let pitch = `M${xl(fT)} ${fT} L${xr(fT)} ${fT} L${xr(fB)} ${fB} L${xl(fB)} ${fB} Z M${xl(mY)} ${mY} L${xr(mY)} ${mY} M${cx - 130} ${mY} A130 62 0 1 0 ${cx + 130} ${mY} A130 62 0 1 0 ${cx - 130} ${mY}`;
  pitch += ` M${cx - 300} ${fB} L${cx - 280} ${pbY} L${cx + 280} ${pbY} L${cx + 300} ${fB} M${cx - 140} ${fB} L${cx - 132} ${gaY} L${cx + 132} ${gaY} L${cx + 140} ${fB} M${cx - 100} ${pbY} A120 44 0 0 1 ${cx + 100} ${pbY}`;
  pitch += ` M${xl(fT) + 30} ${fT} A30 30 0 0 1 ${xl(fT)} ${fT + 28} M${xr(fT) - 30} ${fT} A30 30 0 0 0 ${xr(fT)} ${fT + 28}`;
  b += L(pitch);
  // ---- jogadores: posicionamento dinâmico por formação ----
  const rows = trRows(s.players);
  const n = rows.length;
  const firstY = fT + 18, lastY = fB - 210;
  let k = 0;
  rows.forEach((row, ri) => {
    const y = n === 1 ? firstY : firstY + ((lastY - firstY) * ri) / (n - 1);
    const l = xl(y) + 14, r = xr(y) - 14, cnt = row.length;
    const w = Math.min(228, (r - l - (cnt - 1) * 14) / cnt);
    const total = cnt * w + (cnt - 1) * 14, x0 = cx - total / 2;
    row.forEach((p, i) => { b += trPlayerCard(p, x0 + i * (w + 14), y, w, t, `pc${k++}`); });
  });
  // ---- cards de resumo: craque, técnico e números ----
  const by = 1110, bh = 300;
  const panel = (x: number, w: number, gold = false) => `<rect x="${x}" y="${by}" width="${w}" height="${bh}" rx="22" fill="${uel ? '#120D09' : '#07185A'}" opacity="0.92" stroke="${gold ? TR_GOLD : t.edge}" stroke-width="2.5"/>`;
  const label = (x: number, w: number, txt: string, crown = false) => {
    const fsz = width(txt, F.popBold, 20, 0.04) + (crown ? 78 : 36) > w - 16 ? 16 : 20;
    const lw = Math.min(w - 16, width(txt, F.popBold, fsz, 0.04) + (crown ? 78 : 36));
    return `<rect x="${x + (w - lw) / 2}" y="${by - 20}" width="${lw}" height="40" rx="20" fill="${uel ? '#2A1608' : '#0C2480'}" stroke="${crown ? TR_GOLD : t.edge}" stroke-width="2"/>` + (crown ? trCrown(x + (w - lw) / 2 + 26, by - 10, 24) : '') + text(txt, x + w / 2 + (crown ? 20 : 0), by + 7, { font: F.popBold, size: fsz, anchor: 'middle', fill: crown ? TR_GOLD : '#FFFFFF', tracking: 0.04, maxWidth: lw - (crown ? 60 : 20) });
  };
  const cr = s.players.find((p) => p.craque) ?? s.players.slice().sort((a, c) => c.rating - a.rating)[0];
  // craque
  const cX = 30, cW = 450;
  b += panel(cX, cW, true) + label(cX, cW, 'CRAQUE DA RODADA', true);
  if (cr) {
    const [k1, k2] = cr.colors ?? ['#1F3A8A', '#FFFFFF'];
    b += `<circle cx="${cX + 110}" cy="${by + 150}" r="92" fill="${k1}" opacity="0.35"/>` + kitShirt(cX + 110, by + 160, 170, k1, k2, null, 0, false, true);
    b += `<circle cx="${cX + 110}" cy="${by + 146}" r="40" fill="#FFFFFF"/>` + crest(cr.crest, cr.club, cX + 110, by + 146, 64);
    b += text(up(cr.name), cX + 330, by + 88, { font: F.popBold, size: 34, anchor: 'middle', fill: '#FFFFFF', maxWidth: 220 });
    b += text(up(cr.club), cX + 330, by + 118, { font: F.popMed, size: 17, anchor: 'middle', fill: '#DDE6FF', maxWidth: 220 });
    b += `<rect x="${cX + 262}" y="${by + 136}" width="136" height="60" rx="30" fill="${TR_GOLD}"/>` + text(trDec(cr.rating), cX + 330, by + 180, { font: F.popBold, size: 38, anchor: 'middle', fill: '#3A2600' });
    b += ballIcon(cX + 262, by + 236, 11, '#FFFFFF') + text(`${cr.goals} GOL${cr.goals === 1 ? '' : 'S'}`, cX + 280, by + 243, { font: F.popBold, size: 19, fill: '#FFFFFF' });
    b += trAssistIcon(cX + 262, by + 270, 11, '#FFFFFF') + text(`${cr.assists} ASSIST.`, cX + 280, by + 277, { font: F.popBold, size: 19, fill: '#FFFFFF' });
  }
  // técnico da rodada
  const tX = 500, tW = 230;
  b += panel(tX, tW) + label(tX, tW, 'TÉCNICO DA RODADA');
  const cm = s.coachLine?.match(/@([^(]+?)\s*\((\d+)/);
  const counts = new Map<string, { n: number; p: TrPlayer }>();
  for (const p of s.players) counts.set(p.club, { n: (counts.get(p.club)?.n ?? 0) + 1, p });
  const topClub = [...counts.values()].sort((a, c) => c.n - a.n)[0];
  if (topClub) b += `<circle cx="${tX + tW / 2}" cy="${by + 100}" r="48" fill="#FFFFFF"/>` + crest(topClub.p.crest, topClub.p.club, tX + tW / 2, by + 100, 76);
  b += text(cm ? `@${cm[1]!.trim()}` : topClub ? topClub.p.club : '—', tX + tW / 2, by + 186, { font: F.popBold, size: 24, anchor: 'middle', fill: '#FFFFFF', maxWidth: tW - 24 });
  if (topClub) b += text(up(topClub.p.club), tX + tW / 2, by + 212, { font: F.popMed, size: 15, anchor: 'middle', fill: t.acc2, maxWidth: tW - 24 });
  const nIn = cm ? Number(cm[2]) : topClub?.n ?? 0;
  b += `<rect x="${tX + 30}" y="${by + 234}" width="${tW - 60}" height="42" rx="21" fill="${t.acc}" opacity="0.95"/>` + text(`${nIn} NA SELEÇÃO`, tX + tW / 2, by + 262, { font: F.popBold, size: 18, anchor: 'middle', fill: uel ? '#1A0B00' : '#04183F' });
  // números da seleção
  const nX = 750, nW = 300;
  b += panel(nX, nW) + label(nX, nW, 'NÚMEROS DA SELEÇÃO');
  const notas = s.players.map((p) => p.rating).filter((x) => x > 0);
  const soma = notas.reduce((a, c) => a + c, 0), media = notas.length ? soma / notas.length : 0;
  const gols = s.players.reduce((a, p) => a + p.goals, 0), ast = s.players.reduce((a, p) => a + p.assists, 0);
  const cell = (x: number, y: number, lbl: string, val: string, ic: string) => ic + text(lbl, x, y + 30, { font: F.popBold, size: 15, anchor: 'middle', fill: '#DDE6FF', tracking: 0.04 }) + text(val, x, y + 78, { font: F.popBold, size: 44, anchor: 'middle', fill: '#FFFFFF' });
  b += cell(nX + 75, by + 44, 'GOLS', String(gols), ballIcon(nX + 75, by + 40, 11, '#FFFFFF')) + cell(nX + 225, by + 44, 'ASSIST.', String(ast), trAssistIcon(nX + 225, by + 40, 11, '#FFFFFF'));
  b += `<rect x="${nX + 150}" y="${by + 34}" width="1.5" height="104" fill="#FFFFFF" opacity="0.2"/><rect x="${nX + 24}" y="${by + 162}" width="${nW - 48}" height="1.5" fill="#FFFFFF" opacity="0.2"/>`;
  b += cell(nX + 75, by + 178, 'SOMA', trDec(soma), '') + cell(nX + 225, by + 178, 'MÉDIA', trDec(media), '');
  b += `<rect x="${nX + 150}" y="${by + 176}" width="1.5" height="100" fill="#FFFFFF" opacity="0.2"/>`;
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), cx, HH - 8, { font: F.popMed, size: 14, anchor: 'middle', fill: '#FFFFFF', tracking: 0.2, opacity: 0.6 });
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WW}" height="${HH}" viewBox="0 0 ${WW} ${HH}">${b}</svg>`;
}

/* ---------- Seleção da Rodada v3: fiel às referências, com o escudo do clube no lugar do rosto ---------- */
function trBoot(x: number, y: number, s: number, c: string): string {
  // chuteira estilizada (ícone de assistência da Europa League)
  return `<path d="M${x - s} ${y - s * 0.2} L${x - s * 0.2} ${y - s * 0.6} L${x + s * 0.2} ${y - s * 0.1} L${x + s} ${y + s * 0.1} Q${x + s * 1.1} ${y + s * 0.5} ${x + s * 0.7} ${y + s * 0.5} L${x - s} ${y + s * 0.5} Z" fill="${c}"/>`;
}
function trCardUcl(p: TrPlayer, x: number, y: number, w: number, id: string): string {
  const h = 166, tabDrop = 44, tx = x + w * 0.34, r = 16, gold = p.craque;
  const edge = gold ? TR_GOLD : '#6FA8FF';
  const [c1] = p.colors ?? ['#1F3A8A', '#FFFFFF'];
  const path = `M${x} ${y + tabDrop + r} Q${x} ${y + tabDrop} ${x + r} ${y + tabDrop} L${tx - 14} ${y + tabDrop} Q${tx} ${y + tabDrop} ${tx} ${y + tabDrop - 14} L${tx} ${y + r} Q${tx} ${y} ${tx + r} ${y} L${x + w - r} ${y} Q${x + w} ${y} ${x + w} ${y + r} L${x + w} ${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} L${x + r} ${y + h} Q${x} ${y + h} ${x} ${y + h - r} Z`;
  const pcx = (tx + x + w) / 2;
  let b = `<defs><linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#15308F"/><stop offset="1" stop-color="#0A1A5E"/></linearGradient>
    <radialGradient id="${id}g" cx="${pcx}" cy="${y + 30}" r="${w * 0.55}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c1}" stop-opacity="0.95"/><stop offset="1" stop-color="${c1}" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${gold ? '#FFE27A' : '#8CF0FF'}"/><stop offset="1" stop-color="${gold ? '#F2A900' : '#27BCEB'}"/></linearGradient>
    <clipPath id="${id}c"><path d="${path}"/></clipPath></defs>`;
  b += `<path d="${path}" fill="#000000" opacity="0.45" transform="translate(0 7)"/>`;
  if (gold) b += `<path d="${path}" fill="none" stroke="${TR_GOLD}" stroke-width="10" opacity="0.3"/>`;
  b += `<g clip-path="url(#${id}c)"><path d="${path}" fill="url(#${id}f)"/><rect x="${tx}" y="${y}" width="${x + w - tx}" height="${h * 0.62}" fill="url(#${id}g)"/></g>`;
  b += `<path d="${path}" fill="none" stroke="${edge}" stroke-width="${gold ? 3.5 : 2}"/>`;
  // escudo no lugar do rosto, "saltando" da aba
  b += `<circle cx="${pcx}" cy="${y + 34}" r="40" fill="#FFFFFF" opacity="0.12"/>` + crest(p.crest, p.club, pcx, y + 30, 78);
  // nome + nota
  const ry = y + 104, nw = 66;
  b += text(p.name.toLocaleUpperCase('pt-BR'), x + 14, ry + 8, { font: F.popBold, size: 21, fill: '#FFFFFF', maxWidth: w - nw - 30 });
  b += `<rect x="${x + w - nw - 10}" y="${ry - 17}" width="${nw}" height="34" rx="17" fill="url(#${id}n)"/>` + text(trDec(p.rating), x + w - nw / 2 - 10, ry + 8, { font: F.popBold, size: 22, anchor: 'middle', fill: gold ? '#3A2600' : '#04183F' });
  // scouts
  const sy = y + h - 26;
  b += `<rect x="${x + 10}" y="${sy - 15}" width="${w - 20}" height="30" rx="10" fill="#061248" opacity="0.8"/>`;
  b += ballIcon(x + w * 0.22, sy + 1, 9, '#FFFFFF') + text(`${p.goals}G`, x + w * 0.22 + 16, sy + 8, { font: F.popBold, size: 17, fill: '#FFFFFF', tracking: 0.06 });
  b += trAssistIcon(x + w * 0.62, sy + 1, 9, '#FFFFFF') + text(`${p.assists}A`, x + w * 0.62 + 16, sy + 8, { font: F.popBold, size: 17, fill: '#FFFFFF', tracking: 0.06 });
  if (gold) b += trCrown(x + w * 0.26, y + tabDrop - 44, 36);
  return b;
}
function trCardUel(p: TrPlayer, x: number, y: number, w: number, id: string): string {
  const gold = p.craque, edge = gold ? TR_GOLD : '#FF8A2B';
  const [c1] = p.colors ?? ['#1F3A8A', '#FFFFFF'];
  const pw = w - 24, px = x + 12, ph = 54;
  let b = `<defs><linearGradient id="${id}p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}" stop-opacity="0.85"/><stop offset="0.55" stop-color="#2A1408"/><stop offset="1" stop-color="#FF6A13"/></linearGradient>
    <linearGradient id="${id}n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${gold ? '#FFE27A' : '#FFA63D'}"/><stop offset="1" stop-color="${gold ? '#F2A900' : '#FF6A13'}"/></linearGradient></defs>`;
  b += `<rect x="${px}" y="${y + 6}" width="${pw}" height="${ph + 44}" rx="14" fill="#000000" opacity="0.45"/>`;
  // painel do escudo (no lugar da foto)
  b += `<path d="M${px} ${y + ph} V${y + 14} Q${px} ${y} ${px + 14} ${y} H${px + pw - 14} Q${px + pw} ${y} ${px + pw} ${y + 14} V${y + ph} Z" fill="url(#${id}p)" stroke="${edge}" stroke-width="2"/>`;
  b += crest(p.crest, p.club, x + w / 2, y + 20, 68);
  // placa do nome (trapézio)
  const ny = y + ph, nh = 36;
  b += `<path d="M${x} ${ny} H${x + w} L${x + w - 14} ${ny + nh} H${x + 14} Z" fill="#141110" stroke="${edge}" stroke-width="${gold ? 3 : 2}"/>`;
  b += text(p.name.toLocaleUpperCase('pt-BR'), x + w / 2, ny + 25, { font: F.popBold, size: 20, anchor: 'middle', fill: '#FFFFFF', maxWidth: w - 40 });
  // nota sobre a borda
  const nw = 86;
  b += `<rect x="${x + w / 2 - nw / 2}" y="${ny + nh - 8}" width="${nw}" height="30" rx="15" fill="url(#${id}n)"/>` + text(trDec(p.rating), x + w / 2, ny + nh + 15, { font: F.popBold, size: 24, anchor: 'middle', fill: gold ? '#3A2600' : '#1A0B00' });
  // scouts
  const sy = ny + nh + 28, sw = w * 0.86, sx = x + (w - sw) / 2;
  b += `<rect x="${sx}" y="${sy}" width="${sw}" height="28" rx="9" fill="#0C0A09" stroke="#4A3A2E" stroke-width="1.5"/><rect x="${x + w / 2 - 0.75}" y="${sy + 6}" width="1.5" height="16" fill="#6A5A4E"/>`;
  b += ballIcon(sx + sw * 0.18, sy + 14, 9, '#FFFFFF') + text(`${p.goals}G`, sx + sw * 0.18 + 15, sy + 21, { font: F.popBold, size: 17, fill: '#FFFFFF' });
  b += trBoot(sx + sw * 0.66, sy + 13, 10, '#FFFFFF') + text(`${p.assists}A`, sx + sw * 0.66 + 16, sy + 21, { font: F.popBold, size: 17, fill: '#FFFFFF' });
  if (gold) b += `<circle cx="${px + 16}" cy="${y + 4}" r="17" fill="${TR_GOLD}" stroke="#7A5A00" stroke-width="1.5"/>` + smallStar(px + 16, y + 4, 11, '#3A2600');
  return b;
}
function timeRodadaV3Art(s: Extract<ArtSpec, { kind: 'timeRodada' }>, uel: boolean, comp: string): string {
  const up = (x: string) => x.toLocaleUpperCase('pt-BR');
  const WW = 1080, HH = 1350, cx = WW / 2;
  const acc = uel ? '#FF7A1A' : '#38D6FF';
  let b = `<defs><radialGradient id="v3bg" cx="${cx}" cy="600" r="900" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${uel ? '#22140C' : '#102C92'}"/><stop offset="0.6" stop-color="${uel ? '#0E0A07' : '#071A63'}"/><stop offset="1" stop-color="${uel ? '#050404' : '#030A30'}"/></radialGradient>
    <radialGradient id="v3sp" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FFFFFF"/><stop offset="0.3" stop-color="${uel ? '#FFD2A0' : '#BFE4FF'}" stop-opacity="0.55"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>
    <linearGradient id="v3ttl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8CF0FF"/><stop offset="1" stop-color="#2BC4F0"/></linearGradient>
    <linearGradient id="v3fld" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#15100C' : '#0B2270'}" stop-opacity="0.9"/><stop offset="1" stop-color="${uel ? '#0A0807' : '#061450'}" stop-opacity="0.95"/></linearGradient>
    <filter id="v3gl" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="5"/></filter></defs>
    <rect width="${WW}" height="${HH}" fill="url(#v3bg)"/>`;
  // estádio: arquibancadas e refletores nas laterais
  for (const sd of [-1, 1]) {
    const x0 = sd < 0 ? 0 : WW;
    b += `<path d="M${x0} 240 L${x0 + sd * 170} 300 L${x0 + sd * 170} 700 L${x0} 760 Z" fill="${uel ? '#3A220F' : '#13307F'}" opacity="0.5"/>`;
    for (let i = 0; i < 6; i++) b += `<circle cx="${x0 + sd * (30 + (i % 3) * 40)}" cy="${200 + Math.floor(i / 3) * 30 + (i % 3) * 8}" r="${12 - (i % 3) * 2}" fill="url(#v3sp)"/>`;
  }
  if (!uel) {
    const st = (x: number, y2: number, r: number, rot: number, op: number) => { let d = ''; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + rot + (k * Math.PI) / 5, rr = k % 2 ? r * 0.4 : r; d += `${k ? 'L' : 'M'}${(x + rr * Math.cos(a)).toFixed(1)} ${(y2 + rr * Math.sin(a)).toFixed(1)}`; } return `<path d="${d}Z" fill="#4F8BFF" fill-opacity="${op * 0.3}" stroke="#8FC8FF" stroke-opacity="${op}" stroke-width="3"/>`; };
    b += st(-10, 20, 200, 0.3, 0.55) + st(WW + 20, 30, 230, -0.2, 0.55);
  } else {
    for (let i = 0; i < 5; i++) b += `<path d="M${-60 + i * 24} -20 L${230 + i * 24} -20 L${-60 + i * 24} ${260 - i * 10} Z" fill="#FF6A13" opacity="${0.2 - i * 0.03}"/><path d="M${WW + 60 - i * 24} ${HH + 20} L${WW - 280 - i * 24} ${HH + 20} L${WW + 60 - i * 24} ${HH - 320 + i * 10} Z" fill="#FF6A13" opacity="${0.18 - i * 0.03}"/>`;
  }
  // ---- cabeçalho ----
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (!uel) {
    if (logo) b += `<image href="${logo}" x="70" y="34" width="190" height="178" preserveAspectRatio="xMidYMid meet"/>`;
    b += text(up(comp), cx, 40, { font: F.popMed, size: 18, anchor: 'middle', fill: '#FFFFFF', tracking: 0.45 });
    b += text('SELEÇÃO DA', cx, 108, { font: F.popBold, size: 62, anchor: 'middle', fill: '#FFFFFF' });
    b += `<g transform="translate(${cx} 186) skewX(-8)">${text('RODADA', 0, 0, { font: F.popBold, size: 92, anchor: 'middle', fill: 'url(#v3ttl)' })}</g>`;
    b += `<rect x="${cx - 120}" y="200" width="240" height="40" rx="20" fill="#0A1D66" stroke="#5FA8FF" stroke-width="2"/>` + text(`RODADA ${s.round}`, cx, 228, { font: F.popBold, size: 22, anchor: 'middle', fill: '#9FE9FF', tracking: 0.3 });
    const fx = WW - 270;
    b += `<rect x="${fx}" y="112" width="210" height="80" rx="14" fill="#07185A" opacity="0.9" stroke="#5FA8FF" stroke-width="2"/>`;
    b += `<path d="M${fx + 18} ${fy(174)} L${fx + 28} ${fy(132)} L${fx + 76} ${fy(132)} L${fx + 86} ${fy(174)} Z M${fx + 52} ${fy(132)} V${fy(174)} M${fx + 42} ${fy(132)} V${fy(140)} H${fx + 62} V${fy(132)}" fill="none" stroke="#DDEBFF" stroke-width="2"/>`;
    b += text('ESQUEMA', fx + 150, 144, { font: F.popBold, size: 15, anchor: 'middle', fill: '#DDEBFF', tracking: 0.06 }) + text(s.formation, fx + 150, 180, { font: F.popBold, size: 32, anchor: 'middle', fill: '#FFFFFF' });
  } else {
    if (icon) b += `<image href="${icon}" x="70" y="26" width="120" height="120" preserveAspectRatio="xMidYMid meet"/>`;
    b += text('EUROPA', 130, 172, { font: F.popBold, size: 26, anchor: 'middle', fill: '#FFFFFF' }) + text('LEAGUE', 130, 198, { font: F.popBold, size: 26, anchor: 'middle', fill: '#FFFFFF' });
    const px = cx - 270, pw = 540;
    b += `<rect x="${px}" y="26" width="${pw}" height="54" rx="27" fill="#000000" opacity="0.6" stroke="#4A3A2E" stroke-width="1.5"/><rect x="${cx + 2}" y="29" width="${pw / 2 - 5}" height="48" rx="24" fill="#FF6A13" opacity="0.92" stroke="#FFB15A" stroke-width="1.5"/>`;
    b += text('CHAMPIONS LEAGUE', px + pw / 4, 60, { font: F.popBold, size: 17, anchor: 'middle', fill: '#CFC6BD' }) + text('EUROPA LEAGUE', cx + pw / 4, 60, { font: F.popBold, size: 17, anchor: 'middle', fill: '#FFFFFF' });
    b += `<g transform="translate(${cx + 40} 150) skewX(-8)">${text('SELEÇÃO DA', -14, 0, { font: F.popBold, size: 60, anchor: 'end', fill: '#FFFFFF' })}${text('RODADA', 0, 0, { font: F.popBold, size: 60, fill: acc })}</g>`;
    b += `<rect x="${cx - 260}" y="194" width="140" height="2" fill="${acc}"/><rect x="${cx + 120}" y="194" width="140" height="2" fill="${acc}"/>` + text(`RODADA ${s.round}`, cx, 204, { font: F.popBold, size: 26, anchor: 'middle', fill: '#FFFFFF', tracking: 0.3 });
    b += `<rect x="${WW - 250}" y="186" width="140" height="48" rx="14" fill="#000000" opacity="0.5" stroke="${acc}" stroke-width="2"/>` + text(s.formation, WW - 180, 220, { font: F.popBold, size: 26, anchor: 'middle', fill: '#FFFFFF' });
    // taça estilizada (genérica) no canto
    b += `<path d="M${WW - 110} 30 H${WW - 30} Q${WW - 34} 110 ${WW - 62} 138 L${WW - 58} 190 H${WW - 82} L${WW - 78} 138 Q${WW - 106} 110 ${WW - 110} 30 Z" fill="#6A5A4E" stroke="#C9B8A6" stroke-width="2" opacity="0.85"/><rect x="${WW - 96}" y="190" width="52" height="14" rx="3" fill="#3A2F27" stroke="#C9B8A6" stroke-width="1.5"/>`;
  }
  function fy(v: number) { return v; }
  // ---- campo tático ----
  const fT = 262, fB = 1004, wT = 800, wB = 1040;
  const xl = (y: number) => cx - (wT + ((wB - wT) * (y - fT)) / (fB - fT)) / 2, xr = (y: number) => WW - xl(y);
  const L = (d: string) => `<path d="${d}" fill="none" stroke="${uel ? '#FF8A2B' : '#4F8BFF'}" stroke-width="8" opacity="0.35" filter="url(#v3gl)"/><path d="${d}" fill="none" stroke="${uel ? '#FFC38A' : '#9CC8FF'}" stroke-width="2.5" opacity="0.85"/>`;
  b += `<path d="M${xl(fT)} ${fT} L${xr(fT)} ${fT} L${xr(fB)} ${fB} L${xl(fB)} ${fB} Z" fill="url(#v3fld)"/>`;
  const mY = fT + (fB - fT) * 0.36, pbY = fB - 150, gaY = fB - 66;
  b += L(`M${xl(fT)} ${fT} L${xr(fT)} ${fT} L${xr(fB)} ${fB} L${xl(fB)} ${fB} Z M${xl(mY)} ${mY} L${xr(mY)} ${mY} M${cx - 120} ${mY} A120 56 0 1 0 ${cx + 120} ${mY} A120 56 0 1 0 ${cx - 120} ${mY} M${cx - 300} ${fB} L${cx - 282} ${pbY} L${cx + 282} ${pbY} L${cx + 300} ${fB} M${cx - 140} ${fB} L${cx - 132} ${gaY} L${cx + 132} ${gaY} L${cx + 140} ${fB} M${xl(fT) + 28} ${fT} A28 28 0 0 1 ${xl(fT)} ${fT + 26} M${xr(fT) - 28} ${fT} A28 28 0 0 0 ${xr(fT)} ${fT + 26}`);
  // ---- jogadores (linhas conforme a formação) ----
  const rows = trRows(s.players), n = rows.length;
  const firstY = fT + (uel ? 22 : 26), lastY = fB - (uel ? 186 : 178);
  let k = 0;
  rows.forEach((row, ri) => {
    const y = n === 1 ? firstY : firstY + ((lastY - firstY) * ri) / (n - 1);
    const l = xl(y) + 12, r = xr(y) - 12, cnt = row.length, gap = 16;
    const w = Math.min(uel ? 236 : 220, (r - l - (cnt - 1) * gap) / cnt);
    const x0 = cx - (cnt * w + (cnt - 1) * gap) / 2;
    row.forEach((p, i) => { b += uel ? trCardUel(p, x0 + i * (w + gap), y, w, `c3${k++}`) : trCardUcl(p, x0 + i * (w + gap), y, w, `c3${k++}`); });
  });
  // técnico da rodada (faixa entre o campo e os cards)
  const cm = s.coachLine?.match(/@([^(]+?)\s*\((\d+)/);
  if (cm) {
    const tline = `TÉCNICO DA RODADA: @${cm[1]!.trim()} · ${cm[2]} NA SELEÇÃO`;
    const tw = width(tline, F.popBold, 18, 0.04) + 40;
    b += `<rect x="${cx - tw / 2}" y="${fB + 8}" width="${tw}" height="32" rx="16" fill="#000000" opacity="0.55" stroke="${acc}" stroke-width="1.5"/>` + text(tline, cx, fB + 30, { font: F.popBold, size: 18, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
  }
  // ---- cards de resumo ----
  const by = 1086, bh = 248;
  const cr = s.players.find((p) => p.craque) ?? s.players.slice().sort((a, c) => c.rating - a.rating)[0];
  const notas = s.players.map((p) => p.rating).filter((x) => x > 0);
  const soma = notas.reduce((a, c) => a + c, 0), media = notas.length ? soma / notas.length : 0;
  const gols = s.players.reduce((a, p) => a + p.goals, 0), ast = s.players.reduce((a, p) => a + p.assists, 0);
  const cX = 16, cW = uel ? 630 : 690, nX = cX + cW + 16, nW = WW - nX - 16;
  const panelFill = uel ? '#120D0A' : '#07185A', panelEdge = uel ? '#FF8A2B' : '#4F8BFF';
  b += `<rect x="${cX}" y="${by}" width="${cW}" height="${bh}" rx="20" fill="${panelFill}" opacity="0.95" stroke="${panelEdge}" stroke-width="2.5"/>`;
  b += `<rect x="${nX}" y="${by}" width="${nW}" height="${bh}" rx="20" fill="${panelFill}" opacity="0.95" stroke="${panelEdge}" stroke-width="2.5"/>`;
  if (cr) {
    const [k1] = cr.colors ?? ['#1F3A8A', '#FFFFFF'];
    // "foto" do craque: escudo grande com brilho da cor do clube
    b += `<defs><radialGradient id="v3cr" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${k1}" stop-opacity="0.9"/><stop offset="1" stop-color="${k1}" stop-opacity="0"/></radialGradient></defs><circle cx="${cX + 140}" cy="${by + 140}" r="130" fill="url(#v3cr)"/>`;
    b += crest(cr.crest, cr.club, cX + 140, by + 140, 190);
    const tx = uel ? cX + 360 : cX + 400;
    if (uel) {
      b += `<path d="M${cX} ${by + 20} Q${cX} ${by} ${cX + 20} ${by} H${cX + 430} L${cX + 400} ${by + 52} H${cX} Z" fill="#FF6A13" opacity="0.9"/>` + trCrown(cX + 40, by + 14, 30) + `<g transform="translate(${cX + 70} ${by + 38}) skewX(-8)">${text('CRAQUE DA RODADA', 0, 0, { font: F.popBold, size: 26, fill: '#FFFFFF' })}</g>`;
    } else {
      b += `<rect x="${cX + 240}" y="${by - 18}" width="330" height="40" rx="20" fill="#0C2480" stroke="#5FA8FF" stroke-width="2"/>` + trCrown(cX + 270, by - 9, 26) + text('CRAQUE DA RODADA', cX + 420, by + 9, { font: F.popBold, size: 21, anchor: 'middle', fill: '#FFFFFF', tracking: 0.03 });
    }
    b += text(up(cr.name), tx, by + (uel ? 118 : 96), { font: F.popBold, size: 40, anchor: 'middle', fill: '#FFFFFF', maxWidth: 240 });
    b += text(up(cr.club), tx, by + (uel ? 148 : 126), { font: F.popMed, size: 19, anchor: 'middle', fill: '#DDE6FF', maxWidth: 240 });
    const gw = 150;
    b += `<rect x="${tx - gw / 2}" y="${by + (uel ? 168 : 150)}" width="${gw}" height="62" rx="31" fill="${uel ? '#FF8A2B' : TR_GOLD}"/>` + text(trDec(cr.rating), tx, by + (uel ? 212 : 194), { font: F.popBold, size: 40, anchor: 'middle', fill: uel ? '#1A0B00' : '#3A2600' });
    // mini estatísticas do craque
    const mx = cX + cW - 150, mw = 130;
    b += `<rect x="${mx}" y="${by + (uel ? 70 : 40)}" width="${mw}" height="${uel ? 160 : 180}" rx="14" fill="#000000" opacity="0.3" stroke="${panelEdge}" stroke-opacity="0.5" stroke-width="1.5"/>`;
    if (uel) {
      b += ballIcon(mx + 30, by + 112, 13, '#FFFFFF') + text(`${cr.goals} Gols`, mx + 52, by + 120, { font: F.popBold, size: 22, fill: '#FFFFFF' });
      b += `<rect x="${mx + 14}" y="${by + 148}" width="${mw - 28}" height="1.5" fill="#FFFFFF" opacity="0.2"/>`;
      b += trBoot(mx + 30, by + 188, 13, '#FFFFFF') + text(`${cr.assists} Assist.`, mx + 52, by + 196, { font: F.popBold, size: 20, fill: '#FFFFFF' });
    } else {
      b += ballIcon(mx + 28, by + 78, 13, '#FFFFFF') + text('GOLS', mx + 80, by + 72, { font: F.popBold, size: 14, anchor: 'middle', fill: '#DDE6FF' }) + text(String(cr.goals), mx + 80, by + 106, { font: F.popBold, size: 32, anchor: 'middle', fill: '#FFFFFF' });
      b += `<rect x="${mx + 14}" y="${by + 128}" width="${mw - 28}" height="1.5" fill="#FFFFFF" opacity="0.2"/>`;
      b += trAssistIcon(mx + 28, by + 166, 13, '#FFFFFF') + text('ASSIST.', mx + 80, by + 160, { font: F.popBold, size: 14, anchor: 'middle', fill: '#DDE6FF' }) + text(String(cr.assists), mx + 80, by + 196, { font: F.popBold, size: 32, anchor: 'middle', fill: '#FFFFFF' });
    }
  }
  // números
  if (uel) {
    b += `<rect x="${nX + 24}" y="${by + 50}" width="${nW - 48}" height="1.5" fill="#FF8A2B" opacity="0.5"/>` + text('NÚMEROS DA RODADA', nX + nW / 2 + 16, by + 36, { font: F.popBold, size: 22, anchor: 'middle', fill: '#FFFFFF' });
    b += `<rect x="${nX + 30}" y="${by + 14}" width="26" height="26" rx="4" fill="none" stroke="#FF8A2B" stroke-width="2.5"/>`;
    const c1x = nX + nW * 0.27, c2x = nX + nW * 0.73;
    b += text('SOMA DAS NOTAS', c1x, by + 100, { font: F.popBold, size: 17, anchor: 'middle', fill: '#E8DED4' }) + text(trDec(soma), c1x, by + 184, { font: F.popBold, size: 64, anchor: 'middle', fill: '#FFFFFF' });
    b += text('MÉDIA DA RODADA', c2x, by + 100, { font: F.popBold, size: 17, anchor: 'middle', fill: '#E8DED4' }) + text(trDec(media), c2x, by + 184, { font: F.popBold, size: 64, anchor: 'middle', fill: '#FFFFFF' });
    b += `<rect x="${nX + nW / 2 - 0.75}" y="${by + 80}" width="1.5" height="130" fill="#FFFFFF" opacity="0.2"/>`;
  } else {
    b += `<rect x="${nX + 36}" y="${by - 18}" width="${nW - 72}" height="40" rx="20" fill="#0C2480" stroke="#5FA8FF" stroke-width="2"/>` + text('NÚMEROS DA SELEÇÃO', nX + nW / 2, by + 9, { font: F.popBold, size: 19, anchor: 'middle', fill: '#FFFFFF', tracking: 0.03 });
    b += `<rect x="${nX + 16}" y="${by + 40}" width="${nW - 32}" height="${bh - 60}" rx="14" fill="#000000" opacity="0.25" stroke="#4F8BFF" stroke-opacity="0.5" stroke-width="1.5"/>`;
    const cw = (nW - 32) / 3;
    const cells: Array<[string, string, string]> = [['GOLS', String(gols), ballIcon(0, 0, 14, '#FFFFFF')], ['ASSIST.', String(ast), trAssistIcon(0, 0, 14, '#FFFFFF')], ['MÉDIA', trDec(media), `<path d="M-12 10 V2 M-4 10 V-6 M4 10 V-2 M12 10 V-12" stroke="#FFFFFF" stroke-width="4"/>`]];
    cells.forEach(([lb, v, ic], i) => {
      const ccx = nX + 16 + cw * (i + 0.5);
      b += `<g transform="translate(${ccx} ${by + 82})">${ic}</g>` + text(lb, ccx, by + 126, { font: F.popBold, size: 15, anchor: 'middle', fill: '#DDE6FF' }) + text(v, ccx, by + 196, { font: F.popBold, size: 50, anchor: 'middle', fill: '#FFFFFF' });
      if (i) b += `<rect x="${nX + 16 + cw * i}" y="${by + 60}" width="1.5" height="160" fill="#FFFFFF" opacity="0.2"/>`;
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WW}" height="${HH}" viewBox="0 0 ${WW} ${HH}">${b}</svg>`;
}

/* ---------- Time da Rodada v4: layout único para Champions (azul/ciano) e Europa League (preto/laranja),
 * cards em formato de escudo com o escudo do clube no lugar do rosto ---------- */
function trCardV4(p: TrPlayer, x: number, y: number, w: number, h: number, uel: boolean, id: string): string {
  const gold = p.craque, edge = gold ? TR_GOLD : uel ? '#FF8A2B' : '#6FA8FF';
  const [c1] = p.colors ?? ['#1F3A8A', '#FFFFFF'];
  const sh = h * 0.36, r = 14; // altura do "telhado"
  const path = `M${x} ${y + h - r} V${y + sh + 6} Q${x} ${y + sh - 4} ${x + 8} ${y + sh - 12} L${x + w * 0.2} ${y + 10} Q${x + w * 0.24} ${y} ${x + w * 0.3} ${y} H${x + w * 0.7} Q${x + w * 0.76} ${y} ${x + w * 0.8} ${y + 10} L${x + w - 8} ${y + sh - 12} Q${x + w} ${y + sh - 4} ${x + w} ${y + sh + 6} V${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} H${x + r} Q${x} ${y + h} ${x} ${y + h - r} Z`;
  let b = `<defs><linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#231A14' : '#14308F'}"/><stop offset="1" stop-color="${uel ? '#0E0A08' : '#081656'}"/></linearGradient>
    <radialGradient id="${id}g" cx="${x + w / 2}" cy="${y + h * 0.3}" r="${w * 0.5}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c1}" stop-opacity="0.7"/><stop offset="1" stop-color="${c1}" stop-opacity="0"/></radialGradient>
    <linearGradient id="${id}n" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${gold ? '#FFE27A' : uel ? '#FFB04A' : '#8CF0FF'}"/><stop offset="1" stop-color="${gold ? '#F2A900' : uel ? '#FF7A1A' : '#27BCEB'}"/></linearGradient>
    <filter id="${id}gl" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter></defs>`;
  b += `<path d="${path}" fill="#000000" opacity="0.5" transform="translate(0 6)"/>`;
  b += `<path d="${path}" fill="none" stroke="${edge}" stroke-width="${gold ? 10 : 7}" opacity="${gold ? 0.55 : 0.4}" filter="url(#${id}gl)"/>`;
  b += `<path d="${path}" fill="url(#${id}f)"/><path d="${path}" fill="url(#${id}g)"/>`;
  b += `<path d="${path}" fill="none" stroke="${edge}" stroke-width="${gold ? 3 : 2}"/>`;
  // escudo no lugar do rosto
  b += crest(p.crest, p.club, x + w / 2, y + h * 0.29, h * 0.5);
  // nome + nota (grupo centralizado) entre filetes
  const ry = y + h * 0.665, l1 = y + h * 0.565, l2 = y + h * 0.77;
  b += `<rect x="${x + 6}" y="${l1}" width="${w - 12}" height="${y + h - 6 - l1}" rx="10" fill="#000000" opacity="0.38"/>`;
  b += `<rect x="${x + 12}" y="${l1}" width="${w - 24}" height="1.5" fill="${edge}" opacity="0.6"/><rect x="${x + 12}" y="${l2}" width="${w - 24}" height="1.5" fill="${edge}" opacity="0.6"/>`;
  const name = p.name.toLocaleUpperCase('pt-BR'), fs = Math.min(29, w * 0.14);
  const nw = Math.min(width(name, F.black, fs), w - 92), pw = 66, gw = nw + 8 + pw, gx = x + (w - gw) / 2;
  b += text(name, gx, ry + fs * 0.36, { font: F.black, size: fs, fill: '#FFFFFF', maxWidth: w - 90 });
  b += `<rect x="${gx + nw + 8}" y="${ry - 17}" width="${pw}" height="34" rx="17" fill="url(#${id}n)"/>` + text(trDec(p.rating), gx + nw + 8 + pw / 2, ry + 10, { font: F.black, size: 29, anchor: 'middle', fill: gold ? '#3A2600' : uel ? '#1A0B00' : '#04183F' });
  // scouts
  const sy = y + h * 0.88;
  b += trSoccerBall(x + w * 0.25, sy, 12) + text(`${p.goals} G`, x + w * 0.25 + 18, sy + 8, { font: F.black, size: 24, fill: '#FFFFFF', tracking: 0.06 });
  b += trAssistIcon(x + w * 0.6, sy, 12, '#FFFFFF') + text(`${p.assists} A`, x + w * 0.6 + 18, sy + 8, { font: F.black, size: 24, fill: '#FFFFFF', tracking: 0.06 });
  if (gold) b += trCrown(x + w / 2, y - 22, 30);
  return b;
}
function timeRodadaV4Art(s: Extract<ArtSpec, { kind: 'timeRodada' }>, uel: boolean, comp: string): string {
  const up = (x: string) => x.toLocaleUpperCase('pt-BR');
  const tm = s.coachLine?.match(/@([^(]+?)\s*\((\d+)/);
  const WW = 1080, HH = tm ? 1358 : 1182, cx = WW / 2;
  const acc = uel ? '#FF7A1A' : '#38D6FF', edge = uel ? '#FF8A2B' : '#5FA8FF', panel = uel ? '#120D0A' : '#07185A', pill = uel ? '#1E140E' : '#0C2480';
  let b = `<defs><radialGradient id="v4bg" cx="${cx}" cy="560" r="820" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${uel ? '#1E140E' : '#102C92'}"/><stop offset="0.6" stop-color="${uel ? '#0C0907' : '#071A63'}"/><stop offset="1" stop-color="${uel ? '#040303' : '#030A30'}"/></radialGradient>
    <radialGradient id="v4sp" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FFFFFF"/><stop offset="0.3" stop-color="${uel ? '#FFC58A' : '#BFE4FF'}" stop-opacity="0.6"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>
    <linearGradient id="v4ttl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#FFB04A' : '#9CF3FF'}"/><stop offset="1" stop-color="${uel ? '#FF6A13' : '#22BDEB'}"/></linearGradient>
    <linearGradient id="v4fld" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#15110E' : '#0B2270'}" stop-opacity="0.92"/><stop offset="1" stop-color="${uel ? '#0A0807' : '#061450'}" stop-opacity="0.95"/></linearGradient>
    <filter id="v4gl" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="5"/></filter></defs>
    <rect width="${WW}" height="${HH}" fill="url(#v4bg)"/>`;
  // estádio: arquibancada e refletores nas laterais
  for (const sd of [-1, 1]) {
    const x0 = sd < 0 ? 0 : WW;
    b += `<path d="M${x0} 230 L${x0 + sd * 160} 290 L${x0 + sd * 160} 660 L${x0} 720 Z" fill="${uel ? '#3A220F' : '#13307F'}" opacity="0.5"/>`;
    for (let i = 0; i < 8; i++) b += `<circle cx="${x0 + sd * (26 + (i % 4) * 34)}" cy="${212 + Math.floor(i / 4) * 26 + (i % 4) * 7}" r="${11 - (i % 4) * 2}" fill="url(#v4sp)"/>`;
  }
  if (!uel) {
    const st = (x: number, y2: number, r: number, rot: number, op: number) => { let d = ''; for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + rot + (k * Math.PI) / 5, rr = k % 2 ? r * 0.4 : r; d += `${k ? 'L' : 'M'}${(x + rr * Math.cos(a)).toFixed(1)} ${(y2 + rr * Math.sin(a)).toFixed(1)}`; } return `<path d="${d}Z" fill="#4F8BFF" fill-opacity="${op * 0.3}" stroke="#8FC8FF" stroke-opacity="${op}" stroke-width="3"/>`; };
    b += st(-10, 10, 190, 0.3, 0.5) + st(WW + 20, 20, 210, -0.2, 0.5);
  } else {
    for (let i = 0; i < 5; i++) b += `<path d="M${-60 + i * 24} -20 L${220 + i * 24} -20 L${-60 + i * 24} ${240 - i * 10} Z" fill="#FF6A13" opacity="${0.22 - i * 0.035}"/><path d="M${WW + 60 - i * 24} -20 L${WW - 220 - i * 24} -20 L${WW + 60 - i * 24} ${240 - i * 10} Z" fill="#FF6A13" opacity="${0.22 - i * 0.035}"/>`;
  }
  // cabeçalho
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (logo) b += `<image href="${logo}" x="66" y="30" width="170" height="160" preserveAspectRatio="xMidYMid meet"/>`;
  else {
    if (icon) b += `<image href="${icon}" x="96" y="26" width="110" height="110" preserveAspectRatio="xMidYMid meet"/>`;
    b += text(up(uel ? 'Europa' : 'Champions'), 151, 164, { font: F.popBold, size: 28, anchor: 'middle', fill: '#FFFFFF' }) + text('LEAGUE', 151, 192, { font: F.popBold, size: 28, anchor: 'middle', fill: '#FFFFFF' });
  }
  b += text(up(comp), cx, 38, { font: F.popMed, size: 17, anchor: 'middle', fill: '#FFFFFF', tracking: 0.45 });
  b += `<g transform="translate(${cx} 100) skewX(-6)">${text('SELEÇÃO DA', 0, 0, { font: F.popBold, size: 60, anchor: 'middle', fill: '#FFFFFF' })}</g>`;
  b += `<g transform="translate(${cx} 178) skewX(-6)">${text('RODADA', 0, 0, { font: F.popBold, size: 90, anchor: 'middle', fill: 'url(#v4ttl)' })}</g>`;
  b += `<rect x="${cx - 136}" y="188" width="272" height="38" rx="19" fill="${pill}" stroke="${edge}" stroke-width="2"/>` + text(`RODADA ${s.round}`, cx, 215, { font: F.popBold, size: 22, anchor: 'middle', fill: uel ? '#FFE2C4' : '#BFF3FF', tracking: 0.3 });
  const fx = WW - 262;
  b += `<rect x="${fx}" y="112" width="206" height="76" rx="14" fill="${panel}" opacity="0.9" stroke="${edge}" stroke-width="2"/>`;
  b += `<path d="M${fx + 18} 172 L${fx + 28} 130 L${fx + 76} 130 L${fx + 86} 172 Z M${fx + 52} 130 V172 M${fx + 42} 130 V138 H${fx + 62} V130 M${fx + 42} 172 V164 H${fx + 62} V172" fill="none" stroke="${uel ? '#FFC38A' : '#DDEBFF'}" stroke-width="2"/>`;
  b += text('ESQUEMA', fx + 148, 142, { font: F.popBold, size: 18, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 }) + text(s.formation, fx + 148, 178, { font: F.popBold, size: 32, anchor: 'middle', fill: '#FFFFFF' });
  // campo tático
  const fT = 244, fB = 904, wT = 800, wB = 1000;
  const xl = (y: number) => cx - (wT + ((wB - wT) * (y - fT)) / (fB - fT)) / 2, xr = (y: number) => WW - xl(y);
  const L = (d: string) => `<path d="${d}" fill="none" stroke="${uel ? '#FF8A2B' : '#4F8BFF'}" stroke-width="8" opacity="0.35" filter="url(#v4gl)"/><path d="${d}" fill="none" stroke="${uel ? '#E8DCD0' : '#9CC8FF'}" stroke-width="2.2" opacity="${uel ? 0.55 : 0.85}"/>`;
  b += `<defs><linearGradient id="v4grs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1E5A2A" stop-opacity="0"/><stop offset="0.5" stop-color="#2E7A34" stop-opacity="0.55"/><stop offset="1" stop-color="#1B4A22" stop-opacity="0.3"/></linearGradient></defs>`;
  b += `<path d="M0 520 L${xl(520)} 520 L${xl(fB)} ${fB} L0 ${fB} Z" fill="url(#v4grs)"/><path d="M${WW} 520 L${xr(520)} 520 L${xr(fB)} ${fB} L${WW} ${fB} Z" fill="url(#v4grs)"/>`;
  for (const sd of [-1, 1]) for (let r2 = 0; r2 < 5; r2++) b += `<rect x="${sd < 0 ? 0 : WW - 150}" y="${320 + r2 * 34}" width="150" height="3" fill="${uel ? '#FF9A4D' : '#8FC8FF'}" opacity="${(0.18 - r2 * 0.025).toFixed(3)}"/>`;
  b += `<path d="M${xl(fT)} ${fT} L${xr(fT)} ${fT} L${xr(fB)} ${fB} L${xl(fB)} ${fB} Z" fill="url(#v4fld)"/>`;
  const mY = fT + (fB - fT) * 0.42, pbY = fB - 130, gaY = fB - 56;
  b += L(`M${xl(fT)} ${fT} L${xr(fT)} ${fT} L${xr(fB)} ${fB} L${xl(fB)} ${fB} Z M${xl(fT + 50)} ${fT + 50} H${xr(fT + 50)} M${xl(mY)} ${mY} L${xr(mY)} ${mY} M${cx - 110} ${mY} A110 48 0 1 0 ${cx + 110} ${mY} A110 48 0 1 0 ${cx - 110} ${mY} M${cx - 290} ${fB} L${cx - 274} ${pbY} L${cx + 274} ${pbY} L${cx + 290} ${fB} M${cx - 160} ${fB} L${cx - 152} ${gaY} L${cx + 152} ${gaY} L${cx + 160} ${fB} M${cx - 96} ${pbY} A110 40 0 0 1 ${cx + 96} ${pbY} M${xl(fB) + 30} ${fB} A30 30 0 0 0 ${xl(fB)} ${fB - 28} M${xr(fB) - 30} ${fB} A30 30 0 0 1 ${xr(fB)} ${fB - 28}`);
  // jogadores por formação
  const rows = trRows(s.players), n = rows.length, ch = 160;
  const firstY = fT + 14, lastY = fB - ch + 4;
  let k = 0;
  rows.forEach((row, ri) => {
    const y = n === 1 ? firstY : firstY + ((lastY - firstY) * ri) / (n - 1);
    const l = xl(y + ch / 2) + 6, r = xr(y + ch / 2) - 6, cnt = row.length, gap = 24;
    const w = Math.min(214, (r - l - (cnt - 1) * gap) / cnt);
    const x0 = cx - (cnt * w + (cnt - 1) * gap) / 2;
    row.forEach((p, i) => { b += trCardV4(p, x0 + i * (w + gap), y, w, ch, uel, `c4${k++}`); });
  });
  // cards de resumo
  const by = 944, bh = 222;
  const cr = s.players.find((p) => p.craque) ?? s.players.slice().sort((a, c) => c.rating - a.rating)[0];
  const notas = s.players.map((p) => p.rating).filter((x) => x > 0);
  const media = notas.length ? notas.reduce((a, c) => a + c, 0) / notas.length : 0;
  const gols = s.players.reduce((a, p) => a + p.goals, 0), ast = s.players.reduce((a, p) => a + p.assists, 0);
  const cX = 14, cW = 640, nX = cX + cW + 14, nW = WW - nX - 14;
  const box = (x: number, w: number) => `<rect x="${x}" y="${by}" width="${w}" height="${bh}" rx="20" fill="${panel}" opacity="0.95" stroke="${edge}" stroke-width="2.5"/><rect x="${x}" y="${by}" width="${w}" height="${bh}" rx="20" fill="none" stroke="${edge}" stroke-width="8" opacity="0.2" filter="url(#v4gl)"/>`;
  b += box(cX, cW) + box(nX, nW);
  // craque
  b += `<rect x="${cX + 130}" y="${by - 20}" width="380" height="44" rx="22" fill="${pill}" stroke="${edge}" stroke-width="2"/>` + trCrown(cX + 170, by - 12, 34);
  b += `<g transform="translate(${cX + 340} ${by + 10}) skewX(${uel ? -8 : 0})">${text('CRAQUE DA RODADA', 0, 0, { font: F.popBold, size: 22, anchor: 'middle', fill: '#FFFFFF', tracking: 0.02 })}</g>`;
  if (cr) {
    const hx = cX + 112, hy = by + 130, hr = 88;
    const hex = Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 6 + (i * Math.PI) / 3; return `${(hx + hr * Math.cos(a)).toFixed(1)} ${(hy + hr * Math.sin(a)).toFixed(1)}`; }).join(' L');
    b += `<path d="M${hex} Z" fill="none" stroke="${TR_GOLD}" stroke-width="10" opacity="0.45" filter="url(#v4gl)"/><path d="M${hex} Z" fill="${uel ? '#1A120C' : '#0A1A5C'}" stroke="${TR_GOLD}" stroke-width="3"/>`;
    b += crest(cr.crest, cr.club, hx, hy, 128);
    b += text(up(cr.name), cX + 240, by + 84, { font: F.black, size: 48, fill: '#FFFFFF', maxWidth: 220 });
    b += text(up(cr.club), cX + 240, by + 118, { font: F.popBold, size: 22, fill: uel ? '#E8DCD0' : '#38D6FF', maxWidth: 220 });
    b += `<rect x="${cX + 240}" y="${by + 132}" width="150" height="60" rx="30" fill="${TR_GOLD}" stroke="#FFF0B0" stroke-width="2"/>` + text(trDec(cr.rating), cX + 315, by + 176, { font: F.black, size: 44, anchor: 'middle', fill: '#3A2600' });
    b += `<rect x="${cX + 468}" y="${by + 44}" width="2" height="160" fill="${edge}" opacity="0.5"/>`;
    b += `<rect x="${cX + 484}" y="${by + 44}" width="${cW - 500}" height="166" rx="14" fill="#000000" opacity="0.25" stroke="${edge}" stroke-opacity="0.4"/>`;
    b += trSoccerBall(cX + 510, by + 84, 16) + text('GOLS', cX + 586, by + 76, { font: F.popBold, size: 18, anchor: 'middle', fill: '#FFFFFF' }) + text(String(cr.goals), cX + 586, by + 112, { font: F.black, size: 38, anchor: 'middle', fill: '#FFFFFF' });
    b += trAssistIcon(cX + 510, by + 166, 14, '#FFFFFF') + text('ASSIST.', cX + 586, by + 158, { font: F.popBold, size: 18, anchor: 'middle', fill: '#FFFFFF' }) + text(String(cr.assists), cX + 586, by + 194, { font: F.black, size: 38, anchor: 'middle', fill: '#FFFFFF' });
  }
  // números da seleção
  b += `<rect x="${nX + 70}" y="${by - 20}" width="${nW - 140}" height="44" rx="22" fill="${pill}" stroke="${edge}" stroke-width="2"/>` + text('NÚMEROS DA SELEÇÃO', nX + nW / 2, by + 9, { font: F.popBold, size: 21, anchor: 'middle', fill: '#FFFFFF' });
  b += `<rect x="${nX + 18}" y="${by + 44}" width="${nW - 36}" height="170" rx="14" fill="#000000" opacity="0.25" stroke="${edge}" stroke-opacity="0.5" stroke-width="1.5"/>`;
  const cw = (nW - 36) / 3;
  const cells: Array<[string, string, string]> = [['GOLS', String(gols), trSoccerBall(0, 0, 19)], ['ASSIST.', String(ast), trAssistIcon(0, 0, 17, '#FFFFFF')], ['MÉDIA', trDec(media), `<path d="M-12 12 V4 M-4 12 V-4 M4 12 V0 M12 12 V-12" stroke="#FFFFFF" stroke-width="4.5"/>`]];
  cells.forEach(([lb, v, ic], i) => {
    const ccx = nX + 18 + cw * (i + 0.5);
    b += `<g transform="translate(${ccx} ${by + 80})">${ic}</g>` + text(lb, ccx, by + 124, { font: F.popBold, size: 17, anchor: 'middle', fill: '#FFFFFF', maxWidth: cw - 8 }) + text(v, ccx, by + 184, { font: F.black, size: 60, anchor: 'middle', fill: '#FFFFFF' });
    if (i) b += `<rect x="${nX + 18 + cw * i}" y="${by + 60}" width="1.5" height="138" fill="#FFFFFF" opacity="0.2"/>`;
  });
  // técnico da rodada: clube com mais jogadores na seleção — faixa na cor do clube com escudo grande,
  // @técnico, os jogadores dele que entraram e dois números (quantos e média das notas deles)
  if (tm) {
    const cnt = new Map<string, number>();
    for (const p of s.players) cnt.set(p.club, (cnt.get(p.club) ?? 0) + 1);
    const topClub = [...cnt.entries()].sort((a, c) => c[1] - a[1])[0]?.[0];
    const mine = s.players.filter((p) => p.club === topClub);
    const top = mine[0];
    const [k1, k2] = top?.colors ?? ['#1F3A8A', '#FFFFFF'];
    const ty = by + bh + 26, th = 150, tX = 14, tW = WW - 28, id = 'v4t';
    b += `<defs><clipPath id="${id}c"><rect x="${tX}" y="${ty}" width="${tW}" height="${th}" rx="20"/></clipPath>
      <linearGradient id="${id}k" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${k1}"/><stop offset="1" stop-color="${k1}" stop-opacity="0.55"/></linearGradient>
      <linearGradient id="${id}f" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${k1}" stop-opacity="0.35"/><stop offset="0.45" stop-color="${panel}" stop-opacity="0"/></linearGradient></defs>`;
    b += `<rect x="${tX}" y="${ty}" width="${tW}" height="${th}" rx="20" fill="${panel}" opacity="0.96"/>`;
    b += `<g clip-path="url(#${id}c)"><rect x="${tX}" y="${ty}" width="${tW}" height="${th}" fill="url(#${id}f)"/>`;
    // bloco diagonal na cor do clube, com listra da segunda cor
    b += `<path d="M${tX} ${ty} H${tX + 250} L${tX + 200} ${ty + th} H${tX} Z" fill="url(#${id}k)"/><path d="M${tX + 250} ${ty} H${tX + 262} L${tX + 212} ${ty + th} H${tX + 200} Z" fill="${k2}" opacity="0.85"/>`;
    b += `<circle cx="${tX + 112}" cy="${ty + th / 2}" r="70" fill="#000000" opacity="0.18"/></g>`;
    b += `<rect x="${tX}" y="${ty}" width="${tW}" height="${th}" rx="20" fill="none" stroke="${edge}" stroke-width="2.5"/><rect x="${tX}" y="${ty}" width="${tW}" height="${th}" rx="20" fill="none" stroke="${edge}" stroke-width="8" opacity="0.2" filter="url(#v4gl)"/>`;
    if (top) b += crest(top.crest, top.club, tX + 112, ty + th / 2, 104);
    // texto: selo, @técnico e clube
    const mx = tX + 290;
    b += `<g transform="translate(${mx + 12} ${ty + 34})"><circle cx="-4" cy="2" r="8" fill="none" stroke="${acc}" stroke-width="3.2"/><path d="M0 -6 H14 V0 H3" fill="none" stroke="${acc}" stroke-width="3.2" stroke-linejoin="round"/></g>`;
    b += text('TÉCNICO DA RODADA', mx + 34, ty + 41, { font: F.popBold, size: 19, fill: acc, tracking: 0.12 });
    b += text(`@${up(tm[1]!.trim())}`, mx, ty + 92, { font: F.black, size: 50, fill: '#FFFFFF', maxWidth: 400 });
    // jogadores dele que entraram, em pílulas
    let px = mx;
    for (const p of mine.slice(0, 4)) {
      const nm = up(p.name), pw = width(nm, F.popBold, 15) + 22;
      if (px + pw > tX + tW - 330) break;
      b += `<rect x="${px}" y="${ty + 108}" width="${pw}" height="26" rx="13" fill="#FFFFFF" opacity="0.12" stroke="#FFFFFF" stroke-opacity="0.35"/>` + text(nm, px + pw / 2, ty + 126, { font: F.popBold, size: 15, anchor: 'middle', fill: '#FFFFFF' });
      px += pw + 8;
    }
    // números: jogadores na seleção e média das notas deles
    const med = mine.length ? mine.reduce((a, p) => a + p.rating, 0) / mine.length : 0;
    const sx = tX + tW - 310, sw = 292;
    b += `<rect x="${sx}" y="${ty + 18}" width="${sw}" height="${th - 36}" rx="14" fill="#000000" opacity="0.3" stroke="${edge}" stroke-opacity="0.5" stroke-width="1.5"/><rect x="${sx + sw / 2}" y="${ty + 34}" width="1.5" height="${th - 68}" fill="#FFFFFF" opacity="0.2"/>`;
    const stat = (x0: number, v: string, l1: string, color: string) => text(v, x0, ty + 88, { font: F.black, size: 56, anchor: 'middle', fill: color }) + text(l1, x0, ty + 116, { font: F.popBold, size: 15, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
    b += stat(sx + sw / 4, tm[2]!, 'NA SELEÇÃO', acc) + stat(sx + (sw * 3) / 4, trDec(med), 'MÉDIA DELES', TR_GOLD);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WW}" height="${HH}" viewBox="0 0 ${WW} ${HH}">${b}</svg>`;
}

function timeRodadaUefaArt(s: Extract<ArtSpec, { kind: 'timeRodada' }>, uel: boolean, comp: string): string {
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const dec = (n: number) => (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
  const gold = '#FFD23F', acc = uel ? '#FF8A3D' : '#5FE0F0', line = uel ? '#FF7A2A' : '#3D7BFF';
  const cx = W / 2;
  // fundo limpo com estrelas gigantes em contorno
  let b = `<defs><radialGradient id="trBg" cx="${cx}" cy="${H * 0.45}" r="${H * 0.8}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${uel ? '#241206' : '#0E2590'}"/><stop offset="0.55" stop-color="${uel ? '#0E0905' : '#081A66'}"/><stop offset="1" stop-color="${uel ? '#050505' : '#030B36'}"/></radialGradient>
    <filter id="trGl" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="4"/></filter>
    <linearGradient id="trUl" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${line}" stop-opacity="0"/><stop offset="0.5" stop-color="${acc}"/><stop offset="1" stop-color="${line}" stop-opacity="0"/></linearGradient>
    <linearGradient id="trPl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#242426' : '#1A3AB8'}"/><stop offset="1" stop-color="${uel ? '#141415' : '#0F2580'}"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#trBg)"/>`;
  const outline = (x: number, y: number, r: number, rot: number, op: number) => {
    let d = '';
    for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + rot + (k * Math.PI) / 5, rr = k % 2 ? r * 0.4 : r; d += `${k ? 'L' : 'M'}${(x + rr * Math.cos(a)).toFixed(1)} ${(y + rr * Math.sin(a)).toFixed(1)}`; }
    return `<path d="${d}Z" fill="${uel ? '#FF6A13' : '#2A4FD0'}" fill-opacity="0.08" stroke="${uel ? '#FF6A13' : '#6F8FFF'}" stroke-width="2" opacity="0.25" stroke-linejoin="round"/>`;
  };
  b += outline(-60, 200, 320, 0.2, 1) + outline(W + 40, 120, 260, -0.2, 1) + outline(W + 80, H - 300, 300, 0.4, 1);
  // logo e @ nos cantos
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (logo) b += `<image href="${logo}" x="40" y="34" width="118" height="110" preserveAspectRatio="xMidYMid meet"/>`;
  else if (icon) b += `<image href="${icon}" x="44" y="38" width="100" height="100" preserveAspectRatio="xMidYMid meet"/>`;
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 44, 66, { font: F.popBold, size: 15, anchor: 'end', fill: '#FFFFFF', tracking: 0.04 });
  b += text(`RODADA ${s.round}`, W - 44, 102, { font: F.popBold, size: 30, anchor: 'end', fill: acc });
  // título em duas linhas
  b += text('SELEÇÃO DA', cx, 118, { font: F.popBold, size: 68, anchor: 'middle', fill: '#FFFFFF' });
  b += text('RODADA', cx, 196, { font: F.popBold, size: 68, anchor: 'middle', fill: '#FFFFFF' });
  b += `<rect x="${cx - 220}" y="226" width="440" height="3" fill="url(#trUl)"/>`;
  const sub = `${up(comp)} · ${s.formation}`, sw2 = width(sub, F.popBold, 24, 0.22) / 2 + 26;
  b += text(sub, cx, 266, { font: F.popBold, size: 24, anchor: 'middle', fill: acc, tracking: 0.22 });
  b += `<path d="M${cx - sw2} 258 l12 -8 v16 z M${cx + sw2} 258 l-12 -8 v16 z" fill="${acc}"/>`;
  // campo em leve perspectiva, linhas luminosas
  const fT = 300, fB = H - 150, wT = 820, wB = 1010;
  const xl = (y: number) => cx - (wT + ((wB - wT) * (y - fT)) / (fB - fT)) / 2;
  const xr = (y: number) => W - xl(y);
  const L = (d: string) => `<path d="${d}" fill="none" stroke="${line}" stroke-width="6" opacity="0.3" filter="url(#trGl)"/><path d="${d}" fill="none" stroke="${uel ? '#FFB37A' : '#7FA8FF'}" stroke-width="2" opacity="0.6"/>`;
  const mY = fT + (fB - fT) * 0.3;
  let pitch = `M${xl(fT)} ${fT} L${xr(fT)} ${fT} L${xr(fB)} ${fB} L${xl(fB)} ${fB} Z`;
  pitch += ` M${xl(mY)} ${mY} L${xr(mY)} ${mY}`;
  pitch += ` M${cx - 120} ${mY} A120 70 0 1 0 ${cx + 120} ${mY} A120 70 0 1 0 ${cx - 120} ${mY}`;
  const pbY = fB - 120, gaY = fB - 50;
  pitch += ` M${cx - 270} ${fB} L${cx - 250} ${pbY} L${cx + 250} ${pbY} L${cx + 270} ${fB}`;
  pitch += ` M${cx - 120} ${fB} L${cx - 114} ${gaY} L${cx + 114} ${gaY} L${cx + 120} ${fB}`;
  pitch += ` M${cx - 90} ${pbY} A110 50 0 0 1 ${cx + 90} ${pbY}`;
  b += L(pitch);
  // jogadores: escudo no lugar da foto, placa com o nome, selo com a nota da partida
  const span = fB - fT;
  const rowsY: Record<string, number> = { ATT: fT + span * 0.05, MID: fT + span * 0.29, DEF: fT + span * 0.53, GK: fT + span * 0.78 };
  const noteCol = (n: number) => (n >= 8.5 ? gold : n >= 7.5 ? '#3BE08A' : n >= 6.5 ? '#8FD3FF' : '#FF8A8A');
  for (const g of ['ATT', 'MID', 'DEF', 'GK'] as const) {
    const ps = s.players.filter((p) => p.group === g);
    const y = rowsY[g]!, l = xl(y + 80) + 20, r = xr(y + 80) - 20;
    ps.forEach((p, i) => {
      const px = ps.length === 1 ? cx : l + ((r - l) / ps.length) * (i + 0.5);
      const pw = Math.min(214, (r - l) / ps.length - 10);
      const ring = p.craque ? gold : uel ? '#FF8A3D' : '#7F9CFF';
      // escudo do time sobre círculo branco (qualquer escudo aparece) + selo de posição
      b += `<circle cx="${px}" cy="${y + 40}" r="54" fill="#000000" opacity="0.25"/><circle cx="${px}" cy="${y + 40}" r="48" fill="#FFFFFF" stroke="${ring}" stroke-width="${p.craque ? 6 : 4}"/>`;
      b += crest(p.crest, p.club, px, y + 40, 72);
      const posTag = p.group === 'GK' ? 'GOL' : p.group === 'DEF' ? 'ZAG' : p.group === 'MID' ? 'MEI' : 'ATA';
      b += `<rect x="${px - 76}" y="${y + 58}" width="50" height="26" rx="6" fill="${uel ? '#FF6A13' : '#2A5CFF'}" stroke="#FFFFFF" stroke-width="2"/>`;
      b += text(posTag, px - 51, y + 77, { font: F.popBold, size: 15, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
      if (p.craque) {
        // faixa "MELHOR DA RODADA" acima do craque
        const rw = 214;
        b += `<rect x="${px - rw / 2}" y="${y - 34}" width="${rw}" height="28" rx="6" fill="${gold}"/>` + smallStar(px - rw / 2 + 18, y - 20, 9, '#3A2A00');
        b += text('MELHOR DA RODADA', px + 12, y - 13, { font: F.popBold, size: 15, anchor: 'middle', fill: '#2A1F00', tracking: 0.04 });
      }
      // placa: nome + clube
      b += `<rect x="${px - pw / 2}" y="${y + 92}" width="${pw}" height="58" fill="url(#trPl)" stroke="${ring}" stroke-width="${p.craque ? 3 : 2}"/>`;
      b += text(up(p.name), px, y + 120, { font: F.popBold, size: 24, anchor: 'middle', fill: '#FFFFFF', maxWidth: pw - 12 });
      b += text(up(p.club), px, y + 142, { font: F.popBold, size: 15, anchor: 'middle', fill: p.craque ? gold : uel ? '#FFC08A' : '#9FE9FF', tracking: 0.04, maxWidth: pw - 12 });
      // nota da partida (selo grande) + gols/assistências (selo branco)
      const extra = [p.goals ? `${p.goals}G` : '', p.assists ? `${p.assists}A` : ''].filter(Boolean).join(' ');
      const nw = 82, ew = extra ? width(extra, F.popBold, 20) + (p.goals ? 42 : 24) : 0, tw = nw + (extra ? ew + 6 : 0);
      const nx = px - tw / 2, ny = y + 156;
      b += `<rect x="${nx}" y="${ny}" width="${nw}" height="38" rx="19" fill="${noteCol(p.rating)}" stroke="#FFFFFF" stroke-width="2"/>`;
      b += text(dec(p.rating), nx + nw / 2, ny + 28, { font: F.popBold, size: 26, anchor: 'middle', fill: '#08133F' });
      if (extra) {
        const ex = nx + nw + 6;
        b += `<rect x="${ex}" y="${ny}" width="${ew}" height="38" rx="19" fill="#FFFFFF"/>`;
        if (p.goals) b += ballIcon(ex + 19, ny + 19, 10, '#08133F');
        b += text(extra, ex + (p.goals ? 34 : 12), ny + 27, { font: F.popBold, size: 20, fill: '#08133F' });
      }
    });
  }
  // rodapé: craque, soma e média das notas, técnico da rodada
  const notas = s.players.map((p) => p.rating).filter((n) => Number.isFinite(n) && n > 0);
  const soma = notas.reduce((a, c) => a + c, 0), media = notas.length ? soma / notas.length : 0;
  const cr = s.players.find((p) => p.craque);
  b += `<rect x="0" y="${H - 132}" width="${W}" height="132" fill="#000000" opacity="0.4"/><rect x="0" y="${H - 132}" width="${W}" height="3" fill="url(#trUl)"/>`;
  b += smallStar(62, H - 92, 15, gold);
  b += text(`MELHOR DA RODADA: ${up(s.craque)}${cr ? ` · ${dec(cr.rating)}` : ''}`, 88, H - 82, { font: F.popBold, size: 27, fill: gold, maxWidth: 640 });
  if (s.coachLine) b += text(s.coachLine, 44, H - 34, { font: F.popBold, size: 22, fill: '#FFFFFF', maxWidth: 660 });
  b += text('SOMA DAS NOTAS', W - 44, H - 98, { font: F.popBold, size: 16, anchor: 'end', fill: acc, tracking: 0.14 });
  b += text(dec(soma), W - 44, H - 52, { font: F.popBold, size: 44, anchor: 'end', fill: '#FFFFFF' });
  b += text(`MÉDIA ${dec(media)}`, W - 44, H - 22, { font: F.popBold, size: 18, anchor: 'end', fill: '#FFFFFF', tracking: 0.08 });
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Craque da Rodada (Champions/Europa) — segue a referência: título com coroa entre colchetes, escudo
 * gigante sobre a bola estrelada, cards de gols e assistências, placa do nome e faixa dourada com louros ---------- */
export function craqueRodadaUefaArt(s: Extract<ArtSpec, { kind: 'destaque' }>, uel: boolean, handle: string): string {
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const cx = W / 2, p = s.player;
  const acc = uel ? '#FF8A3D' : '#3FE6F2', acc2 = uel ? '#FFC04A' : '#2FA8FF', edge = uel ? '#FF9A4D' : '#4FA0FF';
  const navy = uel ? '#0A0705' : '#030C3F', gold = '#FFD23F';
  const round = s.kicker.match(/(\d+)/)?.[1] ?? '';
  const season = s.footer.match(/Temporada\s+(\d+)/i)?.[1] ?? '1';
  const dv = s.division ?? (uel ? '2' : '1');
  let b = '';
  // fundo: estádio noturno iluminado — refletores nas laterais, gramado nas bordas, pontas de luz da bola estrelada no alto
  const L1 = uel ? '#FF8A3D' : '#3D9BFF', L2 = uel ? '#FFC27A' : '#9FD4FF', deep = uel ? '#120A05' : '#020B3A';
  b += `<defs>
    <radialGradient id="crBg" cx="0.5" cy="0.55" r="0.7"><stop offset="0" stop-color="${uel ? '#3A1C08' : '#0A2FA0'}" stop-opacity="0.7"/><stop offset="0.6" stop-color="${uel ? '#1A0D05' : '#041566'}" stop-opacity="0.82"/><stop offset="1" stop-color="${deep}" stop-opacity="0.96"/></radialGradient>
    <linearGradient id="crSw" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${L2}" stop-opacity="0.95"/><stop offset="0.5" stop-color="${L1}" stop-opacity="0.55"/><stop offset="1" stop-color="${L1}" stop-opacity="0"/></linearGradient>
    <linearGradient id="crGr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1F8A3A" stop-opacity="0"/><stop offset="0.4" stop-color="#2FA24A" stop-opacity="0.75"/><stop offset="1" stop-color="#0E4A1E" stop-opacity="0.2"/></linearGradient>
    <linearGradient id="crStd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#2A1408' : '#0A2A8A'}" stop-opacity="0"/><stop offset="1" stop-color="${uel ? '#5A2A10' : '#1A4FD0'}" stop-opacity="0.55"/></linearGradient>
    <filter id="crBl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="10"/></filter>
    <filter id="crBl2" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter></defs>`;
  { const ph = !uel ? brandAsset('ucl-bg2.jpg', 'image/jpeg') : null; b += `<rect width="${W}" height="${H}" fill="${deep}"/>`; if (ph) b += `<image href="${ph}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`; }
  b += `<rect width="${W}" height="${H}" fill="url(#crBg)"/>`;
  // arquibancadas (faixas curvas com pontinhos de torcida) nas laterais
  for (const sg of [-1, 1]) {
    const x0 = sg < 0 ? 0 : W;
    b += `<path d="M${x0} 380 Q${x0 - sg * -260} 520 ${x0 - sg * -300} 700 L${x0} 720 Z" fill="url(#crStd)"/>`;
    for (let r2 = 0; r2 < 6; r2++) for (let k = 0; k < 16; k++) {
      const t = k / 15, yy = 470 + r2 * 34 + t * 60, xx = x0 + sg * -1 * (t * (190 - r2 * 8));
      b += `<circle cx="${xx.toFixed(1)}" cy="${yy.toFixed(1)}" r="1.6" fill="${L2}" opacity="${(0.25 + ((k * 7 + r2 * 3) % 5) * 0.08).toFixed(2)}"/>`;
    }
    // gramado nas bordas
    b += `<path d="M${x0} 690 L${x0 + sg * -1 * 250} 700 L${x0 + sg * -1 * 110} 820 L${x0} 830 Z" fill="url(#crGr)"/>`;
    // refletores: fileiras de luzes brilhantes
    for (const [ly, n, len] of [[290, 7, 150], [330, 6, 120]] as Array<[number, number, number]>) {
      const lx0 = sg < 0 ? 8 : W - 8 - len;
      b += `<rect x="${lx0 - 10}" y="${ly - 14}" width="${len + 20}" height="28" fill="${L1}" opacity="0.55" filter="url(#crBl)"/>`;
      for (let k = 0; k < n; k++) { const lx = lx0 + (k + 0.5) * (len / n), dy = (sg < 0 ? k : n - k) * 3; b += `<rect x="${(lx - 7).toFixed(1)}" y="${ly - 5 + dy}" width="14" height="9" rx="2" fill="#FFFFFF"/>`; }
    }
  }
  // pontas de luz no alto (gomos curvos da bola estrelada)
  const petal = (x: number, y: number, r: number, rot: number, op: number) => {
    // gomo da bola estrelada: triângulo de lados côncavos, ponta para o centro
    const P = (a: number, k: number) => `${(x + Math.cos(a + rot) * r * k).toFixed(1)} ${(y + Math.sin(a + rot) * r * k).toFixed(1)}`;
    const d = `M${P(0, 1)} Q${P(0.55, 0.55)} ${P(0.95, 0.9)} Q${P(0.62, 0.3)} ${P(-0.95, 0.9)} Q${P(-0.55, 0.55)} ${P(0, 1)} Z`;
    return `<path d="${d}" fill="url(#crSw)" opacity="${op}"/><path d="${d}" fill="none" stroke="${L2}" stroke-width="3" opacity="${Math.min(1, op + 0.15)}"/>`;
  };
  b += petal(70, -30, 300, 0.75, 0.75) + petal(W - 70, -30, 300, 2.4, 0.75) + petal(cx - 260, -150, 250, 1.35, 0.35) + petal(cx + 260, -150, 250, 1.8, 0.35);
  // vinheta para o texto respirar
  b += `<defs><radialGradient id="crV" cx="0.5" cy="0.35" r="0.55"><stop offset="0" stop-color="${deep}" stop-opacity="0.55"/><stop offset="1" stop-color="${deep}" stop-opacity="0"/></radialGradient></defs><ellipse cx="${cx}" cy="330" rx="460" ry="260" fill="url(#crV)"/>`;
  b += `<defs>
    <linearGradient id="crT" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${acc}"/><stop offset="1" stop-color="${acc2}"/></linearGradient>
    <linearGradient id="crP" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#1E1510' : '#0A1A5E'}" stop-opacity="0.94"/><stop offset="1" stop-color="${uel ? '#0C0806' : '#050E40'}" stop-opacity="0.96"/></linearGradient>
    <linearGradient id="crG" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE36E"/><stop offset="1" stop-color="#F2B01E"/></linearGradient>
    <radialGradient id="crB" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${uel ? '#FF7A1A' : '#3D8BFF'}" stop-opacity="0.75"/><stop offset="0.6" stop-color="${uel ? '#FF7A1A' : '#2A63FF'}" stop-opacity="0.25"/><stop offset="1" stop-color="${uel ? '#FF7A1A' : '#2A63FF'}" stop-opacity="0"/></radialGradient>
    <filter id="crGl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>
    <filter id="crO" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="9" result="d"/><feFlood flood-color="#FFD23F"/><feComposite in2="d" operator="in" result="g"/><feGaussianBlur in="g" stdDeviation="14" result="gb"/><feMorphology in="SourceAlpha" operator="dilate" radius="4" result="d2"/><feFlood flood-color="#FFF3B0"/><feComposite in2="d2" operator="in" result="g2"/><feMerge><feMergeNode in="gb"/><feMergeNode in="gb"/><feMergeNode in="g"/><feMergeNode in="g2"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>`;
  const sk = (x: number, y: number, inner: string, k = -10) => `<g transform="translate(${x} ${y}) skewX(${k})">${inner}</g>`;
  // 1) logo
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (logo) b += `<image href="${logo}" x="${cx - 84}" y="10" width="168" height="168" preserveAspectRatio="xMidYMid meet"/>`;
  else if (icon) { b += `<image href="${icon}" x="${cx - 58}" y="14" width="116" height="116" preserveAspectRatio="xMidYMid meet"/>`; b += text('EUROPA LEAGUE', cx, 164, { font: F.popBold, size: 24, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 }); }
  // 2) RODADA N com traços
  const rl = `RODADA ${round}`, rw = width(rl, F.popBold, 32, 0.32);
  b += text(rl, cx, 218, { font: F.popBold, size: 32, anchor: 'middle', fill: '#FFFFFF', tracking: 0.32 });
  b += `<rect x="${cx - rw / 2 - 118}" y="205" width="84" height="3" fill="${acc}"/><rect x="${cx + rw / 2 + 34}" y="205" width="84" height="3" fill="${acc}"/>`;
  // 3) título com coroa entre colchetes
  b += sk(cx - 60, 326, text('CRAQUE', 0, 0, { font: F.popBold, size: 104, anchor: 'middle', fill: '#FFFFFF' }));
  const kx = 818, ky = 276;
  b += `<g fill="none" stroke="${gold}" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"><path d="M${kx - 66} ${ky + 34} L${kx - 56} ${ky - 30} L${kx - 24} ${ky + 4} L${kx + 4} ${ky - 56} L${kx + 30} ${ky + 4} L${kx + 64} ${ky - 30} L${kx + 56} ${ky + 34} Z"/><path d="M${kx - 66} ${ky + 50} H${kx + 56}"/></g>`;
  b += sk(cx, 434, text('DA RODADA', 0, 0, { font: F.popBold, size: 110, anchor: 'middle', fill: 'url(#crT)' }));
  for (const sg of [-1, 1]) { const x = cx + sg * 372; b += `<path d="M${x - sg * 22} 266 H${x} V450 H${x - sg * 22}" fill="none" stroke="${acc}" stroke-width="7"/>`; }
  const sub = p.goals || p.assists ? 'DESTAQUE EM GOLS E ASSISTÊNCIAS' : `NOTA ${String(p.rating).replace('.', ',')} NA RODADA`;
  b += sk(cx, 488, text(sub, 0, 0, { font: F.popBold, size: 27, anchor: 'middle', fill: '#FFFFFF', tracking: 0.1 }), -8);
  // 4) brilho atrás do escudo
  b += `<circle cx="${cx}" cy="720" r="260" fill="url(#crB)"/>`;
  if (icon) b += `<image href="${icon}" x="${cx - 170}" y="540" width="340" height="340" preserveAspectRatio="xMidYMid meet" opacity="${uel ? 0.18 : 0.22}"/>`;
  // 5) cards de gols e assistências (borda interna inclinada)
  const statCard = (right: boolean) => {
    const xo = right ? W - 60 : 60, xi = right ? W - 362 : 362, yT = 584, yB = 878, sl = right ? 46 : -46, r = right ? -24 : 24;
    const d = `M${xo + r} ${yT} H${xi} L${xi + sl} ${yB} H${xo + r} Q${xo} ${yB} ${xo} ${yB - 24} V${yT + 24} Q${xo} ${yT} ${xo + r} ${yT} Z`;
    let o = `<path d="${d}" fill="none" stroke="${uel ? '#FF7A1A' : '#3D8BFF'}" stroke-width="12" opacity="0.45" filter="url(#crGl)"/><path d="${d}" fill="url(#crP)" stroke="${edge}" stroke-width="2.5"/>`;
    const mx = right ? W - 60 - 132 : 60 + 132;
    if (!right) o += trSoccerBall(mx, 638, 24);
    else o += `<g transform="translate(${mx} 638)"><path d="M-34 8 Q-36 -4 -26 -8 L-6 -14 Q4 -26 14 -22 L22 -12 Q34 -6 34 4 L34 10 Q34 14 28 14 H-30 Q-34 14 -34 8 Z" fill="#FFFFFF"/><path d="M-4 -12 L4 -4 M4 -16 L12 -8" stroke="${navy}" stroke-width="2.5"/>${[-24, -10, 6, 20].map((sx) => `<rect x="${sx}" y="14" width="6" height="7" rx="1.5" fill="#FFFFFF"/>`).join('')}</g>`;
    o += sk(mx, 700, text(right ? 'ASSISTÊNCIAS' : 'GOLS', 0, 0, { font: F.black, size: right ? 32 : 34, anchor: 'middle', fill: '#FFFFFF', tracking: 0.02 }), -6);
    o += `<rect x="${mx - 104}" y="720" width="208" height="2" fill="${edge}" opacity="0.7"/>`;
    o += sk(mx, 840, text(String(right ? p.assists : p.goals), 0, 0, { font: F.popBold, size: 124, anchor: 'middle', fill: '#FFFFFF' }), -6);
    return o;
  };
  b += statCard(false) + statCard(true);
  // 6) moldura dourada em forma de escudo, louros ao lado e escudo gigante
  if (p.crest) { const hh = 380, ww = hh * 0.86; b += `<image href="${p.crest}" x="${cx - ww / 2}" y="${716 - hh / 2}" width="${ww}" height="${hh}" preserveAspectRatio="xMidYMid meet" filter="url(#crO)"/>`; }
  else b += crest(null, p.club, cx, 716, 340);
  for (const sg of [-1, 1]) {
    const bx = cx + sg * 150, by0 = 916;
    const P = (t: number) => ({ x: bx + sg * (46 * Math.sin(t * 1.6) + t * 36), y: by0 - t * 170 });
    let d = '';
    for (let k = 0; k <= 14; k++) { const q = P(k / 14); d += `${k ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }
    b += `<path d="${d}" fill="none" stroke="url(#crG)" stroke-width="4"/>`;
    for (let k = 1; k <= 7; k++) {
      const t = k / 8, q = P(t), q2 = P(t + 0.02), ang = (Math.atan2(q2.y - q.y, q2.x - q.x) * 180) / Math.PI;
      for (const side of [-1, 1]) b += `<ellipse cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" rx="16" ry="6.5" fill="url(#crG)" transform="rotate(${(ang + side * 40).toFixed(1)} ${q.x.toFixed(1)} ${q.y.toFixed(1)}) translate(13 0)"/>`;
    }
  }
  // 7) placa do nome com pontas
  const nm = up(p.name), nx0 = 154, nx1 = W - 154, ny = 922, nh = 92;
  const np = `M${nx0 + 30} ${ny} H${nx1 - 30} L${nx1} ${ny + nh / 2} L${nx1 - 30} ${ny + nh} H${nx0 + 30} L${nx0} ${ny + nh / 2} Z`;
  b += `<path d="${np}" fill="none" stroke="${gold}" stroke-width="10" opacity="0.4" filter="url(#crGl)"/><path d="${np}" fill="${uel ? '#140D09' : '#071351'}" stroke="url(#crG)" stroke-width="3.5" stroke-linejoin="round"/>`;
  b += sk(cx, ny + 66, text(nm, 0, 0, { font: F.popBold, size: Math.min(58, (nx1 - nx0 - 110) / width(nm, F.popBold, 1)), anchor: 'middle', fill: '#FFFFFF' }));
  // 8) faixa dourada curva + ponta em V
  b += `<path d="M${cx - 150} 1090 H${cx + 150} L${cx} 1168 Z" fill="${uel ? '#140D09' : '#061250'}" stroke="url(#crG)" stroke-width="4" stroke-linejoin="round"/>`;
  b += `<path d="M${cx - 300} 1040 L${cx - 340} 1056 L${cx - 318} 1082 L${cx - 340} 1110 L${cx - 284} 1106 Z" fill="#B97F0A"/><path d="M${cx + 300} 1040 L${cx + 340} 1056 L${cx + 318} 1082 L${cx + 340} 1110 L${cx + 284} 1106 Z" fill="#B97F0A"/>`;
  const rb = `M${cx - 300} 1040 Q${cx} 1000 ${cx + 300} 1040 L${cx + 284} 1106 Q${cx} 1068 ${cx - 284} 1106 Z`;
  b += `<path d="${rb}" fill="none" stroke="${gold}" stroke-width="12" opacity="0.4" filter="url(#crGl)"/><path d="${rb}" fill="url(#crG)" stroke="#FFF0A8" stroke-width="2"/>`;
  b += sk(cx, 1076, text('CRAQUE DA RODADA', 0, 0, { font: F.black, size: 50, anchor: 'middle', fill: '#141414', tracking: 0.02 }));
  // palco: arcos de luz brilhantes e gomos da bola estrelada no chão
  b += `<ellipse cx="${cx}" cy="1250" rx="520" ry="70" fill="${L1}" opacity="0.35" filter="url(#crBl)"/>`;
  for (let k = 0; k < 4; k++) b += `<ellipse cx="${cx}" cy="1244" rx="${320 + k * 130}" ry="${48 + k * 22}" fill="none" stroke="${k ? L1 : L2}" stroke-width="${k ? 2 : 4}" opacity="${(0.9 - k * 0.18).toFixed(2)}"/>`;
  b += petal(150, 1380, 260, -0.95, 0.5) + petal(W - 150, 1380, 260, -2.2, 0.5);
  // 9) rodapé: grupo centralizado com separadores
  const fy = 1256;
  b += `<rect x="0" y="${fy}" width="${W}" height="${H - fy}" fill="${deep}" opacity="0.94"/><rect x="0" y="${fy}" width="${W}" height="3" fill="${acc}" opacity="0.9"/><rect x="0" y="${H - 6}" width="${W}" height="3" fill="${acc}" opacity="0.6"/>`;
  const yF = fy + (H - fy) / 2 + 9, fl = `DIVISÃO ${dv} · TEMPORADA ${season}`, fr = up(handle);
  const wl = width(fl, F.popBold, 22, 0.04), wr = width(fr, F.popBold, 22, 0.04), g = 34, ic2 = 60;
  const tot = wl + g + 3 + g + ic2 + g + 3 + g + wr; let fx = cx - tot / 2;
  b += text(fl, fx, yF, { font: F.popBold, size: 22, fill: '#FFFFFF', tracking: 0.04 }); fx += wl + g;
  b += `<rect x="${fx}" y="${fy + 26}" width="3" height="46" fill="${acc}"/>`; fx += 3 + g;
  if (icon) b += `<image href="${icon}" x="${fx}" y="${fy + 19}" width="${ic2}" height="${ic2}" preserveAspectRatio="xMidYMid meet"/>`; fx += ic2 + g;
  b += `<rect x="${fx}" y="${fy + 26}" width="3" height="46" fill="${acc}"/>`; fx += 3 + g;
  b += text(fr, fx, yF, { font: F.popBold, size: 22, fill: '#FFFFFF', tracking: 0.04 });
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}
/* ---------- Craque da Rodada v4 (card de jogador estilo ultimate + taça de bola estrelada), segue a referência ---------- */
export function craqueCardUefaArt(s: Extract<ArtSpec, { kind: 'destaque' }>, uel: boolean): string {
  const WW = 1080, HH = 1182, p = s.player;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const A = uel ? '#FF7A1A' : '#9B4DFF', A2 = uel ? '#FFB347' : '#D36BFF', A3 = uel ? '#FFD2A6' : '#C9A8FF';
  const deep = uel ? '#0B0705' : '#050B3C', mid = uel ? '#24120A' : '#0E1E86';
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const sk = (x: number, y: number, inner: string, k = -10) => `<g transform="translate(${x} ${y}) skewX(${k})">${inner}</g>`;
  let b = `<defs>
    <linearGradient id="c4v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${deep}" stop-opacity="0.55"/><stop offset="0.5" stop-color="${mid}" stop-opacity="0.45"/><stop offset="0.8" stop-color="${deep}" stop-opacity="0.6"/><stop offset="1" stop-color="${deep}" stop-opacity="0.97"/></linearGradient>
    <linearGradient id="c4sw" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${uel ? '#FFB36B' : '#7FB8FF'}" stop-opacity="0.9"/><stop offset="1" stop-color="${uel ? '#FF6A13' : '#3D5BFF'}" stop-opacity="0.15"/></linearGradient>
    <linearGradient id="c4si" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="0.45" stop-color="#C9D2E8"/><stop offset="0.55" stop-color="#8E9AB8"/><stop offset="1" stop-color="#EEF2FF"/></linearGradient>
    <linearGradient id="c4bn" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${uel ? '#E0560A' : '#6A2BE0'}"/><stop offset="1" stop-color="${uel ? '#FF9A3D' : '#A24BFF'}"/></linearGradient>
    <linearGradient id="c4cf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#2A160A' : '#1A2A9E'}"/><stop offset="0.55" stop-color="${uel ? '#1A0D06' : '#15157A'}"/><stop offset="1" stop-color="${uel ? '#3A1A08' : '#3A1A9A'}"/></linearGradient>
    <linearGradient id="c4bd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${A3}"/><stop offset="0.5" stop-color="${A}"/><stop offset="1" stop-color="${A2}"/></linearGradient>
    <linearGradient id="c4gd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE9A0"/><stop offset="0.5" stop-color="#E8B230"/><stop offset="1" stop-color="#FFF1B8"/></linearGradient>
    <radialGradient id="c4sp" cx="0.38" cy="0.32" r="0.75"><stop offset="0" stop-color="${uel ? '#4A2A18' : '#2A3FA0'}"/><stop offset="0.7" stop-color="${uel ? '#140A05' : '#0A1250'}"/><stop offset="1" stop-color="${uel ? '#050302' : '#03082E'}"/></radialGradient>
    <radialGradient id="c4hl" cx="0.36" cy="0.3" r="0.6"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.75"/><stop offset="0.25" stop-color="#FFFFFF" stop-opacity="0.15"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>
    <linearGradient id="c4pd" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#5A6690"/><stop offset="0.35" stop-color="#E6ECFF"/><stop offset="0.6" stop-color="#A9B4D6"/><stop offset="1" stop-color="#4A557E"/></linearGradient>
    <filter id="c4gl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter>
    <filter id="c4gs" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3"/></filter></defs>`;
  // fundo: foto do estádio (Champions) ou fundo laranja/preto (Europa), com tom azul-roxo
  if (!uel) { const ph = brandAsset('ucl-bg1.jpg', 'image/jpeg'); b += `<rect width="${WW}" height="${HH}" fill="${deep}"/>` + (ph ? `<image href="${ph}" x="0" y="0" width="${WW}" height="${HH}" preserveAspectRatio="xMidYMid slice"/>` : ''); }
  else b += uefaBackdrop(true, 'c4b', { w: WW, h: HH, frame: false });
  b += `<rect width="${WW}" height="${HH}" fill="url(#c4v)"/>`;
  // gomos da bola estrelada no alto à direita e feixes de luz à esquerda
  const petal = (x: number, y: number, r: number, rot: number, op: number) => {
    const P = (a: number, k: number) => `${(x + Math.cos(a + rot) * r * k).toFixed(1)} ${(y + Math.sin(a + rot) * r * k).toFixed(1)}`;
    const d = `M${P(0, 1)} Q${P(0.55, 0.55)} ${P(0.95, 0.9)} Q${P(0.62, 0.3)} ${P(-0.95, 0.9)} Q${P(-0.55, 0.55)} ${P(0, 1)} Z`;
    return `<path d="${d}" fill="url(#c4sw)" opacity="${op}"/><path d="${d}" fill="none" stroke="${uel ? '#FFC27A' : '#A9CCFF'}" stroke-width="2.5" opacity="${Math.min(1, op + 0.2)}"/>`;
  };
  b += petal(150, -60, 330, 1.2, 0.45) + petal(WW - 130, -70, 340, 1.95, 0.45);
  // logo
  if (logo) b += `<image href="${logo}" x="${WW / 2 - 100}" y="30" width="200" height="190" preserveAspectRatio="xMidYMid meet"/>`;
  else if (icon) { b += `<image href="${icon}" x="${WW / 2 - 64}" y="30" width="128" height="128" preserveAspectRatio="xMidYMid meet"/>` + text('EUROPA LEAGUE', WW / 2, 196, { font: F.popBold, size: 30, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 }); }
  // título à esquerda: coroa, CRAQUE prateado e faixa DA RODADA
  const tx = 268, cb = uel ? '#FF9A4D' : '#4FA8FF';
  b += `<g transform="translate(${tx} 292)" fill="none" stroke="${cb}" stroke-width="7" stroke-linejoin="round"><path d="M-52 18 L-58 -30 L-28 -6 L0 -42 L28 -6 L58 -30 L52 18 Z"/><path d="M-52 34 H52"/></g>`;
  b += `<rect x="${tx - 170}" y="340" width="340" height="3" fill="${cb}" opacity="0.9"/>`;
  b += sk(tx, 456, text('CRAQUE', 0, 0, { font: F.popBold, size: 108, anchor: 'middle', fill: '#FFFFFF' }));
  b += sk(tx, 540, text('DA RODADA', 0, 0, { font: F.popBold, size: 66, anchor: 'middle', fill: '#FFFFFF' }));
  b += `<rect x="${tx - 170}" y="568" width="340" height="3" fill="${cb}" opacity="0.9"/>`;
  // taça: esfera de bola estrelada sobre pedestal
  const sx = 268, sy = 774, sr = 168;
  b += `<ellipse cx="${sx}" cy="${sy}" rx="${sr + 50}" ry="${sr + 50}" fill="${uel ? '#FF7A1A' : '#6FA8FF'}" opacity="0.22" filter="url(#c4gl)"/>`;
  // pedestal
  b += `<ellipse cx="${sx}" cy="1110" rx="200" ry="40" fill="${uel ? '#FF7A1A' : '#8FC2FF'}" opacity="0.45" filter="url(#c4gl)"/>`;
  b += `<path d="M${sx - 176} 1000 V1086 Q${sx} 1128 ${sx + 176} 1086 V1000 Z" fill="url(#c4pd)"/><ellipse cx="${sx}" cy="1000" rx="176" ry="34" fill="#DCE3F8"/><ellipse cx="${sx}" cy="1000" rx="164" ry="28" fill="#A9B4D6"/>`;
  b += `<path d="M${sx - 96} 940 V988 Q${sx} 1012 ${sx + 96} 988 V940 Z" fill="url(#c4pd)"/><ellipse cx="${sx}" cy="940" rx="96" ry="18" fill="#E6ECFF"/>`;
  b += text(uel ? 'EUROPA' : 'CHAMPIONS', sx, 1056, { font: F.popBold, size: 32, anchor: 'middle', fill: '#15204A', tracking: 0.04 }) + text('LEAGUE', sx, 1090, { font: F.popBold, size: 30, anchor: 'middle', fill: '#15204A', tracking: 0.06 });
  if (!uel) {
    b += `<defs><clipPath id="c4sc"><circle cx="${sx}" cy="${sy}" r="${sr}"/></clipPath></defs><circle cx="${sx}" cy="${sy}" r="${sr}" fill="url(#c4sp)"/>`;
    if (icon) b += `<g clip-path="url(#c4sc)"><image href="${icon}" x="${sx - sr * 1.08}" y="${sy - sr * 1.08}" width="${sr * 2.16}" height="${sr * 2.16}" preserveAspectRatio="xMidYMid meet"/></g>`;
    b += `<circle cx="${sx}" cy="${sy}" r="${sr}" fill="url(#c4hl)"/><circle cx="${sx}" cy="${sy}" r="${sr}" fill="none" stroke="#E6ECFF" stroke-width="3" opacity="0.7"/><circle cx="${sx - 50}" cy="${sy - 70}" r="10" fill="#FFFFFF" opacity="0.9" filter="url(#c4gs)"/>`;
  } else b += chTrophy(sx, 600, 350, true, 'c4tr');
  // card do jogador
  const x0 = 514, x1 = 1002, y0 = 262, y1 = 1070, cx = (x0 + x1) / 2;
  const cardD = `M${x0 + 24} ${y0 + 44} H${cx - 86} Q${cx - 40} ${y0 + 44} ${cx - 22} ${y0 + 14} Q${cx} ${y0 - 10} ${cx + 22} ${y0 + 14} Q${cx + 40} ${y0 + 44} ${cx + 86} ${y0 + 44} H${x1 - 24} L${x1} ${y0 + 80} V${y0 + 300} L${x1 + 16} ${y0 + 320} V${y0 + 370} L${x1} ${y0 + 390} V${y0 + 560} L${x1 + 16} ${y0 + 580} V${y0 + 630} L${x1} ${y0 + 650} V${y1 - 160} Q${x1} ${y1 - 120} ${cx + 90} ${y1 - 60} L${cx} ${y1} L${cx - 90} ${y1 - 60} Q${x0} ${y1 - 120} ${x0} ${y1 - 160} V${y0 + 650} L${x0 - 16} ${y0 + 630} V${y0 + 580} L${x0} ${y0 + 560} V${y0 + 390} L${x0 - 16} ${y0 + 370} V${y0 + 320} L${x0} ${y0 + 300} V${y0 + 80} Z`;
  b += `<defs><linearGradient id="c4b2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${uel ? '#FFD2A6' : '#5FE8FF'}"/><stop offset="0.45" stop-color="${uel ? '#FF8A3D' : '#8A6BFF'}"/><stop offset="1" stop-color="${uel ? '#FF5A0A' : '#FF4BD8'}"/></linearGradient></defs>`;
  b += `<path d="${cardD}" fill="none" stroke="${A}" stroke-width="18" opacity="0.55" filter="url(#c4gl)"/><path d="${cardD}" fill="url(#c4cf)"/>`;
  b += `<defs><clipPath id="c4cc"><path d="${cardD}"/></clipPath></defs><g clip-path="url(#c4cc)">`;
  // faixas diagonais de luz roxa atrás do escudo e do nome
  for (const [yy, op, w] of [[560, 0.55, 26], [610, 0.35, 14], [650, 0.5, 8], [700, 0.3, 40]] as Array<[number, number, number]>) b += `<path d="M${x0 - 20} ${yy + 120} L${x1 + 20} ${yy - 60}" stroke="${yy === 650 ? A2 : A}" stroke-width="${w}" opacity="${op}" filter="url(#c4gs)"/>`;
  b += `</g><path d="${cardD}" fill="none" stroke="url(#c4b2)" stroke-width="5"/>`;
  b += `<path d="${cardD}" transform="translate(${cx} ${(y0 + y1) / 2}) scale(0.95 0.965) translate(${-cx} ${-(y0 + y1) / 2})" fill="none" stroke="url(#c4b2)" stroke-width="2" opacity="0.8"/>`;
  if (icon) b += `<image href="${icon}" x="${cx - 26}" y="${y0 + 58}" width="52" height="52" preserveAspectRatio="xMidYMid meet"/>`;
  // geral, posição e chuteira
  const ovr = Math.round((p.donos ?? p.rating) * 10);
  b += text(String(ovr), x0 + 88, y0 + 204, { font: F.popBold, size: 84, anchor: 'middle', fill: '#FFFFFF' });
  b += text(up(p.pos), x0 + 88, y0 + 262, { font: F.popBold, size: 38, anchor: 'middle', fill: '#FFFFFF' });
  const boot = (bx: number, by: number, sc: number) => `<g transform="translate(${bx} ${by}) scale(${sc})"><path d="M-34 8 Q-36 -4 -26 -8 L-6 -14 Q4 -26 14 -22 L22 -12 Q34 -6 34 4 L34 10 Q34 14 28 14 H-30 Q-34 14 -34 8 Z" fill="#FFFFFF"/><path d="M-4 -12 L4 -4 M4 -16 L12 -8" stroke="${deep}" stroke-width="2.5"/>${[-24, -10, 6, 20].map((x) => `<rect x="${x}" y="14" width="6" height="6" rx="1.5" fill="#FFFFFF"/>`).join('')}</g>`;
  b += boot(x0 + 88, y0 + 316, 0.8);
  // escudo grande
  b += crest(p.crest, p.club, cx + 36, y0 + 294, 300);
  // nome em faixa inclinada
  const nm = up(p.name), ny0 = y0 + 474;
  b += `<path d="M${x0 + 34} ${ny0} H${x1 - 14} L${x1 - 34} ${ny0 + 76} H${x0 + 14} Z" fill="${uel ? '#2A1408' : '#24126E'}" opacity="0.92"/><rect x="${x0 + 14}" y="${ny0 + 76}" width="${x1 - x0 - 48}" height="3" fill="url(#c4b2)"/>`;
  b += sk(cx, ny0 + 54, text(nm, 0, 0, { font: F.popBold, size: Math.min(46, 400 / width(nm, F.popBold, 1)), anchor: 'middle', fill: '#FFFFFF' }), -8);
  // três colunas: gols, assistências e nota
  const sy0 = ny0 + 100, colW = (x1 - x0 - 60) / 3;
  const colX = (k: number) => x0 + 30 + colW * (k + 0.5);
  for (const k of [1, 2]) b += `<rect x="${x0 + 30 + colW * k - 1}" y="${sy0 + 12}" width="2" height="150" fill="#FFFFFF" opacity="0.35"/>`;
  b += trSoccerBall(colX(0), sy0 + 34, 20) + boot(colX(1), sy0 + 34, 0.72);
  b += `<path d="${(() => { let d = ''; for (let k = 0; k < 10; k++) { const a2 = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? 9 : 22; d += `${k ? 'L' : 'M'}${(colX(2) + Math.cos(a2) * rr).toFixed(1)} ${(sy0 + 34 + Math.sin(a2) * rr).toFixed(1)}`; } return d + 'Z'; })()}" fill="#FFFFFF"/>`;
  const lab = (k: number, t: string) => text(t, colX(k), sy0 + 92, { font: F.popBold, size: 28, anchor: 'middle', fill: '#FFFFFF' });
  b += lab(0, 'GOLS') + lab(1, 'ASSIST.') + lab(2, 'NOTA');
  b += text(String(p.goals), colX(0), sy0 + 162, { font: F.popBold, size: 64, anchor: 'middle', fill: '#FFFFFF' }) + text(String(p.assists), colX(1), sy0 + 162, { font: F.popBold, size: 64, anchor: 'middle', fill: '#FFFFFF' });
  const nt = p.rating.toFixed(1).replace('.', ','), pw = 124, px = colX(2) - pw / 2;
  b += `<defs><linearGradient id="c4nt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${uel ? '#FF9A3D' : '#B04BFF'}"/><stop offset="1" stop-color="${uel ? '#E0560A' : '#6A2BE0'}"/></linearGradient></defs>`;
  b += `<path d="M${px + 12} ${sy0 + 106} H${px + pw} L${px + pw - 12} ${sy0 + 172} H${px} Z" fill="none" stroke="${A2}" stroke-width="10" opacity="0.45" filter="url(#c4gs)"/><path d="M${px + 12} ${sy0 + 106} H${px + pw} L${px + pw - 12} ${sy0 + 172} H${px} Z" fill="url(#c4nt)" stroke="${A3}" stroke-width="2"/>`;
  b += sk(colX(2), sy0 + 158, text(nt, 0, 0, { font: F.popBold, size: 50, anchor: 'middle', fill: '#FFFFFF' }), -6);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WW}" height="${HH}" viewBox="0 0 ${WW} ${HH}">${b}</svg>`;
}
/* ---------- Craque da Rodada v6: card centralizado sobre a bola estrelada gigante, título numa linha (segue a referência) ---------- */
function craqueCardCenterArt(s: Extract<ArtSpec, { kind: 'destaque' }>, uel: boolean): string {
  const WW = 1080, HH = 1182, cx = WW / 2, p = s.player;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const A = uel ? '#FF7A1A' : '#9B4DFF', A2 = uel ? '#FFB347' : '#D36BFF', A3 = uel ? '#FFD2A6' : '#C9A8FF';
  const deep = uel ? '#0B0705' : '#040A38';
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const sk = (x: number, y: number, inner: string, k = -10) => `<g transform="translate(${x} ${y}) skewX(${k})">${inner}</g>`;
  let b = `<defs>
    <linearGradient id="c6v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${deep}" stop-opacity="0.75"/><stop offset="0.45" stop-color="${uel ? '#1A0D06' : '#0A1E8A'}" stop-opacity="0.45"/><stop offset="0.78" stop-color="${deep}" stop-opacity="0.55"/><stop offset="1" stop-color="${deep}" stop-opacity="0.9"/></linearGradient>
    <linearGradient id="c6sw" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${uel ? '#FFB36B' : '#8FC4FF'}" stop-opacity="0.9"/><stop offset="1" stop-color="${uel ? '#FF6A13' : '#3D5BFF'}" stop-opacity="0.1"/></linearGradient>
    <linearGradient id="c6si" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="0.5" stop-color="#DCE3F5"/><stop offset="0.62" stop-color="#9AA6C4"/><stop offset="1" stop-color="#F2F5FF"/></linearGradient>
    <linearGradient id="c6cf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#2A160A' : '#16248E'}"/><stop offset="0.6" stop-color="${uel ? '#1A0D06' : '#0E1470'}"/><stop offset="1" stop-color="${uel ? '#2A1408' : '#1A1080'}"/></linearGradient>
    <linearGradient id="c6bd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${uel ? '#FFD2A6' : '#7FE0FF'}"/><stop offset="0.4" stop-color="${A}"/><stop offset="1" stop-color="${uel ? '#FF5A0A' : '#FF4BD8'}"/></linearGradient>
    <linearGradient id="c6nb" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${uel ? '#C9500A' : '#5A22C8'}"/><stop offset="0.5" stop-color="${uel ? '#FF8A3D' : '#8E3CF0'}"/><stop offset="1" stop-color="${uel ? '#C9500A' : '#5A22C8'}"/></linearGradient>
    <linearGradient id="c6pt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1E7A34" stop-opacity="0"/><stop offset="0.35" stop-color="#1E6A30" stop-opacity="0.75"/><stop offset="1" stop-color="#0A2A12" stop-opacity="0.95"/></linearGradient>
    <radialGradient id="c6h" cx="0.5" cy="0.5" r="0.5"><stop offset="0.55" stop-color="${uel ? '#FF7A1A' : '#3D7BFF'}" stop-opacity="0"/><stop offset="0.9" stop-color="${uel ? '#FF9A4D' : '#6FB2FF'}" stop-opacity="0.55"/><stop offset="1" stop-color="${uel ? '#FF9A4D' : '#6FB2FF'}" stop-opacity="0"/></radialGradient>
    <linearGradient id="c6gd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE9A0"/><stop offset="1" stop-color="#E8A81E"/></linearGradient>
    <filter id="c6gl" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter>
    <filter id="c6gs" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3"/></filter></defs>`;
  if (!uel) { const ph = brandAsset('ucl-bg1.jpg', 'image/jpeg'); b += `<rect width="${WW}" height="${HH}" fill="${deep}"/>` + (ph ? `<image href="${ph}" x="0" y="0" width="${WW}" height="${HH}" preserveAspectRatio="xMidYMid slice"/>` : ''); }
  else b += uefaBackdrop(true, 'c6b', { w: WW, h: HH, frame: false });
  b += `<rect width="${WW}" height="${HH}" fill="url(#c6v)"/>`;
  // gramado embaixo e refletores nas laterais
  b += `<rect x="0" y="${HH - 230}" width="${WW}" height="230" fill="url(#c6pt)"/><ellipse cx="${cx}" cy="${HH - 150}" rx="520" ry="50" fill="${uel ? '#FF9A4D' : '#6FB2FF'}" opacity="0.25" filter="url(#c6gl)"/>`;
  for (const sg of [-1, 1]) for (let k = 0; k < 4; k++) { const x = sg < 0 ? 20 + k * 26 : WW - 20 - k * 26, y = 410 + k * 8; b += `<circle cx="${x}" cy="${y}" r="14" fill="${uel ? '#FF9A4D' : '#7FB8FF'}" opacity="0.5" filter="url(#c6gl)"/><circle cx="${x}" cy="${y}" r="4.5" fill="#FFFFFF"/>`; }
  // gomos da bola estrelada no alto
  const petal = (x: number, y: number, r: number, rot: number, op: number) => {
    const P = (a: number, k: number) => `${(x + Math.cos(a + rot) * r * k).toFixed(1)} ${(y + Math.sin(a + rot) * r * k).toFixed(1)}`;
    const d = `M${P(0, 1)} Q${P(0.55, 0.55)} ${P(0.95, 0.9)} Q${P(0.62, 0.3)} ${P(-0.95, 0.9)} Q${P(-0.55, 0.55)} ${P(0, 1)} Z`;
    return `<path d="${d}" fill="url(#c6sw)" opacity="${op}"/><path d="${d}" fill="none" stroke="${uel ? '#FFC27A' : '#A9CCFF'}" stroke-width="2.5" opacity="${Math.min(1, op + 0.25)}"/>`;
  };
  b += petal(120, -40, 300, 1.2, 0.4) + petal(WW - 110, -50, 320, 1.95, 0.45);
  // bola estrelada gigante atrás do card
  const br = 380, by = 650;
  b += `<circle cx="${cx}" cy="${by}" r="${br + 30}" fill="url(#c6h)"/>`;
  if (icon && !uel) b += `<image href="${icon}" x="${cx - br}" y="${by - br}" width="${br * 2}" height="${br * 2}" preserveAspectRatio="xMidYMid meet" opacity="0.8"/>`;
  else if (uel) b += `<circle cx="${cx}" cy="${by}" r="${br}" fill="none" stroke="#FF9A4D" stroke-width="4" opacity="0.5"/><circle cx="${cx}" cy="${by}" r="${br - 40}" fill="none" stroke="#FF9A4D" stroke-width="1.5" opacity="0.35"/>`;
  // logo, coroa e título numa linha
  if (logo) b += `<image href="${logo}" x="${cx - 70}" y="12" width="140" height="124" preserveAspectRatio="xMidYMid meet"/>`;
  else if (icon) b += `<image href="${icon}" x="${cx - 50}" y="12" width="100" height="100" preserveAspectRatio="xMidYMid meet"/>` + text('EUROPA LEAGUE', cx, 134, { font: F.popBold, size: 22, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
  b += `<g transform="translate(${cx} 178)" fill="none" stroke="url(#c6gd)" stroke-width="5" stroke-linejoin="round"><path d="M-40 14 L-46 -22 L-22 -4 L0 -30 L22 -4 L46 -22 L40 14 Z"/><path d="M-40 26 H40"/></g>`;
  const ln = (x1: number, x2: number, y: number) => `<defs><linearGradient id="c6l${x1}" x1="${x1 < cx ? 0 : 1}" y1="0" x2="${x1 < cx ? 1 : 0}" y2="0"><stop offset="0" stop-color="${A}" stop-opacity="0"/><stop offset="1" stop-color="${A2}"/></linearGradient></defs><rect x="${Math.min(x1, x2)}" y="${y}" width="${Math.abs(x2 - x1)}" height="4" rx="2" fill="url(#c6l${x1})"/>`;
  b += ln(250, 470, 186) + ln(830, 610, 186);
  const big = 92, small = 64, tA = 'CRAQUE', tB = 'DA', tC = 'RODADA', gp = 18;
  const wA = width(tA, F.popBold, big), wB = width(tB, F.popBold, small), wC = width(tC, F.popBold, big), tot = wA + gp + wB + gp + wC;
  let tx = -tot / 2;
  let tt = text(tA, tx, 0, { font: F.popBold, size: big, fill: 'url(#c6si)' }); tx += wA + gp;
  tt += text(tB, tx, 0, { font: F.popBold, size: small, fill: 'url(#c6si)' }); tx += wB + gp;
  tt += text(tC, tx, 0, { font: F.popBold, size: big, fill: 'url(#c6si)' });
  b += `<g transform="translate(${cx} 300) skewX(-10)"><g transform="translate(3 4)" opacity="0.5">${tt.replace(/url\(#c6si\)/g, '#0A0F30')}</g>${tt}</g>`;
  b += ln(170, 380, 318) + ln(910, 700, 318);
  // card
  const x0 = 286, x1 = 794, y0 = 318, y1 = 1090, ccx = (x0 + x1) / 2;
  const cardD = `M${x0 + 24} ${y0 + 44} H${ccx - 70} Q${ccx - 34} ${y0 + 44} ${ccx - 18} ${y0 + 16} L${ccx} ${y0} L${ccx + 18} ${y0 + 16} Q${ccx + 34} ${y0 + 44} ${ccx + 70} ${y0 + 44} H${x1 - 24} L${x1} ${y0 + 80} V${y0 + 150} L${x1 + 14} ${y0 + 166} V${y0 + 560} L${x1} ${y0 + 576} V${y1 - 150} Q${x1} ${y1 - 110} ${ccx + 84} ${y1 - 56} L${ccx} ${y1} L${ccx - 84} ${y1 - 56} Q${x0} ${y1 - 110} ${x0} ${y1 - 150} V${y0 + 576} L${x0 - 14} ${y0 + 560} V${y0 + 166} L${x0} ${y0 + 150} V${y0 + 80} Z`;
  b += `<path d="${cardD}" fill="none" stroke="${A}" stroke-width="20" opacity="0.6" filter="url(#c6gl)"/><path d="${cardD}" fill="url(#c6cf)"/>`;
  b += `<defs><clipPath id="c6cc"><path d="${cardD}"/></clipPath></defs><g clip-path="url(#c6cc)">${petal(x1 + 20, y0 + 120, 260, 2.4, 0.35)}`;
  for (const [yy, op, w] of [[600, 0.5, 22], [640, 0.35, 10], [680, 0.45, 6]] as Array<[number, number, number]>) b += `<path d="M${x0 - 20} ${yy + 110} L${x1 + 20} ${yy - 70}" stroke="${yy === 640 ? A2 : A}" stroke-width="${w}" opacity="${op}" filter="url(#c6gs)"/>`;
  b += `</g><path d="${cardD}" fill="none" stroke="url(#c6bd)" stroke-width="6"/>`;
  b += `<path d="${cardD}" transform="translate(${ccx} ${(y0 + y1) / 2}) scale(0.945 0.962) translate(${-ccx} ${-(y0 + y1) / 2})" fill="none" stroke="url(#c6bd)" stroke-width="2" opacity="0.85"/>`;
  if (icon) b += `<image href="${icon}" x="${ccx - 30}" y="${y0 + 56}" width="60" height="60" preserveAspectRatio="xMidYMid meet"/>`;
  const boot = (bx: number, byy: number, sc: number) => `<g transform="translate(${bx} ${byy}) scale(${sc})"><path d="M-34 8 Q-36 -4 -26 -8 L-6 -14 Q4 -26 14 -22 L22 -12 Q34 -6 34 4 L34 10 Q34 14 28 14 H-30 Q-34 14 -34 8 Z" fill="#FFFFFF"/><path d="M-4 -12 L4 -4 M4 -16 L12 -8" stroke="${deep}" stroke-width="2.5"/>${[-24, -10, 6, 20].map((x) => `<rect x="${x}" y="14" width="6" height="6" rx="1.5" fill="#FFFFFF"/>`).join('')}</g>`;
  const ovr = Math.round((p.donos ?? p.rating) * 10);
  b += text(String(ovr), x0 + 92, y0 + 196, { font: F.popBold, size: 80, anchor: 'middle', fill: '#FFFFFF' });
  b += text(up(p.pos), x0 + 92, y0 + 244, { font: F.popMed, size: 36, anchor: 'middle', fill: '#FFFFFF' });
  b += boot(x0 + 92, y0 + 284, 0.75);
  b += crest(p.crest, p.club, ccx + 24, y0 + 258, 264);
  // nome em faixa roxa
  const nm = up(p.name), ny = y0 + 404, nx0 = x0 + 34, nx1 = x1 - 34;
  b += `<rect x="${nx0}" y="${ny}" width="${nx1 - nx0}" height="68" rx="16" fill="none" stroke="${A2}" stroke-width="10" opacity="0.45" filter="url(#c6gs)"/><rect x="${nx0}" y="${ny}" width="${nx1 - nx0}" height="68" rx="16" fill="url(#c6nb)" stroke="${A3}" stroke-width="2"/>`;
  b += sk(ccx, ny + 48, text(nm, 0, 0, { font: F.popBold, size: Math.min(40, (nx1 - nx0 - 40) / width(nm, F.popBold, 1)), anchor: 'middle', fill: '#FFFFFF' }), -8);
  // estatísticas em 3 colunas
  const sy0 = ny + 96, colX = [x0 + 100, ccx, x1 - 100];
  for (const x of [(colX[0]! + colX[1]!) / 2, (colX[1]! + colX[2]!) / 2]) b += `<rect x="${x - 1}" y="${sy0 + 6}" width="2" height="144" fill="${uel ? '#FF9A4D' : '#6FA8FF'}" opacity="0.6"/>`;
  b += trSoccerBall(colX[0]!, sy0 + 26, 18) + boot(colX[1]!, sy0 + 28, 0.66);
  { let d = ''; for (let k = 0; k < 10; k++) { const a2 = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? 8 : 20; d += `${k ? 'L' : 'M'}${(colX[2]! + Math.cos(a2) * rr).toFixed(1)} ${(sy0 + 26 + Math.sin(a2) * rr).toFixed(1)}`; } b += `<path d="${d}Z" fill="#FFFFFF"/>`; }
  ['GOLS', 'ASSIST.', 'NOTA'].forEach((l, k) => { b += text(l, colX[k]!, sy0 + 76, { font: F.popMed, size: 26, anchor: 'middle', fill: '#FFFFFF' }); });
  b += text(String(p.goals), colX[0]!, sy0 + 146, { font: F.popBold, size: 62, anchor: 'middle', fill: '#FFFFFF' }) + text(String(p.assists), colX[1]!, sy0 + 146, { font: F.popBold, size: 62, anchor: 'middle', fill: '#FFFFFF' });
  const pw = 128, px = colX[2]! - pw / 2, py = sy0 + 92;
  b += `<rect x="${px}" y="${py}" width="${pw}" height="66" rx="16" fill="none" stroke="${A2}" stroke-width="10" opacity="0.5" filter="url(#c6gs)"/><rect x="${px}" y="${py}" width="${pw}" height="66" rx="16" fill="url(#c6nb)" stroke="${A3}" stroke-width="2.5"/>`;
  b += sk(colX[2]!, py + 50, text(p.rating.toFixed(1).replace('.', ','), 0, 0, { font: F.popBold, size: 48, anchor: 'middle', fill: '#FFFFFF' }), -8);
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WW}" height="${HH}" viewBox="0 0 ${WW} ${HH}">${b}</svg>`;
}
function destaqueUefaArt(s: Extract<ArtSpec, { kind: 'destaque' }>, uel: boolean, comp: string): string {
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const gold = '#FFD23F';
  const card = uel ? '#141414' : '#0B1A6B';
  const edge = uel ? '#FF6A13' : '#3E8BFF';
  const ink2 = uel ? '#C9C9C9' : '#C9D6FF';
  const p = s.player, cx = W / 2;
  let b = uefaBg(uel, 'dsg');
  const kw = width(up(s.kicker), F.black, 26, 0.16) + 48;
  b += `<rect x="${cx - kw / 2}" y="54" width="${kw}" height="46" rx="${uel ? 0 : 23}" fill="${gold}"/>`;
  b += text(up(s.kicker), cx, 86, { font: F.black, size: 26, anchor: 'middle', fill: '#3A2A00', tracking: 0.16 });
  b += text(up(comp), cx, 134, { font: F.black, size: 24, anchor: 'middle', fill: '#FFFFFF', tracking: 0.2, opacity: 0.85 });
  // cartão do jogador
  const cy0 = 168, ch = 890;
  b += `<rect x="110" y="${cy0}" width="${W - 220}" height="${ch}" rx="${uel ? 0 : 40}" fill="${card}" stroke="${edge}" stroke-width="4"/>`;
  b += `<circle cx="${cx}" cy="${cy0 + 230}" r="170" fill="#FFFFFF"/>` + crest(p.crest, p.club, cx, cy0 + 230, 230);
  b += `<circle cx="${cx + 130}" cy="${cy0 + 100}" r="40" fill="${gold}" stroke="#FFFFFF" stroke-width="4"/>` + smallStar(cx + 130, cy0 + 100, 24, '#3A2A00');
  b += text(up(p.name), cx, cy0 + 480, { font: F.black, size: 76, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - 300 });
  b += text(`${p.pos} · ${p.club}${p.coach ? ` · ${p.coach}` : ''}`, cx, cy0 + 530, { font: F.bold, size: 28, anchor: 'middle', fill: ink2, maxWidth: W - 300 });
  // placar
  const m = s.match;
  b += `<rect x="190" y="${cy0 + 566}" width="${W - 380}" height="86" rx="${uel ? 0 : 18}" fill="#000000" fill-opacity="0.3"/>`;
  b += crest(m.homeCrest, m.home, 250, cy0 + 609, 54) + crest(m.awayCrest, m.away, W - 250, cy0 + 609, 54);
  b += text(up(m.home), 296, cy0 + 618, { font: F.bold, size: 24, fill: '#FFFFFF', maxWidth: 200 });
  b += text(up(m.away), W - 296, cy0 + 618, { font: F.bold, size: 24, anchor: 'end', fill: '#FFFFFF', maxWidth: 200 });
  b += text(m.score.replace('x', ' × ').replace('×', ' × ').replace(/\s+/g, ' '), cx, cy0 + 624, { font: F.black, size: 44, anchor: 'middle', fill: gold });
  // números
  const tiles: Array<[string, string]> = [[String(p.rating), 'NOTA'], [String(p.goals), p.goals === 1 ? 'GOL' : 'GOLS'], [String(p.assists), 'ASSIST.'], [`${p.minutes}'`, 'MINUTOS']];
  const tw = (W - 300 - 3 * 16) / 4;
  tiles.forEach(([v, l], i) => {
    const x = 150 + i * (tw + 16);
    b += `<rect x="${x}" y="${cy0 + 684}" width="${tw}" height="126" rx="${uel ? 0 : 16}" fill="${i === 0 ? gold : '#FFFFFF'}" fill-opacity="${i === 0 ? 1 : 0.08}" stroke="${i === 0 ? gold : edge}" stroke-opacity="0.6" stroke-width="2"/>`;
    b += text(v, x + tw / 2, cy0 + 762, { font: F.black, size: 54, anchor: 'middle', fill: i === 0 ? '#3A2A00' : '#FFFFFF' });
    b += text(l, x + tw / 2, cy0 + 794, { font: F.bold, size: 18, anchor: 'middle', fill: i === 0 ? '#3A2A00' : ink2, tracking: 0.14 });
  });
  if (p.mom) b += text('CRAQUE DO JOGO', cx, cy0 + 850, { font: F.black, size: 22, anchor: 'middle', fill: gold, tracking: 0.18 });
  if (s.line) b += text(s.line, cx, cy0 + ch + 60, { font: F.bold, size: 28, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - 140 });
  b += text(up(s.footer), 58, H - 30, { font: F.bold, size: 18, fill: '#FFFFFF', tracking: 0.1, opacity: 0.7, maxWidth: 640 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 58, H - 30, { font: F.bold, size: 18, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.7 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Gênio Tático: emblema (escudo + cavalo do xadrez), desbloqueio e mural ---------- */
const GENIO_COL = ['#5B6478', '#B87333', '#AEB6C2', '#D4AF37', '#3E8BFF', '#9B5CFF', '#FF4D6D'];
function genioEmblem(cx: number, cy: number, size: number, tier: number): string {
  const k = size / 100;
  const col = GENIO_COL[Math.max(0, Math.min(6, tier))]!;
  const locked = tier <= 0;
  const T = (d: string) => `<path transform="translate(${cx - 50 * k} ${cy - 50 * k}) scale(${k})" d="${d}"`;
  let g = '';
  g += T('M50 4 L88 16 L88 52 C88 76 70 90 50 98 C30 90 12 76 12 52 L12 16 Z') + ` fill="${locked ? '#2A3144' : col}" stroke="#FFFFFF" stroke-opacity="${locked ? 0.25 : 0.9}" stroke-width="3"/>`;
  g += T('M50 12 L80 21 L80 52 C80 71 66 82 50 89 C34 82 20 71 20 52 L20 21 Z') + ` fill="#000000" fill-opacity="${locked ? 0.25 : 0.22}"/>`;
  g += T('M33 78 L67 78 L67 72 L62 69 L60 57 C67 50 70 43 67 34 C63 23 53 17 41 19 L38 13 L34 20 C28 24 25 31 25 38 L21 45 C19 49 23 53 27 51 L36 47 C37 53 34 58 31 63 L33 70 Z') + ` fill="${locked ? '#5B6478' : '#FFFFFF'}"/>`;
  g += `<circle cx="${cx - 7 * k}" cy="${cy - 18 * k}" r="${2.6 * k}" fill="${locked ? '#2A3144' : col}"/>`;
  // crina (cortes no dorso) e base do peão de xadrez
  for (const [x1, y1, x2, y2] of [[58, 22, 52, 30], [63, 30, 56, 37], [66, 40, 59, 45], [65, 50, 59, 54]] as const)
    g += T(`M${x1} ${y1} L${x2} ${y2}`) + ` stroke="${locked ? '#2A3144' : col}" stroke-width="3" stroke-linecap="round"/>`;
  g += T('M33 74 H67 V84 H33 Z') + ` fill="${locked ? '#5B6478' : '#FFFFFF'}"/>`;
  // marcas do nível: 1–3 pontos (base), 1–3 estrelas (pro, classe mundial, lendário)
  const marks = tier >= 4 ? tier - 3 : tier;
  for (let i = 0; i < marks; i++) {
    const mx = cx + (i - (marks - 1) / 2) * 9 * k, my = cy + 29 * k;
    if (tier >= 4) {
      let pts = '';
      // (marcas ficam sobre a base branca do cavalo, na cor do nível)
      for (let j = 0; j < 10; j++) { const a = -Math.PI / 2 + (j * Math.PI) / 5, rr = j % 2 ? 1.8 * k : 4.2 * k; pts += `${(mx + rr * Math.cos(a)).toFixed(1)},${(my + rr * Math.sin(a)).toFixed(1)} `; }
      g += `<polygon points="${pts}" fill="${locked ? '#2A3144' : col}"/>`;
    } else g += `<circle cx="${mx}" cy="${my}" r="${2.4 * k}" fill="${locked ? '#2A3144' : col}"/>`;
  }
  return g;
}

function genioBg(uel: boolean, id: string): string {
  let b = uefaBackdrop(uel, id);
  // tabuleiro de xadrez discreto no fundo
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if ((r + c) % 2 === 0) b += `<rect x="${W / 2 - 400 + c * 100}" y="${H - 520 + r * 100}" width="100" height="100" fill="#FFFFFF" opacity="0.025"/>`;
  return b;
}

function genioUnlockArt(s: Extract<ArtSpec, { kind: 'genio_unlock' }>): string {
  const uel = s.style === 'uel';
  const cx = W / 2;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const col = GENIO_COL[s.tier]!;
  const ink2 = uel ? '#C9C9C9' : '#C9D6FF';
  let b = genioBg(uel, 'gug');
  b += `<circle cx="${cx}" cy="470" r="250" fill="${col}" opacity="0.18"/><circle cx="${cx}" cy="470" r="190" fill="${col}" opacity="0.14"/>`;
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; if (Math.sin(a) > 0.35) continue; b += `<line x1="${cx + Math.cos(a) * 210}" y1="${470 + Math.sin(a) * 210}" x2="${cx + Math.cos(a) * 290}" y2="${470 + Math.sin(a) * 290}" stroke="${col}" stroke-width="6" stroke-linecap="round" opacity="0.5"/>`; }
  b += text('GÊNIO TÁTICO', cx, 104, { font: F.black, size: 40, anchor: 'middle', fill: '#FFFFFF', tracking: 0.2 });
  b += `<rect x="${cx - 190}" y="128" width="380" height="46" rx="23" fill="#2FCB45"/>`;
  b += text('SELO DESBLOQUEADO', cx, 160, { font: F.black, size: 24, anchor: 'middle', fill: '#0B1F10', tracking: 0.14 });
  b += genioEmblem(cx, 470, 330, s.tier);
  b += text(up(s.tierName), cx, 720, { font: F.black, size: 58, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - 100 });
  const rw = width(up(s.rarity), F.black, 24, 0.14) + 44;
  b += `<rect x="${cx - rw / 2}" y="744" width="${rw}" height="42" rx="21" fill="${col}"/>`;
  b += text(up(s.rarity), cx, 774, { font: F.black, size: 24, anchor: 'middle', fill: '#FFFFFF', tracking: 0.14 });
  b += text(s.holders === 1 ? 'Só ele tem este selo na liga' : `${s.holders} técnicos da liga têm este selo`, cx, 822, { font: F.body, size: 24, anchor: 'middle', fill: ink2 });
  // técnico + clube
  b += `<rect x="90" y="862" width="${W - 180}" height="150" rx="${uel ? 0 : 20}" fill="${uel ? '#1C1C1E' : '#0A1E5E'}" stroke="${col}" stroke-width="3"/>`;
  b += `<circle cx="180" cy="937" r="52" fill="#FFFFFF"/>` + crest(s.club.crest, s.club.name, 180, 937, 78);
  b += text(s.coach ?? s.club.name, 256, 925, { font: F.black, size: 40, fill: '#FFFFFF', maxWidth: 520 });
  b += text(`${s.club.name} · ${s.record}`, 256, 966, { font: F.bold, size: 24, fill: ink2, maxWidth: 520 });
  b += text(String(s.pts), W - 130, 945, { font: F.black, size: 64, anchor: 'middle', fill: '#FFD23F' });
  b += text('PONTOS', W - 130, 980, { font: F.bold, size: 18, anchor: 'middle', fill: ink2, tracking: 0.14 });
  if (s.others.length) {
    b += text('TAMBÉM SUBIRAM DE NÍVEL', cx, 1062, { font: F.bold, size: 20, anchor: 'middle', fill: ink2, tracking: 0.16 });
    s.others.slice(0, 3).forEach((o, i) => (b += text(o, cx, 1100 + i * 36, { font: F.bold, size: 26, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - 160 })));
  }
  b += text(up(s.footer), 58, H - 40, { font: F.bold, size: 20, fill: '#FFFFFF', tracking: 0.12, opacity: 0.7, maxWidth: 560 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 58, H - 40, { font: F.bold, size: 20, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.7 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

function genioMuralArt(s: Extract<ArtSpec, { kind: 'genio_mural' }>): string {
  const uel = s.style === 'uel';
  const cx = W / 2;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const acc = uel ? '#FF6A13' : '#3E8BFF';
  const ink2 = uel ? '#C9C9C9' : '#C9D6FF';
  let b = genioBg(uel, 'gmg');
  b += genioEmblem(cx, 76, 92, 6);
  b += text('GÊNIO TÁTICO', cx, 176, { font: F.black, size: 66, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
  const kw = width(up(s.comp), F.black, 24, 0.16) + 44;
  b += `<rect x="${cx - kw / 2}" y="194" width="${kw}" height="40" rx="${uel ? 0 : 20}" fill="${uel ? '#FF6A13' : '#FFFFFF'}"/>`;
  b += text(up(s.comp), cx, 222, { font: F.black, size: 24, anchor: 'middle', fill: uel ? '#111111' : '#0B1A5C', tracking: 0.16 });
  b += text(`Selos da pré-temporada${s.date ? ` · ${s.date.toLowerCase()}` : ''} · pontos nos amistosos`, cx, 264, { font: F.body, size: 21, anchor: 'middle', fill: ink2 });
  const rows = s.rows.slice(0, 10);
  const top = 290, bottom = H - 100, gap = 8;
  const rh = Math.floor((bottom - top - gap * (Math.max(rows.length, 1) - 1)) / Math.max(rows.length, 1));
  rows.forEach((r, i) => {
    const y = top + i * (rh + gap), mid = y + rh / 2;
    b += `<rect x="40" y="${y}" width="${W - 80}" height="${rh}" rx="${uel ? 0 : 12}" fill="${uel ? '#1C1C1E' : '#0A1E5E'}" stroke="${r.tier ? GENIO_COL[r.tier] : acc}" stroke-opacity="${r.tier ? 0.9 : 0.3}" stroke-width="2"/>`;
    b += text(String(i + 1), 80, mid + 14, { font: F.black, size: 40, anchor: 'middle', fill: '#FFFFFF' });
    const cs = Math.min(58, rh * 0.66);
    b += `<circle cx="${130 + cs / 2}" cy="${mid}" r="${cs / 2 + 3}" fill="#FFFFFF"/>` + crest(r.club.crest, r.club.name, 130 + cs / 2, mid, cs * 0.78);
    const nx = 130 + cs + 18;
    b += text(up(r.club.name), nx, mid - 4, { font: F.bold, size: Math.min(28, rh * 0.32), fill: '#FFFFFF', maxWidth: 330 });
    b += text(r.coach ?? '', nx, mid + Math.min(24, rh * 0.28), { font: F.body, size: Math.min(18, rh * 0.21), fill: ink2, maxWidth: 330 });
    b += genioEmblem(W - 420, mid, rh * 0.86, r.tier);
    b += text(r.tierShort ? up(r.tierShort) : 'SEM SELO', W - 380, mid - 2, { font: F.black, size: Math.min(20, rh * 0.24), fill: r.tier ? '#FFFFFF' : ink2, maxWidth: 210 });
    b += text(r.rarity ? r.rarity : r.next ? `${r.next}` : '', W - 380, mid + Math.min(22, rh * 0.26), { font: F.bold, size: Math.min(16, rh * 0.19), fill: r.tier ? GENIO_COL[r.tier]! : ink2, maxWidth: 210 });
    b += text(String(r.pts), W - 72, mid + 4, { font: F.black, size: Math.min(40, rh * 0.46), anchor: 'end', fill: '#FFD23F' });
    b += text('PTS', W - 72, mid + Math.min(26, rh * 0.3), { font: F.bold, size: 14, anchor: 'end', fill: ink2, tracking: 0.14 });
  });
  b += text(up(s.footer), 58, H - 40, { font: F.bold, size: 20, fill: '#FFFFFF', tracking: 0.12, opacity: 0.7, maxWidth: 560 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 58, H - 40, { font: F.bold, size: 20, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.7 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Quem vai brilhar: um craque por clube, em cartões (2 colunas) ---------- */
function brilharArt(s: Extract<ArtSpec, { kind: 'brilhar' }>): string {
  const uel = s.style === 'uel';
  const cx = W / 2;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const acc = uel ? '#FF6A13' : '#3E8BFF';
  const gold = '#FFD23F';
  const ink2 = uel ? '#C9C9C9' : '#C9D6FF';
  let b = '';
  b += uefaBackdrop(uel, 'blb');
  // brilho / estrela no topo
  const star = (x: number, y: number, r: number, f: string, op = 1) => {
    let pts = '';
    for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? r * 0.42 : r; pts += `${(x + rr * Math.cos(a)).toFixed(1)},${(y + rr * Math.sin(a)).toFixed(1)} `; }
    return `<polygon points="${pts}" fill="${f}" opacity="${op}"/>`;
  };
  b += star(cx, 72, 40, gold) + star(cx - 92, 58, 14, '#FFFFFF', 0.85) + star(cx + 96, 84, 11, '#FFFFFF', 0.7) + star(cx + 70, 40, 8, gold, 0.9);
  b += text('QUEM VAI BRILHAR?', cx, 172, { font: F.black, size: 74, anchor: 'middle', fill: '#FFFFFF', tracking: 0.02, maxWidth: W - 80 });
  const kw = width(up(s.comp), F.black, 26, 0.16) + 48;
  b += `<rect x="${cx - kw / 2}" y="192" width="${kw}" height="42" rx="${uel ? 0 : 21}" fill="${uel ? '#FF6A13' : '#FFFFFF'}"/>`;
  b += text(up(s.comp), cx, 222, { font: F.black, size: 26, anchor: 'middle', fill: uel ? '#111111' : '#0E2775', tracking: 0.16 });
  const picks = s.picks.slice(0, 12);
  const cols = 2, rowsN = Math.ceil(picks.length / cols);
  const top = 262, bottom = H - 120, gapX = 20, gapY = 14;
  const cw = (W - 80 - gapX) / cols;
  const ch = Math.floor((bottom - top - gapY * (rowsN - 1)) / Math.max(rowsN, 1));
  picks.forEach((p, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = 40 + col * (cw + gapX), y = top + row * (ch + gapY), mid = y + ch / 2;
    b += `<rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="${uel ? 0 : 16}" fill="${uel ? '#1C1C1E' : '#0A1E5E'}" stroke="${acc}" stroke-opacity="0.55" stroke-width="2"/>`;
    const cs = Math.min(78, ch * 0.62);
    b += `<circle cx="${x + 22 + cs / 2}" cy="${mid}" r="${cs / 2 + 4}" fill="#FFFFFF"/>` + crest(p.club.crest, p.club.name, x + 22 + cs / 2, mid, cs * 0.8);
    const nx = x + 22 + cs + 18;
    const maxW = cw - (nx - x) - 76;
    b += text(up(p.player), nx, mid - 8, { font: F.black, size: Math.min(32, ch * 0.27), fill: '#FFFFFF', maxWidth: maxW });
    b += text(`${p.pos ? `${p.pos} · ` : ''}${p.club.name}`, nx, mid + Math.min(22, ch * 0.2), { font: F.bold, size: Math.min(19, ch * 0.17), fill: ink2, maxWidth: maxW });
    if (p.coach) b += text(p.coach, nx, mid + Math.min(46, ch * 0.4), { font: F.body, size: Math.min(16, ch * 0.14), fill: ink2, maxWidth: maxW, opacity: 0.85 });
    // nota
    const rx = x + cw - 44;
    b += `<circle cx="${rx}" cy="${mid}" r="28" fill="${gold}"/>`;
    b += text(String(p.rating), rx, mid + 10, { font: F.black, size: 28, anchor: 'middle', fill: '#3A2A00' });
    if (p.isNew) {
      b += `<rect x="${x + cw - 96}" y="${y + 8}" width="52" height="22" rx="${uel ? 0 : 11}" fill="#2FCB45"/>`;
      b += text('NOVO', x + cw - 70, y + 24, { font: F.black, size: 14, anchor: 'middle', fill: '#0B1F10', tracking: 0.08 });
    }
  });
  b += `<rect x="${cx - 260}" y="${H - 104}" width="520" height="46" rx="${uel ? 0 : 23}" fill="${gold}"/>`;
  b += text('VOTE NA ENQUETE DO GRUPO', cx, H - 72, { font: F.black, size: 24, anchor: 'middle', fill: '#3A2A00', tracking: 0.1 });
  b += text(up(s.footer), 58, H - 22, { font: F.bold, size: 18, fill: '#FFFFFF', tracking: 0.12, opacity: 0.7, maxWidth: 560 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 58, H - 22, { font: F.bold, size: 18, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.7 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Quem mais gastou: posição, escudo, clube, técnico, contratação mais cara, reforços e valor investido ---------- */
function gastosRankArt(s: Extract<ArtSpec, { kind: 'gastos_rank' }>): string {
  const uel = s.style === 'uel';
  const cx = W / 2;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const acc = uel ? '#FF6A13' : '#3E8BFF';
  const gold = '#FFD23F';
  const ink2 = uel ? '#C9C9C9' : '#C9D6FF';
  let b = '';
  b += uefaBackdrop(uel, 'grb');
  // moedas/cifrão estilizado no topo
  b += `<circle cx="${cx}" cy="70" r="38" fill="${gold}"/><circle cx="${cx}" cy="70" r="30" fill="none" stroke="#B8860B" stroke-width="3"/>`;
  b += text('$', cx, 88, { font: F.black, size: 48, anchor: 'middle', fill: '#6B4E00' });
  b += text('QUEM MAIS GASTOU', cx, 168, { font: F.black, size: 70, anchor: 'middle', fill: '#FFFFFF', tracking: 0.03, maxWidth: W - 80 });
  const kw = width(up(s.comp), F.black, 26, 0.16) + 48;
  b += `<rect x="${cx - kw / 2}" y="188" width="${kw}" height="42" rx="${uel ? 0 : 21}" fill="${uel ? '#FF6A13' : '#FFFFFF'}"/>`;
  b += text(up(s.comp), cx, 218, { font: F.black, size: 26, anchor: 'middle', fill: uel ? '#111111' : '#0E2775', tracking: 0.16 });
  b += text(`Janela de transferências${s.date ? ` · ${s.date.toLowerCase()}` : ''} · valores do jogo`, cx, 264, { font: F.body, size: 22, anchor: 'middle', fill: ink2 });
  const rows = s.rows.slice(0, 10);
  const top = 292, bottom = H - 96, gap = 8;
  const rh = Math.floor((bottom - top - gap * (Math.max(rows.length, 1) - 1)) / Math.max(rows.length, 1));
  rows.forEach((r, i) => {
    const y = top + i * (rh + gap), mid = y + rh / 2;
    const podium = r.rank <= 3;
    b += `<rect x="40" y="${y}" width="${W - 80}" height="${rh}" rx="${uel ? 0 : 12}" fill="${uel ? '#1C1C1E' : '#0A1E5E'}" ${podium ? `stroke="${['#FFD23F', '#D8DEE9', '#E39B5B'][r.rank - 1]}" stroke-width="3"` : `stroke="${acc}" stroke-opacity="0.35" stroke-width="2"`}/>`;
    b += text(String(r.rank), 92, mid + 20, { font: F.black, size: 56, anchor: 'middle', fill: podium ? ['#FFD23F', '#E6EAF0', '#F0A868'][r.rank - 1]! : '#FFFFFF' });
    const cs = Math.min(64, rh * 0.72);
    b += `<circle cx="${160 + cs / 2}" cy="${mid}" r="${cs / 2 + 4}" fill="#FFFFFF"/>` + crest(r.club.crest, r.club.name, 160 + cs / 2, mid, cs * 0.78);
    const nx = 160 + cs + 22;
    b += text(up(r.club.name), nx, mid - 4, { font: F.bold, size: Math.min(32, rh * 0.36), fill: '#FFFFFF', maxWidth: 420 });
    const sub = [r.coach, r.top ? `mais caro: ${r.top}` : null].filter(Boolean).join(' · ');
    b += text(sub, nx, mid + Math.min(26, rh * 0.3), { font: F.body, size: Math.min(19, rh * 0.23), fill: ink2, maxWidth: 440 });
    const bw = 230, bx = W - 64 - bw;
    b += text(r.totalTxt, W - 64, mid - 2, { font: F.black, size: Math.min(40, rh * 0.44), anchor: 'end', fill: gold });
    b += `<rect x="${bx}" y="${mid + 8}" width="${bw}" height="7" rx="3.5" fill="#FFFFFF" fill-opacity="0.12"/><rect x="${bx}" y="${mid + 8}" width="${(bw * Math.max(0.02, s.max ? r.total / s.max : 0)).toFixed(1)}" height="7" rx="3.5" fill="${gold}"/>`;
    b += text(`${r.arrivals} REFORÇOS${r.pending ? ' · INCLUI PENDENTES' : ''}`, W - 64, mid + Math.min(34, rh * 0.4), { font: F.bold, size: Math.min(14, rh * 0.17), anchor: 'end', fill: '#FFFFFF', tracking: 0.06, opacity: 0.75 });
  });
  b += text(up(s.footer), 58, H - 40, { font: F.bold, size: 20, fill: '#FFFFFF', tracking: 0.12, opacity: 0.75, maxWidth: 560 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 58, H - 40, { font: F.bold, size: 20, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.75 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Power Ranking da pré-temporada: posição, escudo, clube, técnico, destaque, mercado e nota ---------- */
function powerPreArt(s: Extract<ArtSpec, { kind: 'power_pre' }>): string {
  const uel = s.style === 'uel';
  const cx = W / 2;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const acc = uel ? '#FF6A13' : '#3E8BFF';
  const ink2 = uel ? '#C9C9C9' : '#C9D6FF';
  let b = '';
  b += uefaBackdrop(uel, 'ppb');
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (icon) b += `<image href="${icon}" x="${cx - 36}" y="34" width="72" height="72" preserveAspectRatio="xMidYMid meet"/>`;
  b += text('POWER RANKING', cx, 168, { font: F.black, size: 76, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
  const kw = width(up(s.comp), F.black, 26, 0.16) + 48;
  b += `<rect x="${cx - kw / 2}" y="188" width="${kw}" height="42" rx="${uel ? 0 : 21}" fill="${uel ? '#FF6A13' : '#FFFFFF'}"/>`;
  b += text(up(s.comp), cx, 218, { font: F.black, size: 26, anchor: 'middle', fill: uel ? '#111111' : '#0E2775', tracking: 0.16 });
  b += text(`Pré-temporada · elenco, destaques e mercado${s.date ? ` · ${s.date.toLowerCase()}` : ''}`, cx, 264, { font: F.body, size: 22, anchor: 'middle', fill: ink2 });
  const rows = s.rows.slice(0, 10);
  const top = 292, bottom = H - 96, gap = 8;
  const rh = Math.floor((bottom - top - gap * (rows.length - 1)) / Math.max(rows.length, 1));
  rows.forEach((r, i) => {
    const y = top + i * (rh + gap), mid = y + rh / 2;
    const podium = r.rank <= 3;
    b += `<rect x="40" y="${y}" width="${W - 80}" height="${rh}" rx="${uel ? 0 : 12}" fill="${uel ? '#1C1C1E' : '#0A1E5E'}" ${podium ? `stroke="${['#FFD23F', '#D8DEE9', '#E39B5B'][r.rank - 1]}" stroke-width="3"` : `stroke="${acc}" stroke-opacity="0.35" stroke-width="2"`}/>`;
    b += text(String(r.rank), 92, mid + 20, { font: F.black, size: 56, anchor: 'middle', fill: podium ? ['#FFD23F', '#E6EAF0', '#F0A868'][r.rank - 1]! : '#FFFFFF' });
    const cs = Math.min(64, rh * 0.72);
    b += `<circle cx="${160 + cs / 2}" cy="${mid}" r="${cs / 2 + 4}" fill="#FFFFFF"/>` + crest(r.club.crest, r.club.name, 160 + cs / 2, mid, cs * 0.78);
    const nx = 160 + cs + 22;
    b += text(up(r.club.name), nx, mid - 4, { font: F.bold, size: Math.min(32, rh * 0.36), fill: '#FFFFFF', maxWidth: 430 });
    const sub = [r.coach, r.star ? `${r.star.name} ${r.star.rating}` : null].filter(Boolean).join(' · ');
    b += text(sub, nx, mid + Math.min(26, rh * 0.3), { font: F.body, size: Math.min(20, rh * 0.24), fill: ink2, maxWidth: 440 });
    b += text(`${r.arrivals} REF.`, W - 250, mid - 4, { font: F.bold, size: Math.min(20, rh * 0.24), anchor: 'end', fill: '#FFFFFF', tracking: 0.06 });
    b += text(r.spent === '0' ? 'SEM GASTOS' : r.spent, W - 250, mid + Math.min(24, rh * 0.28), { font: F.bold, size: Math.min(20, rh * 0.24), anchor: 'end', fill: uel ? '#FF8A3D' : '#7FB2FF', tracking: 0.04 });
    const bw = 150, bx = W - 64 - bw;
    b += `<rect x="${bx}" y="${mid + 14}" width="${bw}" height="8" rx="4" fill="#FFFFFF" fill-opacity="0.12"/><rect x="${bx}" y="${mid + 14}" width="${(bw * Math.max(2, r.score)) / 100}" height="8" rx="4" fill="${acc}"/>`;
    b += text(String(r.score), W - 64, mid + 4, { font: F.black, size: Math.min(44, rh * 0.5), anchor: 'end', fill: '#FFFFFF' });
  });
  b += text(up(s.footer), 58, H - 40, { font: F.bold, size: 20, fill: '#FFFFFF', tracking: 0.12, opacity: 0.75, maxWidth: 560 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 58, H - 40, { font: F.bold, size: 20, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.75 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Reforços do clube: escudo, técnico, números do mercado e a lista de quem chegou ---------- */
function reforcosClubeArt(s: Extract<ArtSpec, { kind: 'reforcos_clube' }>): string {
  const uel = s.style === 'uel';
  const cx = W / 2;
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const acc = uel ? '#FF6A13' : '#3E8BFF';
  const ink2 = uel ? '#C9C9C9' : '#C9D6FF';
  let b = '';
  b += uefaBackdrop(uel, 'rfb');
  // selo e data
  const kw = width(up(s.kicker), F.black, 26, 0.16) + 48;
  b += `<rect x="58" y="56" width="${kw}" height="44" rx="${uel ? 0 : 22}" fill="${uel ? '#FF6A13' : '#FFFFFF'}"/>`;
  b += text(up(s.kicker), 58 + kw / 2, 87, { font: F.black, size: 26, anchor: 'middle', fill: uel ? '#111111' : '#0E2775', tracking: 0.16 });
  b += text(up(s.date), W - 58, 87, { font: F.bold, size: 26, anchor: 'end', fill: ink2, tracking: 0.12 });
  // escudo + clube
  b += `<circle cx="150" cy="232" r="92" fill="#FFFFFF"/>` + crest(s.club.crest, s.club.name, 150, 232, 132);
  b += text(up(s.club.name), 276, 230, { font: uel ? F.black : F.semi, size: 66, fill: '#FFFFFF', maxWidth: W - 276 - 58 });
  if (s.coach) b += text(`Técnico: ${s.coach}`, 278, 282, { font: F.body, size: 30, fill: ink2, maxWidth: W - 278 - 58 });
  // números
  const stats: Array<[string, string]> = [[String(s.count), s.count === 1 ? 'REFORÇO' : 'REFORÇOS'], [s.spent, 'INVESTIDOS'], [String(s.departures), s.departures === 1 ? 'SAÍDA' : 'SAÍDAS']];
  const sw = (W - 116 - 2 * 18) / 3;
  stats.forEach(([v, l], i) => {
    const x = 58 + i * (sw + 18);
    b += `<rect x="${x}" y="356" width="${sw}" height="132" rx="${uel ? 0 : 16}" fill="${uel ? '#1C1C1E' : '#0A1E5E'}" stroke="${acc}" stroke-opacity="0.7" stroke-width="2"/>`;
    b += text(v, x + sw / 2, 432, { font: F.black, size: 58, anchor: 'middle', fill: i === 1 ? (uel ? '#FF8A3D' : '#7FB2FF') : '#FFFFFF', maxWidth: sw - 24 });
    b += text(l, x + sw / 2, 470, { font: F.bold, size: 20, anchor: 'middle', fill: ink2, tracking: 0.16 });
  });
  // lista de reforços
  const rows = s.rows.slice(0, 10);
  const top = 528, bottom = H - (s.more ? 150 : 118);
  const rh = Math.min(76, Math.floor((bottom - top) / Math.max(rows.length, 1)));
  b += text('QUEM CHEGOU', 58, top - 8, { font: F.bold, size: 22, fill: acc, tracking: 0.18 });
  rows.forEach((r, i) => {
    const y = top + 8 + i * rh, mid = y + rh / 2;
    if (r.star) b += `<rect x="58" y="${y}" width="${W - 116}" height="${rh}" rx="${uel ? 0 : 10}" fill="#FFD23F" fill-opacity="0.14" stroke="#FFD23F" stroke-width="3"/>`;
    else if (i % 2 === 0) b += `<rect x="58" y="${y}" width="${W - 116}" height="${rh}" rx="${uel ? 0 : 10}" fill="#FFFFFF" fill-opacity="0.05"/>`;
    const rr = Math.min(26, rh * 0.36);
    b += `<circle cx="${58 + 16 + rr}" cy="${mid}" r="${rr}" fill="${acc}"/>`;
    b += text(r.rating !== null ? String(r.rating) : '–', 58 + 16 + rr, mid + rr * 0.36, { font: F.black, size: rr * 1.0, anchor: 'middle', fill: uel ? '#111111' : '#FFFFFF' });
    const nx = 58 + 32 + rr * 2;
    const ns = Math.min(32, rh * 0.42);
    b += text(up(r.name), nx, mid - 2, { font: F.bold, size: ns, fill: '#FFFFFF', maxWidth: 420 });
    if (r.star) {
      const fz = Math.min(19, rh * 0.26), sy = mid + ns * 0.78 - fz * 0.36, sr = fz * 0.5;
      let pts = '';
      for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, rr = k % 2 ? sr * 0.45 : sr; pts += `${(nx + sr + rr * Math.cos(a)).toFixed(1)},${(sy + rr * Math.sin(a)).toFixed(1)} `; }
      b += `<polygon points="${pts}" fill="#FFD23F"/>`;
      b += text(`PRINCIPAL CONTRATAÇÃO · ${r.pos}${r.from ? ` · de ${r.from}` : ''}`, nx + sr * 2 + 8, mid + ns * 0.78, { font: F.bold, size: fz, fill: '#FFD23F', tracking: 0.04, maxWidth: 500 });
    }
    else b += text(`${r.pos}${r.from ? ` · de ${r.from}` : ''}`, nx, mid + ns * 0.78, { font: F.body, size: Math.min(21, rh * 0.28), fill: ink2, maxWidth: 470 });
    if (r.announced) {
      const fs = Math.min(20, rh * 0.28);
      const tw = width('FECHADO', F.black, fs, 0.1) + 28;
      b += `<rect x="${W - 74 - tw}" y="${mid - rh * 0.2}" width="${tw}" height="${rh * 0.4}" rx="${uel ? 0 : 7}" fill="#2FCB45"/>`;
      b += text('FECHADO', W - 74 - tw / 2, mid + fs * 0.36, { font: F.black, size: fs, anchor: 'middle', fill: '#0B1F10', tracking: 0.1 });
    } else
    b += text(r.price, W - 74, mid + (r.pending ? -2 : ns * 0.3), { font: F.bold, size: Math.min(28, rh * 0.36), anchor: 'end', fill: '#FFFFFF', maxWidth: 380 });
    if (r.pending) b += text('FALTA CONCLUIR', W - 74, mid + ns * 0.78, { font: F.bold, size: Math.min(17, rh * 0.24), anchor: 'end', fill: '#FFD23F', tracking: 0.08 });
  });
  if (s.more) b += text(`+ ${s.more} reforço${s.more > 1 ? 's' : ''}`, cx, H - 112, { font: F.bold, size: 26, anchor: 'middle', fill: ink2 });
  b += `<rect x="58" y="${H - 84}" width="${W - 116}" height="2" fill="${acc}" opacity="0.6"/>`;
  b += text(up(s.footer), 58, H - 40, { font: F.bold, size: 22, fill: '#FFFFFF', tracking: 0.12, opacity: 0.75, maxWidth: 620 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - 58, H - 40, { font: F.bold, size: 22, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.75 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Confronto (amistoso): cabeçalho de partida em banner, estilo noite azul ou preto com faixas laranja ---------- */
function trSoccerBall(cx: number, cy: number, r: number): string {
  // bola de futebol clássica: branca, pentágono central preto e gomos nas bordas
  const pt = (a: number, k: number) => `${(cx + Math.cos(a) * r * k).toFixed(1)} ${(cy + Math.sin(a) * r * k).toFixed(1)}`;
  let pent = '', seams = '', patches = '';
  for (let j = 0; j < 5; j++) {
    const a = (j / 5) * Math.PI * 2 - Math.PI / 2;
    pent += `${j ? 'L' : 'M'}${pt(a, 0.36)}`;
    seams += `<path d="M${pt(a, 0.36)} L${pt(a, 0.72)}" stroke="#111" stroke-width="${(r * 0.09).toFixed(2)}"/>`;
    const a1 = a - 0.33, a2 = a + 0.33;
    patches += `<path d="M${pt(a1, 0.78)} L${pt(a, 0.7)} L${pt(a2, 0.78)} L${pt(a2 + 0.12, 1)} L${pt(a1 - 0.12, 1)} Z" fill="#111"/>`;
  }
  return `<g><circle cx="${cx}" cy="${cy}" r="${r}" fill="#FFFFFF"/><clipPath id="sb${Math.round(cx)}_${Math.round(cy)}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath><g clip-path="url(#sb${Math.round(cx)}_${Math.round(cy)})">${patches}</g>${seams}<path d="${pent}Z" fill="#111"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#111" stroke-width="${(r * 0.1).toFixed(2)}"/></g>`;
}
function ballIcon(cx: number, cy: number, r: number, color: string): string {
  let d = '';
  for (let j = 0; j < 5; j++) {
    const a = (j / 5) * Math.PI * 2 - Math.PI / 2;
    d += `${j ? 'L' : 'M'}${(cx + Math.cos(a) * r * 0.42).toFixed(1)} ${(cy + Math.sin(a) * r * 0.42).toFixed(1)}`;
  }
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="${r * 0.16}"/><path d="${d}Z" fill="${color}"/>`;
}
/* ---------- Resultado de confronto no estilo de post de TV: foto de estádio no alto, manchete em duas cores,
 * placar gigante com escudos, gols com minuto de cada lado e faixa da competição no rodapé. Sem foto de jogador. ---------- */
function splitGoal(g: string): { name: string; mins: string[] } {
  const m = g.match(/^(.*?)\s+((?:\d+(?:\+\d+)?'\s*)+)$/);
  if (!m) return { name: g, mins: [] };
  return { name: m[1]!.trim(), mins: m[2]!.trim().split(/\s+/) };
}
function resultHeadline(s: Extract<ArtSpec, { kind: 'confronto' }>): [string, string] {
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const hs = s.hs ?? 0, as = s.as ?? 0, d = Math.abs(hs - as);
  const win = hs > as ? s.home.name : s.away.name, lose = hs > as ? s.away.name : s.home.name;
  const mom = s.mom ? splitGoal(s.mom.replace(/\s*\(.*\)$/, '')).name : null;
  const rate = s.mom ? Number((s.mom.match(/\(([\d,.]+)\)/)?.[1] ?? '0').replace(',', '.')) : 0;
  if (mom && rate >= 8.5) return [`O QUE JOGA ${up(mom)}`, 'É BRINCADEIRA'];
  if (hs === as) return hs === 0 ? ['SEM GOLS', 'NO TESTE DA PRÉ-TEMPORADA'] : ['EMPATE NO TESTE', 'NINGUÉM SAIU NA FRENTE'];
  if (d >= 3) return [`${up(win)} ATROPELA`, `${up(lose)} NO AMISTOSO`];
  if (d === 2) return [`${up(win)} VENCE COM SOBRA`, 'E MANDA RECADO'];
  return [`${up(win)} VENCE`, 'NO DETALHE'];
}
export function confrontoPostArt(s: Extract<ArtSpec, { kind: 'confronto' }>): string {
  const uel = s.style === 'uel';
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const cx = W / 2, acc = uel ? '#FF8A3D' : '#5FE0F0', deep = uel ? '#0A0A0B' : '#040B30';
  let b = '';
  // foto/arte no alto que some num degradê escuro
  if (!uel) b += uclPhoto('cpp', W, H, 1, 0.2) ?? uefaBackdrop(false, 'cpp', { frame: false });
  else b += uefaBackdrop(true, 'cpp', { frame: false });
  b += `<defs><linearGradient id="cpF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${deep}" stop-opacity="0.15"/><stop offset="0.42" stop-color="${deep}" stop-opacity="0.25"/><stop offset="0.62" stop-color="${deep}" stop-opacity="0.85"/><stop offset="1" stop-color="${deep}" stop-opacity="0.97"/></linearGradient>
    <linearGradient id="cpBar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${uel ? '#1A0D05' : '#0A1E8C'}"/><stop offset="0.5" stop-color="${uel ? '#3A1A06' : '#1C3FE0'}"/><stop offset="1" stop-color="${uel ? '#1A0D05' : '#0A1E8C'}"/></linearGradient>
    <linearGradient id="cpLn" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${acc}" stop-opacity="0"/><stop offset="0.5" stop-color="${uel ? '#FF6A13' : '#3D7BFF'}"/><stop offset="1" stop-color="${acc}" stop-opacity="0"/></linearGradient>
    <filter id="cpGl" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="5"/></filter></defs>`;
  b += `<rect width="${W}" height="${H}" fill="url(#cpF)"/>`;
  // Europa League (sem foto): escudo do vencedor gigante como destaque do alto
  if (uel) {
    const hero = (s.hs ?? 0) >= (s.as ?? 0) ? s.home : s.away;
    b += `<defs><radialGradient id="cpHg" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#FF6A13" stop-opacity="0.55"/><stop offset="1" stop-color="#FF6A13" stop-opacity="0"/></radialGradient></defs><circle cx="${W * 0.36}" cy="380" r="330" fill="url(#cpHg)"/>`;
    b += crest(hero.crest, hero.name, W * 0.36, 380, 400);
  }
  // selo no canto + etiqueta da partida
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (logo) b += `<image href="${logo}" x="${W - 52 - 118}" y="40" width="118" height="110" preserveAspectRatio="xMidYMid meet"/>`;
  else if (icon) b += `<image href="${icon}" x="${W - 52 - 96}" y="44" width="96" height="96" preserveAspectRatio="xMidYMid meet"/>`;
  const parts = s.top.split('•').map((t) => t.trim()).filter(Boolean);
  b += text(s.hs === null ? 'PRÉ-JOGO' : 'RESULTADO', W - 52, 196, { font: F.black, size: 44, anchor: 'end', fill: '#FFFFFF', tracking: 0.02 });
  b += text(up(uel ? 'Europa League' : 'Champions League'), W - 52, 242, { font: F.black, size: 42, anchor: 'end', fill: acc, tracking: 0.02 });
  b += text(up(parts.slice(1).join(' - ') || s.footer), W - 52, 280, { font: F.black, size: 28, anchor: 'end', fill: acc, tracking: 0.04 });
  if (parts[0]) b += text(up(parts[0]), W - 52, 314, { font: F.bold, size: 24, anchor: 'end', fill: '#FFFFFF', tracking: 0.06, opacity: 0.8 });
  // manchete em duas linhas
  const [l1, l2] = s.hs === null ? [`${up(s.home.name)} × ${up(s.away.name)}`, 'QUEM CHEGA MAIS PRONTO?'] : resultHeadline(s);
  b += text(l1, cx, 662, { font: F.black, size: 84, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - 90 });
  b += text(l2, cx, 740, { font: F.black, size: 84, anchor: 'middle', fill: acc, maxWidth: W - 90 });
  // público pagante acima do placar
  if (s.crowd) {
    b += text('PÚBLICO PAGANTE', cx, 790, { font: F.black, size: 22, anchor: 'middle', fill: acc, tracking: 0.1 });
    b += text(`${s.crowd} torcedores`, cx, 826, { font: F.black, size: 34, anchor: 'middle', fill: '#FFFFFF' });
  }
  // arco luminoso e colchetes laterais
  b += `<path d="M30 ${H - 130} Q 30 870 150 852 L ${W - 150} 852 Q ${W - 30} 870 ${W - 30} ${H - 130}" fill="none" stroke="${uel ? '#FF6A13' : '#2F6BFF'}" stroke-width="6" opacity="0.55" filter="url(#cpGl)"/>`;
  b += `<path d="M30 ${H - 130} Q 30 870 150 852 L ${W - 150} 852 Q ${W - 30} 870 ${W - 30} ${H - 130}" fill="none" stroke="${uel ? '#FFB347' : '#6F9BFF'}" stroke-width="2" opacity="0.8"/>`;
  for (const x of [44, W - 44]) b += `<rect x="${x - 8}" y="900" width="16" height="70" fill="${acc}"/><rect x="${x === 44 ? x - 8 : x - 30}" y="927" width="38" height="16" fill="${acc}"/>`;
  // placar e escudos
  const my = 914;
  const score = s.hs === null ? 'VS' : `${s.hs} - ${s.as}`;
  b += text(score, cx, my + 60, { font: F.black, size: 172, anchor: 'middle', fill: '#FFFFFF' });
  b += crest(s.home.crest, s.home.name, 215, my, 150);
  b += crest(s.away.crest, s.away.name, W - 215, my, 150);
  b += text(up(s.home.name), 215, my + 104, { font: F.black, size: 32, anchor: 'middle', fill: acc, maxWidth: 300 });
  b += text(up(s.away.name), W - 215, my + 104, { font: F.black, size: 32, anchor: 'middle', fill: acc, maxWidth: 300 });
  // gols: minutos sob o escudo, nomes no centro
  const hg = s.home.goals.map(splitGoal), ag = s.away.goals.map(splitGoal);
  const hm = hg.flatMap((g) => g.mins), am = ag.flatMap((g) => g.mins);
  // posse de bola logo abaixo do placar, em destaque
  let gy = my + 162;
  if (s.poss) {
    const [ph, pa] = s.poss, tot = ph + pa || 1, bx = 250, bw = W - 500, hw = (bw * ph) / tot, py = my + 144;
    b += text('POSSE DE BOLA', cx, py - 12, { font: F.black, size: 24, anchor: 'middle', fill: acc, tracking: 0.12 });
    b += `<rect x="${bx}" y="${py}" width="${bw}" height="24" rx="12" fill="#FFFFFF" opacity="0.22"/><rect x="${bx}" y="${py}" width="${hw.toFixed(0)}" height="24" rx="12" fill="${acc}"/><rect x="${bx + hw - 2}" y="${py - 4}" width="4" height="32" fill="#FFFFFF"/>`;
    b += text(`${ph}%`, bx - 18, py + 23, { font: F.black, size: 40, anchor: 'end', fill: '#FFFFFF' }) + text(`${pa}%`, bx + bw + 18, py + 23, { font: F.black, size: 40, fill: '#FFFFFF' });
    gy = py + 74;
  }
  const lh = 34;
  if (!s.poss) hm.slice(0, 4).forEach((m, i) => { b += ballIcon(150, gy + i * lh - 10, 12, '#FFFFFF') + text(m, 178, gy + i * lh, { font: F.black, size: 30, fill: '#FFFFFF' }); });
  if (!s.poss) am.slice(0, 4).forEach((m, i) => { b += text(m, W - 178, gy + i * lh, { font: F.black, size: 30, anchor: 'end', fill: '#FFFFFF' }) + ballIcon(W - 150, gy + i * lh - 10, 12, '#FFFFFF'); });
  // com a barra de posse, o minuto vai junto do nome (nenhum gol fica de fora)
  const hn = hg.map((g) => (s.poss && g.mins.length ? `${g.name} ${g.mins.join(' ')}` : g.name)), an = ag.map((g) => (s.poss && g.mins.length ? `${g.name} ${g.mins.join(' ')}` : g.name));
  if (hn.length || an.length) {
    const rows = Math.min(s.poss ? 3 : 4, Math.max(hn.length, an.length));
    b += `<rect x="${cx - 26 - 250}" y="${gy - 32}" width="552" height="${rows * lh + 12}" rx="8" fill="#000000" opacity="0.35"/><rect x="${cx - 2}" y="${gy - 28}" width="4" height="${rows * lh + 4}" fill="${acc}"/>`;
    hn.slice(0, s.poss ? 3 : 4).forEach((n, i) => (b += text(up(n), cx - 20, gy + i * lh, { font: F.black, size: 32, anchor: 'end', fill: '#FFFFFF', maxWidth: s.poss ? 300 : 240 })));
    an.slice(0, s.poss ? 3 : 4).forEach((n, i) => (b += text(up(n), cx + 20, gy + i * lh, { font: F.black, size: 32, fill: '#FFFFFF', maxWidth: s.poss ? 300 : 240 })));
  } else if (s.hs === null && (s.home.coach || s.away.coach)) {
    b += text(`${s.home.coach ?? '—'}  ×  ${s.away.coach ?? '—'}`, cx, gy, { font: F.bold, size: 28, anchor: 'middle', fill: '#FFFFFF', maxWidth: 560 });
  }
  // faixa da competição no rodapé
  const by = H - 118;
  b += `<rect x="0" y="${by}" width="${W}" height="118" fill="url(#cpBar)"/><rect x="0" y="${by}" width="${W}" height="3" fill="url(#cpLn)"/>`;
  const tag = s.mom ? `⭐ ${s.mom}`.replace('⭐ ', 'CRAQUE: ') : 'PRÉ-TEMPORADA';
  const tw = width(up(tag), F.black, 24, 0.06) + 34;
  b += `<rect x="${cx - tw / 2}" y="${by - 18}" width="${tw}" height="36" fill="${uel ? '#FF6A13' : '#2A5CFF'}" stroke="#FFFFFF" stroke-width="2"/>`;
  b += text(up(tag), cx, by + 8, { font: F.black, size: 24, anchor: 'middle', fill: '#FFFFFF', tracking: 0.06 });
  b += text('FIM DE', 60, by + 56, { font: F.black, size: 40, fill: '#FFFFFF' }) + text('JOGO', 60, by + 96, { font: F.black, size: 40, fill: '#FFFFFF' });
  b += `<path d="M260 ${by + 12} L240 ${by + 112}" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="2"/><path d="M${W - 260} ${by + 12} L${W - 240} ${by + 112}" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="2"/>`;
  b += crest(s.home.crest, s.home.name, cx - 110, by + 54, 62) + crest(s.away.crest, s.away.name, cx + 110, by + 54, 62);
  if (icon) b += `<image href="${icon}" x="${cx - 30}" y="${by + 24}" width="60" height="60" preserveAspectRatio="xMidYMid meet"/>`;
  b += text(`${up(s.home.name)} x ${up(s.away.name)}`, cx, by + 106, { font: F.black, size: 22, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - 560 });
  b += text(up(uel ? 'Europa' : 'Champions'), W - 60, by + 56, { font: F.black, size: 36, anchor: 'end', fill: '#FFFFFF' }) + text('LEAGUE', W - 60, by + 96, { font: F.black, size: 36, anchor: 'end', fill: acc });
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

const WEEK_PT = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
function dateSegs(iso: string | null): string[] {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return [];
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return [WEEK_PT[d.getUTCDay()]!, `${iso.slice(8, 10)}/${iso.slice(5, 7)}`];
}
/** Chamada curta e provocativa para o pré-jogo (o mesmo confronto sempre recebe a mesma). */
function preCall(a: string, b: string, extra = ''): string {
  const opts = ['AQUI NÃO TEM AMISTOSO', 'QUEM CHEGA MAIS PRONTO?', 'TESTE DE FOGO', 'VALE O ORGULHO', 'ZOEIRA GARANTIDA', 'QUEM PERDER, OUVE', 'DUELO SEM FAVORITO', 'NINGUÉM QUER PERDER'];
  const h = [...`${a}${b}${extra}`].reduce((t, c) => (t * 31 + c.charCodeAt(0)) >>> 0, 7);
  return opts[h % opts.length]!;
}

/** Frase provocativa longa do pré-jogo (vai em destaque abaixo do confronto). */
function preCallLong(a: string, b: string, extra: string, uel: boolean, round: number | null): string {
  const comp = uel ? 'EUROPA' : 'CHAMPIONS';
  if (round === 1) return `GIGANTES EM PROVA NA ESTREIA DA ${comp}!`;
  const opts = ['QUEM PISCAR PRIMEIRO, PERDE!', 'DUELO SEM FAVORITO E COM MUITA RIVALIDADE!', 'NINGUÉM QUER SAIR DE CABEÇA BAIXA!', 'VALE O ORGULHO E A ZOEIRA NO GRUPO!', 'TESTE DE FOGO PARA OS DOIS LADOS!', `NOITE DE ${comp} E NINGUÉM QUER OUVIR!`];
  const h = [...`${a}${b}${extra}`].reduce((t, c) => (t * 31 + c.charCodeAt(0)) >>> 0, 7);
  return opts[h % opts.length]!;
}
/* ---------- Pré-jogo unificado (chamada de TV + arte do app) ---------- */
export interface PreJogoUni {
  uel: boolean; kicker: string; headline: string; sub?: string | null;
  home: { name: string; crest: string | null; coach?: string | null }; away: { name: string; crest: string | null; coach?: string | null };
  chips: Array<{ text: string; gold?: boolean }>; date: string[]; footerL: string; footerR: string; venue?: string | null;
  /** pós-jogo: placar no lugar do X, posse + público no painel da data e gols no painel dos técnicos */
  /** linha branca da manchete (padrão: "CITY x NAPOLI:") e texto central do rodapé */
  matchup?: string; footerC?: string | null;
  post?: { hs: number; as: number; hp?: number | null; ap?: number | null; goals: [string[], string[]]; poss?: [number, number] | null; crowd?: string | null } | null;
}
/** Nome curto do clube para manchetes ("Manchester City" → "City", "SSC Napoli" → "Napoli"). */
function clubShort(n: string): string {
  const fixed: Record<string, string> = { 'Paris Saint-Germain': 'PSG', 'Internazionale': 'Inter', 'Brighton & Hove Albion': 'Brighton', 'Tottenham Hotspur': 'Tottenham', 'Atlético Madrid': 'Atlético', 'Borussia Dortmund': 'Dortmund', 'Bayern München': 'Bayern', 'Como 1907': 'Como' };
  if (fixed[n]) return fixed[n]!;
  const m = n.match(/^Manchester (City|United)$/);
  if (m) return m[1]!;
  return n.split(/\s+/).filter((w) => !/^(SSC|AC|AS|FC|CF|SS|BC|SC|AFC|CA)$/.test(w)).join(' ') || n;
}
function verdictChip(hs: number, as: number, hp?: number | null, ap?: number | null): string {
  if (hs === as) return hp != null && ap != null ? 'Pênaltis' : 'Empate';
  return Math.abs(hs - as) >= 3 ? 'Goleada' : 'Vitória';
}
/** Manchete e linha de apoio do pós-jogo, com tom provocativo. */
function postCall(home: string, away: string, hs: number, as: number, hp?: number | null, ap?: number | null): [string, string] {
  const H = clubShort(home), A = clubShort(away), d = Math.abs(hs - as);
  const win = hs > as ? H : A, lose = hs > as ? A : H;
  if (hs === as && hp != null && ap != null) { const w = hp > ap ? H : A, l = hp > ap ? A : H; return [`${w.toLocaleUpperCase('pt-BR')} NOS PÊNALTIS`, `${l} para na marca da cal`]; }
  if (hs === as) return hs === 0 ? ['NINGUÉM FURA O BLOQUEIO', `${H} e ${A} ficam no zero`] : ['EMPATE COM GOSTO DE POUCO', `${H} e ${A} dividem os pontos`];
  const W2 = win.toLocaleUpperCase('pt-BR');
  if (d >= 3) return [`${W2} ATROPELA`, `${lose} sai goleado e vira piada no grupo`];
  if (d === 2) return [`${W2} SOBRA EM CAMPO`, `${lose} não viu a cor da bola`];
  return [`${W2} VENCE NO DETALHE`, `${lose} vai ter que ouvir a semana toda`];
}
export function preJogoUnificadoArt(s: PreJogoUni): string {
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const cx = W / 2, uel = s.uel, acc = uel ? '#FF8A3D' : '#3FE6F2';
  const navy = uel ? '#0A0705' : '#04104F', pillBlue = uel ? '#FF6A13' : '#2F6BFF';
  // fundo: estádio escuro em azul-marinho (preto/laranja na Europa), com feixes de luz
  let b = '';
  if (!uel) {
    const img = brandAsset('ucl-bg1.jpg', 'image/jpeg');
    b += `<rect width="${W}" height="${H}" fill="${navy}"/>`;
    if (img) b += `<image href="${img}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`;
    b += `<defs><linearGradient id="pvT" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#06157A" stop-opacity="0.8"/><stop offset="0.55" stop-color="#051268" stop-opacity="0.78"/><stop offset="1" stop-color="#030A40" stop-opacity="0.95"/></linearGradient>
      <linearGradient id="pvBm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9CC8FF" stop-opacity="0.35"/><stop offset="1" stop-color="#9CC8FF" stop-opacity="0"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#pvT)"/>`;
    b += `<path d="M${W - 260} -10 L${W - 200} -10 L${W + 10} 300 L${W + 10} 380 Z" fill="url(#pvBm)"/><path d="M${W - 360} -10 L${W - 330} -10 L${W + 10} 230 L${W + 10} 262 Z" fill="url(#pvBm)" opacity="0.6"/><path d="M0 -10 L120 -10 L0 240 Z" fill="url(#pvBm)" opacity="0.5"/>`;
  } else b += uefaBackdrop(true, 'pvn', { frame: false });
  b += `<defs>
    <linearGradient id="pvC" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#1E1612' : '#1233B8'}" stop-opacity="0.9"/><stop offset="1" stop-color="${uel ? '#0F0B09' : '#0A1F8C'}" stop-opacity="0.94"/></linearGradient>
    <linearGradient id="pvP" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#1A120D' : '#0B1C78'}" stop-opacity="0.85"/><stop offset="1" stop-color="${uel ? '#0C0806' : '#071358'}" stop-opacity="0.9"/></linearGradient>
    <linearGradient id="pvE" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${uel ? '#FF6A13' : '#3FE6F2'}"/><stop offset="0.5" stop-color="${uel ? '#FFB347' : '#8F7BFF'}"/><stop offset="1" stop-color="${uel ? '#FF6A13' : '#FF6AD5'}"/></linearGradient>
    <linearGradient id="pvS" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${uel ? '#FF8A3D' : '#6FA8FF'}"/><stop offset="1" stop-color="${uel ? '#FFB347' : '#A88BFF'}"/></linearGradient>
    <filter id="pvG" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter></defs>`;
  const sk = (x: number, y: number, inner: string, k = -10) => `<g transform="translate(${x} ${y}) skewX(${k})">${inner}</g>`;
  // 1) logo + chapéu + traço
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (logo) b += `<image href="${logo}" x="${cx - 80}" y="18" width="160" height="148" preserveAspectRatio="xMidYMid meet"/>`;
  else if (icon) { b += `<image href="${icon}" x="${cx - 56}" y="18" width="112" height="112" preserveAspectRatio="xMidYMid meet"/>`; b += text('EUROPA LEAGUE', cx, 158, { font: F.popBold, size: 24, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 }); }
  b += sk(cx, 196, text(up(s.kicker), 0, 0, { font: F.popBold, size: 23, anchor: 'middle', fill: acc, tracking: 0.2, maxWidth: W - 140 }));
  b += `<rect x="${cx - 58}" y="212" width="116" height="4" rx="2" fill="${acc}"/>`;
  // 2) manchete: confronto em branco + frase provocativa em destaque, entre colchetes
  const line1 = s.matchup ?? `${up(clubShort(s.home.name))} x ${up(clubShort(s.away.name))}:`;
  const phrase = up(s.headline);
  const maxW = 770;
  const HF = F.popBold;
  const one = width(phrase, HF, 1) * 66 <= maxW;
  const lines = one ? [phrase] : (() => { const ws = phrase.split(' '); if (ws.length < 3) return [phrase]; let best = [phrase], bw = Infinity; for (let i = 1; i < ws.length; i++) { const a2 = ws.slice(0, i).join(' '), c2 = ws.slice(i).join(' '); const m = Math.max(width(a2, HF, 1), width(c2, HF, 1)); if (m < bw) { bw = m; best = [a2, c2]; } } return best; })();
  const ps = Math.min(70, maxW / Math.max(...lines.map((l) => width(l, HF, 1))));
  const s1 = Math.min(76, (maxW - 40) / width(line1, HF, 1));
  const top = 300, lh = ps * 1.02;
  b += sk(cx, top, text(line1, 0, 0, { font: HF, size: s1, anchor: 'middle', fill: '#FFFFFF' }));
  lines.forEach((l, k) => { b += sk(cx, top + s1 * 0.98 + k * lh, text(l, 0, 0, { font: HF, size: ps, anchor: 'middle', fill: acc })); });
  const hBot = top + s1 * 0.98 + (lines.length - 1) * lh + 12, hTop = top - s1 * 0.8;
  for (const sg of [-1, 1]) {
    const x = cx + sg * 420;
    b += `<path d="M${x + sg * -26} ${hTop} H${x} V${hBot} H${x + sg * -26}" fill="none" stroke="${acc}" stroke-width="7"/>`;
  }
  // linha de apoio em itálico (até 2 linhas)
  let yy = hBot + 30;
  if (s.sub) {
    const subL = width(s.sub, F.popMed, 24) > 700 ? (() => { const ws = s.sub!.split(' '); let best = [s.sub!], bw = Infinity; for (let i = 1; i < ws.length; i++) { const a = ws.slice(0, i).join(' '), c = ws.slice(i).join(' '); const m = Math.max(width(a, F.popMed, 24), width(c, F.popMed, 24)); if (m < bw) { bw = m; best = [a, c]; } } return best; })() : [s.sub];
    subL.forEach((l, k) => { b += sk(cx, yy + k * 31, text(l, 0, 0, { font: F.popMed, size: 24, anchor: 'middle', fill: '#FFFFFF', maxWidth: 760 }), -8); });
  }
  // 3) cartão do confronto
  const x0 = 114, x1 = W - 114, y0 = 536, yB = 850;
  const cardD = `M${x0 + 26} ${y0} H${x1 - 26} Q${x1} ${y0} ${x1} ${y0 + 26} V${yB - 44} Q${x1} ${yB - 10} ${x1 - 44} ${yB - 8} Q${cx} ${yB + 18} ${x0 + 44} ${yB - 8} Q${x0} ${yB - 10} ${x0} ${yB - 44} V${y0 + 26} Q${x0} ${y0} ${x0 + 26} ${y0} Z`;
  const botD = `M${x1} ${yB - 44} Q${x1} ${yB - 10} ${x1 - 44} ${yB - 8} Q${cx} ${yB + 18} ${x0 + 44} ${yB - 8} Q${x0} ${yB - 10} ${x0} ${yB - 44}`;
  b += `<path d="${cardD}" fill="none" stroke="${uel ? '#FF7A1A' : '#4F8BFF'}" stroke-width="12" opacity="0.35" filter="url(#pvG)"/><path d="${cardD}" fill="url(#pvC)" stroke="${uel ? '#FFB27A' : '#A9C8FF'}" stroke-opacity="0.75" stroke-width="2"/>`;
  b += `<path d="${botD}" fill="none" stroke="url(#pvE)" stroke-width="8" opacity="0.5" filter="url(#pvG)"/><path d="${botD}" fill="none" stroke="url(#pvE)" stroke-width="3"/><rect x="${x0 + 40}" y="${y0}" width="${x1 - x0 - 80}" height="2" fill="url(#pvE)" opacity="0.8"/>`;
  b += crest(s.home.crest, s.home.name, 326, 644, 188) + crest(s.away.crest, s.away.name, W - 326, 644, 188);
  if (s.post) {
    const sc = `${s.post.hs} - ${s.post.as}`;
    b += text(sc, cx, 684, { font: F.black, size: Math.min(124, 220 / Math.max(1, width(sc, F.black, 1))), anchor: 'middle', fill: '#FFFFFF' });
    if (s.post.hp != null && s.post.ap != null) b += `<rect x="${cx - 70}" y="700" width="140" height="32" rx="16" fill="#000000" opacity="0.4" stroke="${acc}" stroke-width="1.5"/>` + text(`PÊN. ${s.post.hp} - ${s.post.ap}`, cx, 723, { font: F.black, size: 22, anchor: 'middle', fill: acc });
  } else b += sk(cx, 684, text('X', 0, 0, { font: F.black, size: 112, anchor: 'middle', fill: '#FFFFFF' }), -6);
  b += sk(cx, 772, text(up(s.home.name), 0, 0, { font: F.black, size: 46, anchor: 'middle', fill: '#FFFFFF', maxWidth: x1 - x0 - 140 }));
  b += sk(cx, 820, text(`x ${up(s.away.name)}`, 0, 0, { font: F.black, size: 46, anchor: 'middle', fill: '#FFFFFF', maxWidth: x1 - x0 - 160 }));
  // 4) etiquetas
  const cw = s.chips.map((c) => width(up(c.text), F.black, 30, 0.02) + 64);
  let x = cx - (cw.reduce((a, c) => a + c, 0) + 18 * (cw.length - 1)) / 2;
  s.chips.forEach((c, k) => {
    b += `<rect x="${x}" y="880" width="${cw[k]}" height="54" rx="27" fill="${c.gold ? '#FFD23F' : pillBlue}" stroke="${c.gold ? '#FFF0A0' : '#9CC2FF'}" stroke-opacity="0.8" stroke-width="1.5"/>`;
    b += c.gold ? sk(x + cw[k]! / 2, 918, text(up(c.text), 0, 0, { font: F.black, size: 31, anchor: 'middle', fill: '#1A1A1A', tracking: 0.06 })) : text(up(c.text), x + cw[k]! / 2, 918, { font: F.black, size: 30, anchor: 'middle', fill: '#FFFFFF', tracking: 0.02 });
    x += cw[k]! + 18;
  });
  // 5) barra de informações com ícones
  const panel = (y: number, h: number) => `<rect x="68" y="${y}" width="${W - 136}" height="${h}" rx="18" fill="none" stroke="${uel ? '#FF7A1A' : '#6A5CFF'}" stroke-width="8" opacity="0.3" filter="url(#pvG)"/><rect x="68" y="${y}" width="${W - 136}" height="${h}" rx="18" fill="url(#pvP)" stroke="url(#pvS)" stroke-width="2.2"/>`;
  const ic = {
    cal: (ix: number, iy: number) => `<g fill="none" stroke="${acc}" stroke-width="3.2"><rect x="${ix - 22}" y="${iy - 18}" width="44" height="40" rx="6"/><path d="M${ix - 22} ${iy - 6} H${ix + 22} M${ix - 12} ${iy - 24} V${iy - 12} M${ix + 12} ${iy - 24} V${iy - 12}"/></g>${[-11, 0, 11].flatMap((dx) => [5, 14].map((dy) => `<rect x="${ix + dx - 3}" y="${iy + dy - 3}" width="6" height="5" fill="${acc}"/>`)).join('')}`,
    std: (ix: number, iy: number) => `<g fill="none" stroke="${acc}" stroke-width="3.2"><ellipse cx="${ix}" cy="${iy - 6}" rx="32" ry="11"/><path d="M${ix - 32} ${iy - 6} V${iy + 6} Q${ix} ${iy + 24} ${ix + 32} ${iy + 6} V${iy - 6}"/><path d="M${ix - 20} ${iy + 2} V${iy + 13} M${ix} ${iy + 5} V${iy + 16} M${ix + 20} ${iy + 2} V${iy + 13}"/></g><ellipse cx="${ix}" cy="${iy - 6}" rx="18" ry="5" fill="${acc}" opacity="0.6"/>`,
    tro: (ix: number, iy: number) => `<g fill="none" stroke="#FFFFFF" stroke-width="3.2" stroke-linejoin="round"><path d="M${ix - 13} ${iy - 20} H${ix + 13} V${iy - 6} Q${ix + 13} ${iy + 8} ${ix} ${iy + 8} Q${ix - 13} ${iy + 8} ${ix - 13} ${iy - 6} Z"/><path d="M${ix - 13} ${iy - 15} H${ix - 21} Q${ix - 22} ${iy - 2} ${ix - 11} ${iy + 1} M${ix + 13} ${iy - 15} H${ix + 21} Q${ix + 22} ${iy - 2} ${ix + 11} ${iy + 1} M${ix} ${iy + 8} V${iy + 16} M${ix - 10} ${iy + 20} H${ix + 10}"/></g>`,
    ppl: (ix: number, iy: number) => `<g fill="none" stroke="#FFFFFF" stroke-width="3.2"><circle cx="${ix - 9}" cy="${iy - 9}" r="8"/><path d="M${ix - 24} ${iy + 18} Q${ix - 24} ${iy + 2} ${ix - 9} ${iy + 2} Q${ix + 6} ${iy + 2} ${ix + 6} ${iy + 18}"/><circle cx="${ix + 13}" cy="${iy - 12}" r="6.5"/><path d="M${ix + 10} ${iy - 1} Q${ix + 26} ${iy - 3} ${ix + 26} ${iy + 14}"/></g>`,
    ball: (ix: number, iy: number) => trSoccerBall(ix, iy, 19),
  };
  const post = s.post;
  const segs: Array<[keyof typeof ic, string]> = post
    ? [['ball', post.poss ? `POSSE ${post.poss[0]}% x ${post.poss[1]}%` : (s.date.slice(0, 2).join(' · ') || 'FIM DE JOGO')], ['std', s.venue ?? 'ESTÁDIO'], post.crowd ? ['ppl', `PÚBLICO ${post.crowd}`] : ['tro', s.date[s.date.length - 1] ?? '']]
    : [['cal', s.date.slice(0, -1).join(' · ') || s.date[0] || ''], ['std', s.venue ?? 'A DEFINIR'], ['tro', s.date[s.date.length - 1] ?? '']];
  const by = 954, bh = 78, fsz = 30;
  b += panel(by, bh);
  const inner = W - 136 - 80;
  let segW = segs.map(([k, t]) => (k === 'std' ? 78 : 66) + width(up(t), F.black, fsz));
  let scale = Math.min(1, (inner - 2 * 30) / segW.reduce((a, c) => a + c, 0));
  const fs2 = fsz * scale; segW = segs.map(([k, t]) => (k === 'std' ? 78 : 66) * Math.max(0.85, scale) + width(up(t), F.black, fs2));
  const gap = (inner - segW.reduce((a, c) => a + c, 0)) / (segs.length - 1 + 0.0001);
  x = 68 + 40;
  segs.forEach(([k, t], i) => {
    b += ic[k](x + 26, by + bh / 2) + text(up(t), x + (k === 'std' ? 74 : 62), by + bh / 2 + fs2 * 0.36, { font: F.black, size: fs2, fill: '#FFFFFF' });
    x += segW[i]!;
    if (i < segs.length - 1) { b += `<rect x="${x + gap / 2 - 1}" y="${by + 16}" width="2" height="${bh - 32}" fill="#FFFFFF" opacity="0.45"/>`; x += gap; }
  });
  // 6) técnicos (pré) ou gols (pós)
  const py = 1056, ph = 132;
  b += panel(py, ph);
  b += crest(s.home.crest, s.home.name, 158, py + 52, 74) + crest(s.away.crest, s.away.name, W - 158, py + 52, 74);
  const vsBadge = (bx: number, byy: number, label: string) => `<path d="M${bx - 48} ${byy - 26} H${bx + 56} L${bx + 44} ${byy + 26} H${bx - 60} Z" fill="${uel ? '#2A160A' : '#1A1060'}" stroke="${uel ? '#FF8A3D' : '#9B6BFF'}" stroke-width="3"/>` + sk(bx - 2, byy + 14, text(label, 0, 0, { font: F.black, size: 40, anchor: 'middle', fill: acc }));
  if (post) {
    const col = (list: string[], right: boolean) => {
      const items = list.slice(0, 3), xx = right ? W - 218 : 218;
      if (!items.length) return text('SEM GOLS', xx, py + 64, { font: F.black, size: 28, anchor: right ? 'end' : 'start', fill: '#FFFFFF', opacity: 0.55 });
      const fs = items.length >= 3 ? 24 : 28, gp = items.length >= 3 ? 30 : 36, y0 = py + 52 - ((items.length - 1) * gp) / 2 + fs * 0.36;
      let o = '';
      items.forEach((g, k) => {
        const t = up(g) + (k === 2 && list.length > 3 ? ` +${list.length - 3}` : '');
        const tw = Math.min(width(t, F.black, fs), cx - 300), y2 = y0 + k * gp;
        o += right ? trSoccerBall(xx - tw - 16, y2 - fs * 0.34, 10) : trSoccerBall(xx + 10, y2 - fs * 0.34, 10);
        o += text(t, right ? xx : xx + 28, y2, { font: F.black, size: fs, anchor: right ? 'end' : 'start', fill: '#FFFFFF', maxWidth: cx - 300 });
      });
      return o;
    };
    b += col(post.goals[0], false) + col(post.goals[1], true) + vsBadge(cx, py + 50, `${post.hs}-${post.as}`);
    b += sk(cx, py + 114, text('QUEM BRILHOU NO JOGO?', 0, 0, { font: F.popBold, size: 22, anchor: 'middle', fill: acc, tracking: 0.16 }));
  } else {
    b += text(`@${s.home.coach ?? '—'}`, cx - 86, py + 64, { font: F.black, size: 36, anchor: 'end', fill: '#FFFFFF', maxWidth: 270 });
    b += vsBadge(cx, py + 52, 'VS');
    b += text(`@${s.away.coach ?? '—'}`, cx + 90, py + 64, { font: F.black, size: 36, fill: '#FFFFFF', maxWidth: 270 });
    b += sk(cx, py + 114, text('QUEM VENCE O DUELO DOS TÉCNICOS?', 0, 0, { font: F.popBold, size: 22, anchor: 'middle', fill: acc, tracking: 0.16 }));
  }
  // 7) rodapé
  const fy = 1230;
  b += `<rect x="0" y="${fy}" width="${W}" height="${H - fy}" fill="${navy}" opacity="0.88"/><rect x="0" y="${fy}" width="${W}" height="4" fill="url(#pvE)"/>`;
  const fl = up(s.footerL), fc = up(s.footerC ?? (uel ? 'Europa League SM' : 'Champions League SM')), fr = up(s.footerR);
  const ff = F.popBold, fsF = 22;
  const wl = width(fl, ff, fsF, 0.02), wc = width(fc, ff, fsF, 0.02), wr = width(fr, ff, fsF, 0.02);
  const g3 = (W - 2 * 60 - wl - wc - wr) / 2;
  const yF = fy + (H - fy) / 2 + 10;
  b += text(fl, 60, yF, { font: ff, size: fsF, fill: '#FFFFFF', tracking: 0.02 });
  b += text(fc, 60 + wl + g3, yF, { font: ff, size: fsF, fill: acc, tracking: 0.02 });
  b += text(fr, W - 60, yF, { font: ff, size: fsF, anchor: 'end', fill: '#FFFFFF', tracking: 0.02 });
  for (const sx of [60 + wl + g3 / 2, 60 + wl + g3 + wc + g3 / 2]) b += `<rect x="${sx - 1}" y="${yF - 26}" width="2" height="36" fill="#FFFFFF" opacity="0.6"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Chaveamento v2 (segue as referências): fase preliminar em retrato com cards de confronto, hexágonos dos
 * classificados e a FINAL no palco; mata-mata em paisagem com oitavas nas pontas, quartas, semis, taça no centro,
 * placar da final e o campeão. Taça desenhada (genérica), escudos no lugar de fotos. ---------- */
function chTrophy(cx: number, top: number, h: number, uel: boolean, id: string): string {
  const u = h / 100;
  let t = `<defs><linearGradient id="${id}s" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${uel ? '#7A6A60' : '#5C6FA6'}"/><stop offset="0.28" stop-color="#FFFFFF"/><stop offset="0.5" stop-color="${uel ? '#D8CFC8' : '#B9C9F0'}"/><stop offset="0.72" stop-color="${uel ? '#6E5E55' : '#4A5C92'}"/><stop offset="1" stop-color="${uel ? '#EFE6DF' : '#E4ECFF'}"/></linearGradient>
    <radialGradient id="${id}g" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${uel ? '#FF8A3D' : '#6FB2FF'}" stop-opacity="0.55"/><stop offset="1" stop-color="${uel ? '#FF8A3D' : '#6FB2FF'}" stop-opacity="0"/></radialGradient></defs>`;
  t += `<ellipse cx="${cx}" cy="${top + 42 * u}" rx="${62 * u}" ry="${56 * u}" fill="url(#${id}g)"/>`;
  // alças: grandes "orelhas" na Champions, discretas na Europa
  const hw = uel ? 7 : 9;
  if (uel) {
    t += `<path d="M${cx - 20 * u} ${top + 14 * u} C ${cx - 36 * u} ${top + 10 * u}, ${cx - 38 * u} ${top + 34 * u}, ${cx - 16 * u} ${top + 40 * u}" fill="none" stroke="url(#${id}s)" stroke-width="${hw * u * 0.6}"/>`;
    t += `<path d="M${cx + 20 * u} ${top + 14 * u} C ${cx + 36 * u} ${top + 10 * u}, ${cx + 38 * u} ${top + 34 * u}, ${cx + 16 * u} ${top + 40 * u}" fill="none" stroke="url(#${id}s)" stroke-width="${hw * u * 0.6}"/>`;
  } else {
    t += `<path d="M${cx - 24 * u} ${top + 8 * u} C ${cx - 60 * u} ${top - 14 * u}, ${cx - 62 * u} ${top + 46 * u}, ${cx - 14 * u} ${top + 46 * u}" fill="none" stroke="url(#${id}s)" stroke-width="${hw * u * 0.7}"/>`;
    t += `<path d="M${cx + 24 * u} ${top + 8 * u} C ${cx + 60 * u} ${top - 14 * u}, ${cx + 62 * u} ${top + 46 * u}, ${cx + 14 * u} ${top + 46 * u}" fill="none" stroke="url(#${id}s)" stroke-width="${hw * u * 0.7}"/>`;
  }
  // copa, haste, nó e base
  const bw = uel ? 20 : 27;
  t += `<path d="M${cx - bw * u} ${top + 4 * u} H${cx + bw * u} C ${cx + bw * u} ${top + 36 * u}, ${cx + 12 * u} ${top + 52 * u}, ${cx + 5 * u} ${top + 58 * u} H${cx - 5 * u} C ${cx - 12 * u} ${top + 52 * u}, ${cx - bw * u} ${top + 36 * u}, ${cx - bw * u} ${top + 4 * u} Z" fill="url(#${id}s)"/>`;
  t += `<ellipse cx="${cx}" cy="${top + 4 * u}" rx="${bw * u}" ry="${3.2 * u}" fill="#FFFFFF" opacity="0.9"/><ellipse cx="${cx}" cy="${top + 4.6 * u}" rx="${(bw - 2.5) * u}" ry="${2.2 * u}" fill="${uel ? '#5A4A40' : '#2C3C72'}"/>`;
  t += `<rect x="${cx - 4 * u}" y="${top + 57 * u}" width="${8 * u}" height="${14 * u}" fill="url(#${id}s)"/><ellipse cx="${cx}" cy="${top + 64 * u}" rx="${8 * u}" ry="${3.4 * u}" fill="url(#${id}s)"/>`;
  t += `<path d="M${cx - 9 * u} ${top + 71 * u} H${cx + 9 * u} L${cx + 18 * u} ${top + 86 * u} H${cx - 18 * u} Z" fill="url(#${id}s)"/><rect x="${cx - 22 * u}" y="${top + 86 * u}" width="${44 * u}" height="${10 * u}" rx="${1.5 * u}" fill="url(#${id}s)"/>`;
  t += `<path d="M${cx - 16 * u} ${top + 10 * u} C ${cx - 15 * u} ${top + 30 * u}, ${cx - 8 * u} ${top + 44 * u}, ${cx - 3 * u} ${top + 52 * u}" fill="none" stroke="#FFFFFF" stroke-width="${1.6 * u}" opacity="0.65"/>`;
  return t;
}
function chaveamentoV2Art(s: Extract<ArtSpec, { kind: 'chaveamento' }>): string {
  const uel = s.style === 'uel';
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const acc = uel ? '#FF8A3D' : '#5FE0F0', edge = uel ? '#FF9A4D' : '#5FA8FF', glowC = uel ? '#FF7A1A' : '#3D8BFF';
  const panA = uel ? '#1C130D' : '#0C2478', panB = uel ? '#0B0806' : '#061452', pillF = uel ? '#1E140E' : '#0A1E6E';
  const logo = !uel ? brandAsset('ucl-logo.png', 'image/png') : null;
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  const defs = (id: string) => `<defs><linearGradient id="${id}p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${panA}" stop-opacity="0.92"/><stop offset="1" stop-color="${panB}" stop-opacity="0.94"/></linearGradient>
    <linearGradient id="${id}t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="${uel ? '#FFD2AE' : '#BFD3FF'}"/></linearGradient>
    <linearGradient id="${id}fin" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${uel ? '#FF6A13' : '#3D8BFF'}"/><stop offset="0.5" stop-color="${uel ? '#FFC04A' : '#A86BFF'}"/><stop offset="1" stop-color="${uel ? '#FF6A13' : '#3D8BFF'}"/></linearGradient>
    <linearGradient id="${id}gd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE27A"/><stop offset="1" stop-color="#E3A21A"/></linearGradient>
    <filter id="${id}gl" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="6"/></filter></defs>`;
  // card com borda luminosa
  const card = (id: string, x: number, y: number, w: number, h: number, rx = 16, stroke = edge) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${glowC}" stroke-width="9" opacity="0.35" filter="url(#${id}gl)"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="url(#${id}p)" stroke="${stroke}" stroke-width="2.2"/><rect x="${x + 10}" y="${y + 1.5}" width="${w - 20}" height="1.5" fill="#FFFFFF" opacity="0.35"/>`;
  const pillBox = (x: number, y: number, w: number, h: number, label: string, size = 20) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${pillF}" stroke="${edge}" stroke-width="2"/>` + text(label, x + w / 2, y + h / 2 + size * 0.36, { font: F.popBold, size, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
  const slant = (cx: number, y: number, w: number, h: number, label: string, size: number, color: string) => `<path d="M${cx - w / 2 + 18} ${y} H${cx + w / 2} L${cx + w / 2 - 18} ${y + h} H${cx - w / 2} Z" fill="${pillF}" stroke="${edge}" stroke-width="2"/>` + text(label, cx, y + h / 2 + size * 0.36, { font: F.popBold, size, anchor: 'middle', fill: color, tracking: 0.14 });
  const wrap2 = (t: string, max: number, size: number): string[] => {
    if (width(t, F.popBold, size) <= max || !t.includes(' ')) return [t];
    const ws = t.split(' '); let best = [t];
    for (let i = 1; i < ws.length; i++) { const a = ws.slice(0, i).join(' '), c = ws.slice(i).join(' '); if (Math.max(width(a, F.popBold, size), width(c, F.popBold, size)) < Math.max(...best.map((z) => width(z, F.popBold, size)))) best = [a, c]; }
    return best;
  };
  const winnerOf = (t: { home: ChaveSide; away: ChaveSide; winner: 'home' | 'away' | null }) => (t.winner === 'home' ? t.home : t.winner === 'away' ? t.away : null);
  type TieX = { home: ChaveSide; away: ChaveSide; hs: number | null; as: number | null; hp: number | null; ap: number | null; played: boolean; winner: 'home' | 'away' | null };
  const dim = (on: boolean, inner: string) => (on ? `<g opacity="0.38">${inner}</g>` : inner);
  const r16 = s.phases.find((p) => p.kind === 'r16');

  if (!r16) {
    // ================= RETRATO: fase preliminar =================
    const id = 'c2p', WW = 1080, cx = 540;
    const pre = s.phases.find((p) => p.kind === 'pre') ?? s.phases[0];
    const ties = (pre?.ties ?? []).slice(0, 8) as TieX[];
    const cw = 452, chh = 188, gx = 26, rowsT = Math.ceil(ties.length / 2);
    const tY = 258, byY = tY + rowsT * (chh + 18) + 14;
    const perRow = s.byes.length > 12 ? 8 : 6, byRows = Math.ceil(Math.min(s.byes.length, perRow * 2) / perRow);
    const finY = byY + (s.byes.length ? 56 + byRows * 124 : 0) + 30;
    const HH = Math.max(1182, finY + 246);
    let b = defs(id) + uefaBackdrop(uel, id + 'bg', { w: WW, h: HH, focusY: 160, pick: 1, veil: 0.55, frame: false }) + `<defs><linearGradient id="${id}vb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${panB}" stop-opacity="0"/><stop offset="1" stop-color="${panB}" stop-opacity="0.9"/></linearGradient></defs><rect y="${HH * 0.55}" width="${WW}" height="${HH * 0.45}" fill="url(#${id}vb)"/>`;
    // cabeçalho: logo, título, competição, taça
    if (logo) b += `<image href="${logo}" x="62" y="34" width="176" height="166" preserveAspectRatio="xMidYMid meet"/>`;
    else { if (icon) b += `<image href="${icon}" x="92" y="28" width="116" height="116" preserveAspectRatio="xMidYMid meet"/>`; b += text('EUROPA', 150, 170, { font: F.popBold, size: 28, anchor: 'middle', fill: '#FFFFFF' }) + text('LEAGUE', 150, 198, { font: F.popBold, size: 28, anchor: 'middle', fill: '#FFFFFF' }); }
    b += chTrophy(962, 30, 176, uel, id + 'tr');
    b += `<g transform="translate(548 128) skewX(-9)">${text('CHAVEAMENTO', 0, 0, { font: F.popBold, size: 70, anchor: 'middle', fill: `url(#${id}t)` })}</g>`;
    b += slant(548, 140, 430, 46, up(s.comp), 24, acc);
    if (pre) {
      const dt = pre.date ? `${pre.date.slice(8, 10)}/${pre.date.slice(5, 7)}` : '';
      const lb = up(pre.label), lw = width(lb, F.popBold, 24) + (dt ? width(dt, F.popMed, 24) + 48 : 0) + 64;
      b += `<rect x="${562 - lw / 2}" y="196" width="${lw}" height="44" rx="22" fill="${pillF}" stroke="${edge}" stroke-width="2"/>`;
      if (dt) {
        const x0 = 562 - lw / 2 + 32;
        b += text(lb, x0, 227, { font: F.popBold, size: 24, fill: '#FFFFFF' });
        const sx = x0 + width(lb, F.popBold, 24) + 22;
        b += `<rect x="${sx}" y="206" width="2" height="24" fill="#FFFFFF" opacity="0.6"/>` + text(dt, sx + 24, 227, { font: F.popMed, size: 24, fill: '#FFFFFF' });
      } else b += text(lb, 562, 227, { font: F.popBold, size: 24, anchor: 'middle', fill: '#FFFFFF' });
    }
    // cards de confronto
    ties.forEach((t, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const x = col === 0 ? cx - gx / 2 - cw : cx + gx / 2, y = tY + row * (chh + 18);
      b += card(id, x, y, cw, chh);
      const hx = x + 112, ax = x + cw - 112, cy2 = y + 60;
      b += dim(t.played && t.winner === 'away', crest(t.home.crest, t.home.name, hx, cy2, 92)) + dim(t.played && t.winner === 'home', crest(t.away.crest, t.away.name, ax, cy2, 92));
      if (t.played && t.hs !== null && t.as !== null) {
        b += text(`${t.hs} - ${t.as}`, x + cw / 2, cy2 + 16, { font: F.black, size: 50, anchor: 'middle', fill: '#FFFFFF' });
        if (t.hp !== null && t.ap !== null) b += `<rect x="${x + cw / 2 - 52}" y="${cy2 + 28}" width="104" height="24" rx="12" fill="#000000" opacity="0.45" stroke="${edge}" stroke-width="1.2"/>` + text(`PÊN. ${t.hp}-${t.ap}`, x + cw / 2, cy2 + 45, { font: F.popBold, size: 14, anchor: 'middle', fill: acc });
      } else b += `<g transform="translate(${x + cw / 2} ${cy2 + 14}) skewX(-10)">${text('VS', 0, 0, { font: F.popBold, size: 40, anchor: 'middle', fill: `url(#${id}t)` })}</g>`;
      for (const [nm, nx] of [[t.home.name, hx], [t.away.name, ax]] as Array<[string, number]>) {
        const ln = wrap2(up(nm), 196, 19);
        ln.forEach((l, k) => { b += text(l, nx, y + (ln.length === 2 ? 128 + k * 19 : 136), { font: F.popBold, size: ln.length === 2 ? 17 : 19, anchor: 'middle', fill: '#FFFFFF', maxWidth: 206 }); });
      }
      b += `<rect x="${x + 16}" y="${y + chh - 34}" width="${cw - 32}" height="1.5" fill="${edge}" opacity="0.45"/>`;
      if (t.home.coach || t.away.coach) {
        b += text(t.home.coach ? `@${t.home.coach}` : '—', x + cw / 2 - 18, y + chh - 11, { font: F.popMed, size: 15, anchor: 'end', fill: '#DDE6FF', maxWidth: cw / 2 - 30 });
        b += text('×', x + cw / 2, y + chh - 11, { font: F.popBold, size: 15, anchor: 'middle', fill: acc });
        b += text(t.away.coach ? `@${t.away.coach}` : '—', x + cw / 2 + 18, y + chh - 11, { font: F.popMed, size: 15, fill: '#DDE6FF', maxWidth: cw / 2 - 30 });
      }
    });
    // classificados direto, em hexágonos
    if (s.byes.length) {
      b += slant(cx, byY, 640, 44, `JÁ NAS OITAVAS SEM JOGAR (${s.byes.length})`, 25, '#FFFFFF');
      const gap = perRow === 6 ? 128 : 112, r = perRow === 6 ? 60 : 52;
      s.byes.slice(0, perRow * 2).forEach((sd, i) => {
        const rw = Math.floor(i / perRow), c = i % perRow, inRow = Math.min(perRow, s.byes.length - rw * perRow);
        const hx = cx + (c - (inRow - 1) / 2) * gap, hy = byY + 56 + r + rw * 124;
        let d = '';
        for (let k = 0; k < 6; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 3; d += `${k ? 'L' : 'M'}${(hx + Math.cos(a) * r).toFixed(1)} ${(hy + Math.sin(a) * r).toFixed(1)}`; }
        b += `<path d="${d}Z" fill="none" stroke="${glowC}" stroke-width="8" opacity="0.35" filter="url(#${id}gl)"/><path d="${d}Z" fill="url(#${id}p)" stroke="${edge}" stroke-width="2.2"/>`;
        b += crest(sd.crest, sd.name, hx, hy, r * 1.08);
      });
    }
    // palco da final
    for (let i = 0; i < 4; i++) b += `<ellipse cx="${cx}" cy="${finY + 150}" rx="${240 + i * 90}" ry="${60 + i * 22}" fill="none" stroke="${edge}" stroke-width="${i ? 1.2 : 2.5}" opacity="${(0.5 - i * 0.1).toFixed(2)}"/>`;
    if (icon) b += `<image href="${icon}" x="${cx - 48}" y="${finY}" width="96" height="96" preserveAspectRatio="xMidYMid meet"/>`;
    const fx0 = cx - 180, fx1 = cx + 180, fyT = finY + 96, fh = 82;
    const fp = `M${fx0 + 30} ${fyT} H${fx1 - 30} L${fx1} ${fyT + fh / 2} L${fx1 - 30} ${fyT + fh} H${fx0 + 30} L${fx0} ${fyT + fh / 2} Z`;
    b += `<path d="${fp}" fill="none" stroke="url(#${id}fin)" stroke-width="12" opacity="0.5" filter="url(#${id}gl)"/><path d="${fp}" fill="url(#${id}p)" stroke="url(#${id}fin)" stroke-width="4"/>`;
    b += `<g transform="translate(${cx} ${fyT + 60}) skewX(-9)">${text('FINAL', 0, 0, { font: F.popBold, size: 58, anchor: 'middle', fill: `url(#${id}t)` })}</g>`;
    b += text('As oitavas são sorteadas pelo SM depois da fase preliminar', cx, HH - 24, { font: F.popMed, size: 19, anchor: 'middle', fill: '#FFFFFF', opacity: 0.9 });
    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WW}" height="${HH}" viewBox="0 0 ${WW} ${HH}">${b}</svg>`;
  }

  // ================= PAISAGEM: mata-mata =================
  const id = 'c2t', WW = 1536, HH = 1024, cx = WW / 2;
  const qf = s.phases.find((p) => p.kind === 'qf'), sf = s.phases.find((p) => p.kind === 'sf'), fin = s.phases.find((p) => p.kind === 'final');
  let b = defs(id) + uefaBackdrop(uel, id + 'bg', { w: WW, h: HH, focusY: 200, pick: 2, veil: 0.55, frame: false });
  // cabeçalho central
  if (logo) b += `<image href="${logo}" x="${cx - 110}" y="4" width="220" height="160" preserveAspectRatio="xMidYMid meet"/>`;
  else { if (icon) b += `<image href="${icon}" x="${cx - 62}" y="14" width="124" height="124" preserveAspectRatio="xMidYMid meet"/>`; b += text('EUROPA LEAGUE', cx, 176, { font: F.popBold, size: 30, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 }); }
  b += `<g transform="translate(${cx} 242) skewX(-9)">${text('CHAVEAMENTO', 0, 0, { font: F.popBold, size: 64, anchor: 'middle', fill: `url(#${id}t)` })}</g>`;
  b += text('MATA-MATA', cx, 288, { font: F.popBold, size: 36, anchor: 'middle', fill: acc, tracking: 0.08 });
  const L = (d: string) => `<path d="${d}" fill="none" stroke="${edge}" stroke-width="2.5" opacity="0.9"/>`;
  const score = (t: TieX | null) => (t && t.played && t.hs !== null && t.as !== null ? `${t.hs} - ${t.as}` : '×');
  const penTag = (x: number, y: number, t: TieX | null, short = true) => (t && t.played && t.hp !== null && t.ap !== null ? `<rect x="${x - 60}" y="${y}" width="120" height="28" rx="14" fill="${panB}" stroke="${edge}" stroke-width="1.8"/>` + text(`${short ? 'PÊN.' : 'PÊNALTIS'} ${t.hp} - ${t.ap}`, x, y + 20, { font: F.popBold, size: 15, anchor: 'middle', fill: '#FFFFFF' }) : '');
  const findTie = (ph: typeof qf, a: ChaveSide | null, c: ChaveSide | null): TieX | null => (ph && a && c ? (ph.ties.find((t) => [t.home.id, t.away.id].includes(a.id) && [t.home.id, t.away.id].includes(c.id)) as TieX | undefined) ?? null : null);
  // card de uma fase interna: vencedor + placar; sem vencedor, os dois escudos; sem confronto, "?"
  const slotCard = (x: number, y: number, w: number, h: number, t: TieX | null) => {
    let o = card(id, x, y, w, h, 14);
    const wn = t ? winnerOf(t) : null;
    if (wn) o += crest(wn.crest, wn.name, x + w / 2, y + h * 0.4, h * 0.5) + text(score(t), x + w / 2, y + h - 18, { font: F.black, size: 32, anchor: 'middle', fill: '#FFFFFF' });
    else if (t) o += crest(t.home.crest, t.home.name, x + w * 0.3, y + h * 0.42, h * 0.34) + crest(t.away.crest, t.away.name, x + w * 0.7, y + h * 0.42, h * 0.34) + text(score(t), x + w / 2, y + h - 18, { font: F.black, size: 26, anchor: 'middle', fill: '#FFFFFF' });
    else o += text('?', x + w / 2, y + h * 0.52, { font: F.popBold, size: h * 0.34, anchor: 'middle', fill: '#FFFFFF', opacity: 0.55 }) + text('A DEFINIR', x + w / 2, y + h - 16, { font: F.popBold, size: 13, anchor: 'middle', fill: acc, tracking: 0.08 });
    return o;
  };
  const semi: Record<'L' | 'R', TieX | null> = { L: null, R: null };
  const rW = 232, rH = 96, rY = [318, 456, 594, 732], qW = 122, qH = 126, sW = 122, sH = 132;
  for (const half of ['L', 'R'] as const) {
    const ties = r16.ties.slice(half === 'L' ? 0 : 4, half === 'L' ? 4 : 8) as TieX[];
    const sg = half === 'L' ? 1 : -1;
    const rx = half === 'L' ? 44 : WW - 44 - rW, qx = half === 'L' ? 322 : WW - 322 - qW, sx = half === 'L' ? 494 : WW - 494 - sW;
    b += pillBox(half === 'L' ? 58 : WW - 58 - 220, 266, 220, 34, 'OITAVAS DE FINAL', 17);
    b += pillBox(qx + qW / 2 - 70, 312, 140, 34, 'QUARTAS', 17);
    b += pillBox(sx + sW / 2 - 70, 444, 140, 34, 'SEMIFINAL', 17);
    const cy = rY.map((y) => y + rH / 2);
    ties.forEach((t, i) => {
      const y = rY[i]!;
      b += card(id, rx, y, rW, rH, 14);
      b += dim(t.played && t.winner === 'away', crest(t.home.crest, t.home.name, rx + 52, y + rH / 2, 66)) + dim(t.played && t.winner === 'home', crest(t.away.crest, t.away.name, rx + rW - 52, y + rH / 2, 66));
      b += text(score(t), rx + rW / 2, y + rH / 2 + 24, { font: F.black, size: 32, anchor: 'middle', fill: '#FFFFFF' });
      b += penTag(rx + rW / 2, y + rH - 8, t);
    });
    // linhas oitavas → quartas
    const ex = half === 'L' ? rx + rW : rx, jx = ex + sg * 22;
    const qy = [(cy[0]! + cy[1]!) / 2, (cy[2]! + cy[3]!) / 2];
    const qTop = [366, 640];
    b += L(`M${ex} ${cy[0]} H${jx} V${cy[1]} H${ex} M${ex} ${cy[2]} H${jx} V${cy[3]} H${ex}`);
    b += L(`M${jx} ${qy[0]} H${half === 'L' ? qx : qx + qW} M${jx} ${qy[1]} H${half === 'L' ? qx : qx + qW}`);
    const w = ties.map((t) => winnerOf(t));
    const q1 = findTie(qf, w[0] ?? null, w[1] ?? null), q2 = findTie(qf, w[2] ?? null, w[3] ?? null);
    // cards das quartas centrados na junção de cada par
    const qc = [qy[0]! - qH / 2, qy[1]! - qH / 2];
    void qTop;
    b += slotCard(qx, qc[0]!, qW, qH, q1) + slotCard(qx, qc[1]!, qW, qH, q2);
    // linhas quartas → semi
    const qe = half === 'L' ? qx + qW : qx, qj = qe + sg * 26, sy = (qy[0]! + qy[1]!) / 2;
    b += L(`M${qe} ${qy[0]} H${qj} V${qy[1]} H${qe} M${qj} ${sy} H${half === 'L' ? sx : sx + sW}`);
    const st = findTie(sf, q1 ? winnerOf(q1) : null, q2 ? winnerOf(q2) : null);
    semi[half] = st;
    b += slotCard(sx, sy - sH / 2, sW, sH, st);
    // semi → final
    const se = half === 'L' ? sx + sW : sx;
    b += L(`M${se} ${sy} H${half === 'L' ? 574 : WW - 574}`);
  }
  // centro: taça, FINAL, placar e campeão
  b += chTrophy(cx, 330, 270, uel, id + 'tr');
  const ft = (fin?.ties[0] as TieX | undefined) ?? null;
  const champ = ft ? winnerOf(ft) : null;
  const fx = cx - 194, fw = 388, fyB = 640, fhB = 148;
  b += `<path d="M${cx - 96} 596 H${cx + 96} L${cx + 112} 646 H${cx - 112} Z" fill="${panA}" stroke="${edge}" stroke-width="2.2"/>` + text('FINAL', cx, 636, { font: F.popBold, size: 38, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
  b += card(id, fx, fyB, fw, fhB, 18);
  if (ft) {
    b += crest(ft.home.crest, ft.home.name, fx + 80, fyB + 68, 104) + crest(ft.away.crest, ft.away.name, fx + fw - 80, fyB + 68, 104);
    b += text(ft.played && ft.hs !== null ? `${ft.hs} - ${ft.as}` : '×', cx, fyB + 92, { font: F.black, size: ft.played ? 68 : 56, anchor: 'middle', fill: '#FFFFFF' });
    b += penTag(cx, fyB + fhB - 36, ft, false);
  } else {
    const a = semi.L ? winnerOf(semi.L) : null, c = semi.R ? winnerOf(semi.R) : null;
    if (a) b += crest(a.crest, a.name, fx + 80, fyB + 74, 100); else b += text('?', fx + 80, fyB + 96, { font: F.popBold, size: 60, anchor: 'middle', fill: '#FFFFFF', opacity: 0.5 });
    if (c) b += crest(c.crest, c.name, fx + fw - 80, fyB + 74, 100); else b += text('?', fx + fw - 80, fyB + 96, { font: F.popBold, size: 60, anchor: 'middle', fill: '#FFFFFF', opacity: 0.5 });
    b += text('×', cx, fyB + 92, { font: F.black, size: 56, anchor: 'middle', fill: '#FFFFFF' });
  }
  // campeão
  b += `<g transform="translate(${cx} 826) skewX(-9)">${text('CAMPEÃO', 0, 0, { font: F.popBold, size: 34, anchor: 'middle', fill: `url(#${id}gd)` })}</g>`;
  const cxB = cx - 186, cwB = 372, cyB = 838, chB = 152;
  b += `<rect x="${cxB}" y="${cyB}" width="${cwB}" height="${chB}" rx="18" fill="none" stroke="#FFC93C" stroke-width="10" opacity="0.35" filter="url(#${id}gl)"/><path d="M${cxB + 22} ${cyB} H${cxB + cwB - 22} L${cxB + cwB} ${cyB + 22} V${cyB + chB - 22} L${cxB + cwB - 22} ${cyB + chB} H${cxB + 22} L${cxB} ${cyB + chB - 22} V${cyB + 22} Z" fill="${panB}" stroke="url(#${id}gd)" stroke-width="3.5"/>`;
  // louros: folhas dos dois lados de um ramo curvo
  for (const sg of [-1, 1]) {
    const bx = cx + sg * 104, by0 = cyB + 122;
    const P = (t: number) => ({ x: bx + sg * 34 * Math.sin(t * 1.9), y: by0 - t * 96 });
    let d = '';
    for (let k = 0; k <= 12; k++) { const q = P(k / 12); d += `${k ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }
    b += `<path d="${d}" fill="none" stroke="url(#${id}gd)" stroke-width="3"/>`;
    for (let k = 1; k <= 6; k++) {
      const t = k / 7, q = P(t), q2 = P(t + 0.02), ang = (Math.atan2(q2.y - q.y, q2.x - q.x) * 180) / Math.PI;
      for (const side of [-1, 1]) b += `<ellipse cx="${q.x.toFixed(1)}" cy="${q.y.toFixed(1)}" rx="11" ry="4.5" fill="url(#${id}gd)" transform="rotate(${(ang + side * 38).toFixed(1)} ${q.x.toFixed(1)} ${q.y.toFixed(1)}) translate(${side * 0} 0) translate(9 0)"/>`;
    }
  }
  if (champ) b += crest(champ.crest, champ.name, cx, cyB + 60, 86) + text(up(champ.name), cx, cyB + chB - 18, { font: F.popBold, size: 28, anchor: 'middle', fill: '#FFFFFF', maxWidth: cwB - 60 });
  else b += text('?', cx, cyB + 82, { font: F.popBold, size: 64, anchor: 'middle', fill: '#FFFFFF', opacity: 0.5 }) + text('QUEM LEVA A TAÇA?', cx, cyB + chB - 18, { font: F.popBold, size: 22, anchor: 'middle', fill: '#FFFFFF', tracking: 0.04 });
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WW}" height="${HH}" viewBox="0 0 ${WW} ${HH}">${b}</svg>`;
}

/* ---------- Chaveamento da copa (estilo chave de mata-mata: escudos em placas de escudo, linhas e a final no centro) ---------- */
export function chaveamentoV1Art(s: Extract<ArtSpec, { kind: 'chaveamento' }>): string {
  const uel = s.style === 'uel';
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  const cx = W / 2, acc = uel ? '#FF8A3D' : '#5FE0F0', edge = uel ? '#FF9A4D' : '#6FC3FF', tileF = uel ? '#1C1C1E' : '#1638C8', lineC = uel ? '#FFC9A0' : '#DDE8FF';
  let b = `<defs><linearGradient id="chBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${uel ? '#141414' : '#1A36D6'}"/><stop offset="1" stop-color="${uel ? '#070707' : '#0B1C9A'}"/></linearGradient>
    <linearGradient id="chFin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${uel ? '#FF6A13' : '#3D7BFF'}"/><stop offset="0.5" stop-color="${uel ? '#FFB347' : '#B04DFF'}"/><stop offset="1" stop-color="${uel ? '#FF6A13' : '#FFB020'}"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#chBg)"/>`;
  for (let i = 0; i < 4; i++) b += `<path d="M-40 ${300 + i * 260} C ${W * 0.3} ${220 + i * 240}, ${W * 0.7} ${420 + i * 220}, ${W + 40} ${260 + i * 250}" fill="none" stroke="${uel ? '#FF6A13' : '#5C86FF'}" stroke-width="${i % 2 ? 40 : 14}" opacity="0.08"/>`;
  const tile = (x: number, y: number, w: number, h: number, side: ChaveSide | null, dim = false) => {
    const d = `M${x} ${y} H${x + w} V${y + h * 0.74} L${x + w / 2} ${y + h} L${x} ${y + h * 0.74} Z`;
    let t = `<path d="${d}" fill="${tileF}" stroke="${edge}" stroke-width="2.5" opacity="${dim ? 0.45 : 1}"/>`;
    if (side) t += `<g opacity="${dim ? 0.35 : 1}">${crest(side.crest, side.name, x + w / 2, y + h * 0.44, Math.min(w, h) * 0.66)}</g>`;
    else t += text('?', x + w / 2, y + h * 0.56, { font: F.popBold, size: h * 0.36, anchor: 'middle', fill: '#FFFFFF', opacity: 0.6 });
    return t;
  };
  const logo = !uel ? brandAsset('ucl-icon.png', 'image/png') : brandAsset('uel-icon.png', 'image/png');
  b += text('CHAVEAMENTO', cx, 112, { font: F.popBold, size: 82, anchor: 'middle', fill: '#FFFFFF' });
  b += text(up(s.comp), cx, 160, { font: F.popBold, size: 26, anchor: 'middle', fill: acc, tracking: 0.18 });
  const finalBox = (y: number, sub: string) => {
    let f = '';
    if (logo) f += `<image href="${logo}" x="${cx - 70}" y="${y - 170}" width="140" height="140" preserveAspectRatio="xMidYMid meet"/>`;
    f += `<rect x="${cx - 130}" y="${y}" width="260" height="84" fill="${uel ? '#141414' : '#1430C0'}" stroke="url(#chFin)" stroke-width="5"/>`;
    f += text('FINAL', cx, y + 60, { font: F.popBold, size: 54, anchor: 'middle', fill: '#FFFFFF' });
    if (sub) f += text(sub, cx, y + 120, { font: F.popBold, size: 20, anchor: 'middle', fill: acc, tracking: 0.08, maxWidth: 300 });
    return f;
  };
  const r16 = s.phases.find((p) => p.kind === 'r16');
  if (!r16) {
    // ---- antes do sorteio das oitavas: fase preliminar + classificados direto ----
    const pre = s.phases.find((p) => p.kind === 'pre') ?? s.phases[0];
    if (pre) {
      b += text(`${up(pre.label)}${pre.date ? ` · ${pre.date.slice(8, 10)}/${pre.date.slice(5, 7)}` : ''}`, cx, 230, { font: F.popBold, size: 30, anchor: 'middle', fill: '#FFFFFF', tracking: 0.06 });
      const ties = pre.ties.slice(0, 6), cols = 2, cw = 470, ch = 210;
      ties.forEach((t, i) => {
        const col = i % cols, row = Math.floor(i / cols);
        const x = (col === 0 ? cx - 20 - cw : cx + 20), y = 262 + row * (ch + 22);
        b += `<rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="14" fill="#000000" opacity="0.22"/>`;
        const tw = 120, th = 140;
        b += tile(x + 30, y + 16, tw, th, t.home, t.played && t.winner === 'away') + tile(x + cw - 30 - tw, y + 16, tw, th, t.away, t.played && t.winner === 'home');
        const mid = t.played ? `${t.hs} × ${t.as}` : 'OU';
        b += text(mid, x + cw / 2, y + 100, { font: F.popBold, size: t.played ? 44 : 36, anchor: 'middle', fill: '#FFFFFF' });
        if (t.played && t.hp !== null && t.ap !== null) b += text(`pên. ${t.hp}-${t.ap}`, x + cw / 2, y + 132, { font: F.popBold, size: 18, anchor: 'middle', fill: acc });
        b += text(up(t.home.name), x + 30 + tw / 2, y + 180, { font: F.popBold, size: 17, anchor: 'middle', fill: '#FFFFFF', maxWidth: 190 });
        b += text(up(t.away.name), x + cw - 30 - tw / 2, y + 180, { font: F.popBold, size: 17, anchor: 'middle', fill: '#FFFFFF', maxWidth: 190 });
        if (t.home.coach || t.away.coach) b += text(`${t.home.coach ? '@' + t.home.coach : ''}  ×  ${t.away.coach ? '@' + t.away.coach : ''}`, x + cw / 2, y + 202, { font: F.popMed, size: 14, anchor: 'middle', fill: acc, maxWidth: cw - 30 });
      });
      const rows = Math.ceil(ties.length / cols), yb = 262 + rows * (ch + 22) + 26;
      if (s.byes.length) {
        b += text(`JÁ NAS OITAVAS SEM JOGAR (${s.byes.length})`, cx, yb, { font: F.popBold, size: 26, anchor: 'middle', fill: acc, tracking: 0.08 });
        const per = Math.min(8, Math.ceil(s.byes.length / 2)), bw = 96, bh = 112, gap = 16, x0 = cx - (per * bw + (per - 1) * gap) / 2;
        s.byes.slice(0, per * 2).forEach((sd, i) => { const r = Math.floor(i / per), c = i % per; b += tile(x0 + c * (bw + gap), yb + 20 + r * (bh + 14), bw, bh, sd); });
      }
      const byRows = s.byes.length ? Math.ceil(Math.min(s.byes.length, 16) / Math.min(8, Math.ceil(s.byes.length / 2))) : 0;
      const fy2 = yb + 20 + byRows * 126 + 162;
      if (fy2 + 84 <= H - 54) b += finalBox(fy2, "");
      b += text("As oitavas são sorteadas pelo SM depois da fase preliminar", cx, H - 22, { font: F.popMed, size: 18, anchor: 'middle', fill: '#FFFFFF', opacity: 0.85 });
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
  }
  // ---- árvore: oitavas nas pontas, classificados para as quartas por dentro, final no centro ----
  const qf = s.phases.find((p) => p.kind === 'qf'), sf = s.phases.find((p) => p.kind === 'sf'), fin = s.phases.find((p) => p.kind === 'final');
  const top = 210, bot = H - 40, th = 100, tw = 120, inner = 18;
  const block = 2 * th + inner, gapB = (bot - top - 4 * block) / 3;
  const L = (d: string) => `<path d="${d}" fill="none" stroke="${lineC}" stroke-width="2.5" opacity="0.85"/>`;
  const winnerOf = (t: { home: ChaveSide; away: ChaveSide; winner: 'home' | 'away' | null }) => (t.winner === 'home' ? t.home : t.winner === 'away' ? t.away : null);
  type TieX = { home: ChaveSide; away: ChaveSide; hs: number | null; as: number | null; hp: number | null; ap: number | null; played: boolean; winner: 'home' | 'away' | null };
  // selo com o placar sobre a linha do confronto
  const pill = (x: number, y: number, t: TieX) => {
    if (!t.played || t.hs === null || t.as === null) return '';
    const sc = `${t.hs}-${t.as}`, pen = t.hp !== null && t.ap !== null ? `pên. ${t.hp}-${t.ap}` : '';
    const w = Math.max(70, width(sc, F.popBold, 24) + 24), h = pen ? 50 : 34;
    return `<rect x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" rx="8" fill="#FFFFFF" stroke="${edge}" stroke-width="2"/>` + text(sc, x, y + (pen ? -2 : 9), { font: F.popBold, size: 24, anchor: 'middle', fill: '#0A1A4F' }) + (pen ? text(pen, x, y + 18, { font: F.popBold, size: 13, anchor: 'middle', fill: '#C0392B' }) : '');
  };
  const findTie = (ph: typeof qf, a: ChaveSide | null, c: ChaveSide | null): TieX | null => (ph && a && c ? (ph.ties.find((t) => [t.home.id, t.away.id].includes(a.id) && [t.home.id, t.away.id].includes(c.id)) as TieX | undefined) ?? null : null);
  const sfJoin: Record<string, number[]> = { L: [], R: [] };
  const semiTie: Record<string, TieX | null> = { L: null, R: null };
  for (const half of ['L', 'R'] as const) {
    const ties = r16.ties.slice(half === 'L' ? 0 : 4, half === 'L' ? 4 : 8);
    const xo = half === 'L' ? 30 : W - 30 - tw, xi = half === 'L' ? 260 : W - 260 - tw;
    const qy: number[] = [];
    ties.forEach((t, i) => {
      const y = top + i * (block + gapB);
      b += tile(xo, y, tw, th, t.home, t.played && t.winner === 'away') + tile(xo, y + th + inner, tw, th, t.away, t.played && t.winner === 'home');
      const ex = half === 'L' ? xo + tw : xo, mx = half === 'L' ? xo + tw + 40 : xo - 40;
      const y1 = y + th / 2, y2 = y + th + inner + th / 2, ym = (y1 + y2) / 2;
      b += L(`M${ex} ${y1} H${mx} V${y2} H${ex} M${mx} ${ym} H${half === 'L' ? xi : xi + tw}`);
      b += pill(mx, ym, t as TieX);
      // classificado para as quartas (ou "A ou B" se ainda não jogou)
      const w = winnerOf(t);
      const iy = ym - th / 2;
      if (w) b += tile(xi, iy, tw, th, w);
      else {
        const sw = 62, sh = 74;
        b += tile(xi - 34, iy + 14, sw, sh, t.home) + tile(xi + tw - sw + 34, iy + 14, sw, sh, t.away) + text('OU', xi + tw / 2, iy + 56, { font: F.popBold, size: 19, anchor: 'middle', fill: '#FFFFFF' });
      }
      qy.push(ym);
    });
    // linhas até a semifinal e o centro
    const ex = half === 'L' ? xi + tw : xi, mx = half === 'L' ? xi + tw + 48 : xi - 48, cxL = half === 'L' ? cx - 150 : cx + 150;
    const a = (qy[0]! + qy[1]!) / 2, c2 = (qy[2]! + qy[3]!) / 2;
    b += L(`M${ex} ${qy[0]} H${mx} V${qy[1]} H${ex} M${ex} ${qy[2]} H${mx} V${qy[3]} H${ex}`);
    const mx2 = half === 'L' ? mx + 60 : mx - 60;
    b += L(`M${mx} ${a} H${mx2} V${c2} H${mx} M${mx2} ${(a + c2) / 2} H${cxL}`);
    // quartas: confronto entre os vencedores de cada par de oitavas (só quando o SM sorteou esse cruzamento)
    const w = ties.map((t) => winnerOf(t));
    const q1 = findTie(qf, w[0] ?? null, w[1] ?? null), q2 = findTie(qf, w[2] ?? null, w[3] ?? null);
    if (q1) b += pill(mx, a, q1);
    if (q2) b += pill(mx, c2, q2);
    const s1 = q1 ? winnerOf(q1) : null, s2 = q2 ? winnerOf(q2) : null;
    const st = findTie(sf, s1, s2);
    if (st) semiTie[half] = st;
    sfJoin[half] = [a, c2];
  }
  const fy = (sfJoin.L![0]! + sfJoin.L![1]!) / 2 - 42;
  const champ = fin && fin.ties[0] ? winnerOf(fin.ties[0]) : null;
  b += finalBox(fy, champ ? `CAMPEÃO: ${up(champ.name)}` : fin ? 'DECISÃO DEFINIDA' : sf ? 'SEMIFINAIS EM JOGO' : qf ? 'QUARTAS EM JOGO' : '');
  // semifinais: placar ao lado da caixa da final, cada um do seu lado
  for (const half of ['L', 'R'] as const) { const st = semiTie[half]; if (st) { b += text('SEMI', cx + (half === 'L' ? -200 : 200), fy + 4, { font: F.popBold, size: 14, anchor: 'middle', fill: acc, tracking: 0.1 }) + pill(cx + (half === 'L' ? -200 : 200), fy + 34, st); } }
  const ft = fin?.ties[0] as TieX | undefined;
  if (ft && ft.played && ft.hs !== null) {
    b += `<rect x="${cx - 150}" y="${fy + 140}" width="300" height="${ft.hp !== null ? 118 : 96}" rx="14" fill="${uel ? '#141414' : '#1430C0'}" stroke="url(#chFin)" stroke-width="3"/>`;
    b += crest(ft.home.crest, ft.home.name, cx - 80, fy + 190, 70) + crest(ft.away.crest, ft.away.name, cx + 80, fy + 190, 70);
    b += text(`${ft.hs} - ${ft.as}`, cx, fy + 204, { font: F.popBold, size: 40, anchor: 'middle', fill: '#FFFFFF' });
    if (ft.hp !== null && ft.ap !== null) b += text(`pênaltis ${ft.hp}-${ft.ap}`, cx, fy + 240, { font: F.popBold, size: 18, anchor: 'middle', fill: acc });
  } else if (champ) b += `<g>${crest(champ.crest, champ.name, cx, fy + 210, 120)}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

function confrontoArt(s: Extract<ArtSpec, { kind: 'confronto' }>): string {
  const uel = s.style === 'uel';
  const parts = s.top.split('•').map((t) => t.trim()).filter(Boolean);
  const [wd, dm] = (parts[0] ?? '').split(/\s+/);
  const handle = (s as { brand?: Brand }).brand?.handle ?? '';
  if (s.hs !== null && s.as !== null) {
    const [hl, sub] = postCall(s.home.name, s.away.name, s.hs, s.as);
    return preJogoUnificadoArt({
      uel,
      kicker: `${uel ? 'Europa League' : 'Champions League'} · Pós-jogo · Amistoso`,
      headline: `${hl}!`, sub,
      home: { name: s.home.name, crest: s.home.crest ?? null, coach: s.home.coach },
      away: { name: s.away.name, crest: s.away.crest ?? null, coach: s.away.coach },
      chips: [{ text: 'Pós-jogo · Amistoso' }, { text: verdictChip(s.hs, s.as), gold: true }],
      date: [wd, dm, parts[1] ?? 'Amistoso'].filter((x): x is string => !!x),
      footerL: 'Pré-temporada', footerR: handle, venue: s.venue,
      post: { hs: s.hs, as: s.as, goals: [s.home.goals, s.away.goals], poss: s.poss ?? null, crowd: s.crowd ?? null },
    });
  }
  return preJogoUnificadoArt({
    uel,
    kicker: `${uel ? 'Europa League' : 'Champions League'} · Pré-jogo · Amistoso`,
    headline: preCallLong(s.home.name, s.away.name, s.top, uel, null),
    sub: `${s.home.name} e ${s.away.name} se testam na pré-temporada`,
    home: { name: s.home.name, crest: s.home.crest ?? null, coach: s.home.coach },
    away: { name: s.away.name, crest: s.away.crest ?? null, coach: s.away.coach },
    chips: [{ text: 'Pré-jogo · Amistoso' }, { text: 'Duelo', gold: true }],
    date: [wd, dm, parts[1] ?? 'Amistoso'].filter((x): x is string => !!x),
    footerL: 'Pré-temporada',
    footerR: handle,
    venue: s.venue,
  });
}
/** Versão horizontal antiga (1600×900), mantida para uso futuro. */
export function confrontoWideArt(s: Extract<ArtSpec, { kind: 'confronto' }>): string {
  const BW = 1600, BH = 900, cx = BW / 2;
  const uel = s.style === 'uel';
  const up = (t: string) => t.toLocaleUpperCase('pt-BR');
  let b = '';
  b += uefaBackdrop(uel, 'cfb2', { w: BW, h: BH, focusY: BH * 0.45, crown: false, pick: 1, veil: 0.55 });
  const muted = uel ? '#BDBDBD' : '#B9C8FF';
  const icon = brandAsset(uel ? 'uel-icon.png' : 'ucl-icon.png', 'image/png');
  if (icon) b += `<image href="${icon}" x="${BW - 150}" y="44" width="92" height="92" preserveAspectRatio="xMidYMid meet"/>`;
  b += text(s.top, cx, 128, { font: F.body, size: 34, anchor: 'middle', fill: muted, maxWidth: BW - 400 });
  b += `<rect x="90" y="168" width="${BW - 180}" height="2" fill="#FFFFFF" opacity="0.22"/>`;
  if (s.venue) b += text(s.venue, cx, 262, { font: F.body, size: 32, anchor: 'middle', fill: muted, opacity: 0.85, maxWidth: BW - 300 });
  // linha principal: NOME escudo placar escudo NOME
  const played = s.hs !== null && s.as !== null;
  const score = played ? `${s.hs}-${s.as}` : '×';
  const sf = uel ? F.black : F.popBold;
  const ss = played ? 132 : 110;
  const sw = width(score, sf, ss) / 2 + 30;
  const crH = 136, my = 430;
  const nameFont = uel ? F.black : F.popBold;
  const nameSize = uel ? 120 : 96;
  const maxName = cx - sw - crH - 110;
  const hn = uel ? up(s.home.name) : s.home.name, an = uel ? up(s.away.name) : s.away.name;
  b += text(score, cx, my + ss * 0.35, { font: sf, size: ss, anchor: 'middle', fill: '#FFFFFF' });
  b += crest(s.home.crest, s.home.name, cx - sw - crH * 0.45, my, crH);
  b += crest(s.away.crest, s.away.name, cx + sw + crH * 0.45, my, crH);
  b += text(hn, cx - sw - crH - 24, my + nameSize * 0.35, { font: nameFont, size: nameSize, anchor: 'end', fill: '#FFFFFF', maxWidth: maxName });
  b += text(an, cx + sw + crH + 24, my + nameSize * 0.35, { font: nameFont, size: nameSize, fill: '#FFFFFF', maxWidth: maxName });
  // gols (ou técnicos, antes do jogo)
  const gy = 580, lh = 52;
  if (played && (s.home.goals.length || s.away.goals.length)) {
    b += ballIcon(cx, gy - 12, 18, '#FFFFFF');
    s.home.goals.slice(0, 4).forEach((g, i) => (b += text(g, cx - 46, gy + i * lh, { font: F.bodyBold, size: 36, anchor: 'end', fill: '#FFFFFF', maxWidth: cx - 200 })));
    s.away.goals.slice(0, 4).forEach((g, i) => (b += text(g, cx + 46, gy + i * lh, { font: F.bodyBold, size: 36, fill: '#FFFFFF', maxWidth: cx - 200 })));
  } else if (!played) {
    b += text(s.home.coach ?? '', cx - 46, gy, { font: F.bodyBold, size: 36, anchor: 'end', fill: muted, maxWidth: cx - 200 });
    b += text('×', cx, gy, { font: F.bodyBold, size: 36, anchor: 'middle', fill: muted });
    b += text(s.away.coach ?? '', cx + 46, gy, { font: F.bodyBold, size: 36, fill: muted, maxWidth: cx - 200 });
  }
  if (s.mom) {
    const mt = `Melhor em campo: ${s.mom}`, mc = uel ? '#FF8A3D' : '#FFD84D';
    const mw = width(mt, F.bodyBold, 32);
    let st = '';
    for (let j = 0; j < 10; j++) {
      const a = (j / 10) * Math.PI * 2 - Math.PI / 2, rr = j % 2 ? 7 : 16;
      st += `${j ? 'L' : 'M'}${(cx - mw / 2 - 8 + Math.cos(a) * rr).toFixed(1)} ${(778 + Math.sin(a) * rr).toFixed(1)}`;
    }
    b += `<path d="${st}Z" fill="${mc}"/>` + text(mt, cx + 14, 790, { font: F.bodyBold, size: 32, anchor: 'middle', fill: mc, maxWidth: BW - 300 });
  }
  b += text(up(s.footer), cx, 858, { font: F.bold, size: 28, anchor: 'middle', fill: '#FFFFFF', tracking: 0.16, opacity: 0.8 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${BW}" height="${BH}" viewBox="0 0 ${BW} ${BH}">${b}</svg>`;
}


/* ---------- Mercado do Dia nas ligas Champions: metade Champions (azul) à esquerda, metade Europa (preto e laranja) à direita ---------- */
function mercadoSplitArt(s: Extract<ArtSpec, { kind: 'capa' }>): string {
  const cx = W / 2;
  const star = (x: number, y: number, r: number, op: number) => {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.42 : r; pts.push(`${(x + rr * Math.cos(a)).toFixed(1)},${(y + rr * Math.sin(a)).toFixed(1)}`); }
    return `<polygon points="${pts.join(' ')}" fill="#FFFFFF" opacity="${op}"/>`;
  };
  let b = `<defs>
    <radialGradient id="msBg" cx="50%" cy="38%" r="80%"><stop offset="0" stop-color="#121A2A"/><stop offset="0.6" stop-color="#070A12"/><stop offset="1" stop-color="#030408"/></radialGradient>
    <radialGradient id="msBlue" cx="0%" cy="45%" r="70%"><stop offset="0" stop-color="#1F4FFF" stop-opacity="0.75"/><stop offset="0.5" stop-color="#0E2A9E" stop-opacity="0.35"/><stop offset="1" stop-color="#0E2A9E" stop-opacity="0"/></radialGradient>
    <radialGradient id="msOrg" cx="100%" cy="45%" r="70%"><stop offset="0" stop-color="#FF6A00" stop-opacity="0.7"/><stop offset="0.5" stop-color="#9E3A00" stop-opacity="0.3"/><stop offset="1" stop-color="#9E3A00" stop-opacity="0"/></radialGradient>
    <linearGradient id="msO" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF9A3C"/><stop offset="1" stop-color="#D9480F"/></linearGradient>
    <linearGradient id="msT" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2F7BFF"/><stop offset="0.5" stop-color="#5FA8FF"/><stop offset="1" stop-color="#FF7A1A"/></linearGradient>
    <linearGradient id="msG" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#138A2C"/><stop offset="0.6" stop-color="#2FCB45"/><stop offset="1" stop-color="#8CF25A"/></linearGradient>
    <linearGradient id="msRd" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#A3161A"/><stop offset="0.6" stop-color="#E8332A"/><stop offset="1" stop-color="#FF6A4A"/></linearGradient>
    <linearGradient id="msGrass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0D3B1F" stop-opacity="0"/><stop offset="0.5" stop-color="#0C3019" stop-opacity="0.8"/><stop offset="1" stop-color="#06170C"/></linearGradient>
    <linearGradient id="msBox" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0C1A4A" stop-opacity="0.92"/><stop offset="0.5" stop-color="#090C16" stop-opacity="0.92"/><stop offset="1" stop-color="#3A1806" stop-opacity="0.92"/></linearGradient>
    <filter id="msBlur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="16"/></filter>
    <filter id="msSh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000" flood-opacity="0.6"/></filter>
  </defs>`;
  // estádio à noite
  b += `<rect width="${W}" height="${H}" fill="url(#msBg)"/>`;
  for (let r = 0; r < 6; r++) b += `<path d="M-40 ${420 + r * 46} Q ${cx} ${360 + r * 40} ${W + 40} ${420 + r * 46}" fill="none" stroke="#FFFFFF" stroke-width="2" opacity="${0.05 - r * 0.006}"/>`;
  for (let i = 0; i < 70; i++) { const x = (i * 157) % W, y = 380 + ((i * 89) % 260); b += `<circle cx="${x}" cy="${y}" r="${1 + (i % 3) * 0.6}" fill="#FFE7B0" opacity="${0.12 + (i % 4) * 0.05}"/>`; }
  // lado Champions: brilho azul e estrelas
  b += `<rect width="${W}" height="${H}" fill="url(#msBlue)"/>`;
  [[90, 470, 26], [190, 560, 16], [70, 640, 18], [250, 450, 12], [150, 720, 10], [300, 620, 9], [40, 540, 10], [220, 790, 13]].forEach(([x, y, r], i) => (b += star(x, y, r, 0.85 - i * 0.07)));
  b += `<path d="M-60 900 C 120 760, 260 700, 420 690" fill="none" stroke="#6E9BFF" stroke-width="6" opacity="0.35"/><path d="M-60 950 C 140 820, 300 760, 470 750" fill="none" stroke="#6E9BFF" stroke-width="3" opacity="0.25"/>`;
  // lado Europa: brilho laranja e chevrons
  b += `<rect width="${W}" height="${H}" fill="url(#msOrg)"/>`;
  for (let i = 0; i < 9; i++) { const o = i * 26; b += `<path d="M${W + 60 - o} 380 L${W - 180 - o * 0.6} 600 L${W + 60 - o} 820" fill="none" stroke="url(#msO)" stroke-width="${i % 3 === 0 ? 7 : 3}" opacity="${(0.8 - i * 0.08).toFixed(2)}"/>`; }
  // refletores
  for (const [x, y, r] of [[150, 110, 50], [270, 80, 34], [380, 140, 24], [W - 150, 110, 50], [W - 270, 80, 34], [W - 380, 140, 24]] as const) b += `<circle cx="${x}" cy="${y}" r="${r}" fill="#FFFFFF" opacity="0.45" filter="url(#msBlur)"/><circle cx="${x}" cy="${y}" r="${r * 0.3}" fill="#FFFFFF" opacity="0.95"/>`;
  b += `<rect y="${H * 0.55}" width="${W}" height="${H * 0.45}" fill="url(#msGrass)"/>`;
  // ícones dos dois torneios
  const ucl = brandAsset('ucl-icon.png', 'image/png'), uel = brandAsset('uel-icon.png', 'image/png');
  if (ucl) b += `<image href="${ucl}" x="${PAD - 6}" y="196" width="96" height="96" preserveAspectRatio="xMidYMid meet"/>`;
  if (uel) b += `<image href="${uel}" x="${W - PAD - 90}" y="196" width="96" height="96" preserveAspectRatio="xMidYMid meet"/>`;
  b += text('CHAMPIONS', PAD + 42, 320, { font: F.bold, size: 20, anchor: 'middle', fill: '#BFD3FF', tracking: 0.14 });
  b += text('EUROPA', W - PAD - 42, 320, { font: F.bold, size: 20, anchor: 'middle', fill: '#FFC79A', tracking: 0.14 });
  // data
  const day = up(s.kicker.replace(/^mercado do dia\s*·?\s*/i, '') || s.kicker);
  b += `<rect x="${cx - 110}" y="96" width="220" height="50" rx="25" fill="#FFFFFF" fill-opacity="0.1" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="2"/>`;
  b += text(day, cx, 131, { font: F.bold, size: 26, anchor: 'middle', fill: '#FFFFFF', tracking: 0.16 });
  // setas de transferência (grandes, centradas)
  const ay = 330;
  b += `<g filter="url(#msSh)">`;
  b += `<path d="M${cx - 190} ${ay + 50} C ${cx - 130} ${ay - 50}, ${cx + 40} ${ay - 72}, ${cx + 116} ${ay - 36} L ${cx + 100} ${ay - 92} L ${cx + 214} ${ay - 22} L ${cx + 108} ${ay + 40} L ${cx + 112} ${ay - 4} C ${cx + 34} ${ay - 28}, ${cx - 100} ${ay - 8}, ${cx - 190} ${ay + 50}Z" fill="url(#msG)"/>`;
  b += `<path d="M${cx + 190} ${ay + 60} C ${cx + 130} ${ay + 160}, ${cx - 40} ${ay + 182}, ${cx - 116} ${ay + 146} L ${cx - 100} ${ay + 202} L ${cx - 214} ${ay + 132} L ${cx - 108} ${ay + 70} L ${cx - 112} ${ay + 114} C ${cx - 34} ${ay + 138}, ${cx + 100} ${ay + 118}, ${cx + 190} ${ay + 60}Z" fill="url(#msRd)"/>`;
  b += `</g>`;
  // título
  b += `<g filter="url(#msSh)">`;
  b += text('MERCADO', cx, 720, { font: F.popBold, size: 196, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - 80 });
  b += text('DO DIA', cx, 880, { font: F.popBold, size: 176, anchor: 'middle', fill: 'url(#msT)', maxWidth: W - 120 });
  b += `</g>`;
  b += `<rect x="${cx - 130}" y="914" width="260" height="8" rx="4" fill="url(#msT)"/>`;
  // copy em destaque: a manchete do dia
  const hl = wrap(up(s.headline), F.bold, 50, W - PAD * 2 - 80, 3);
  const boxY = 976, boxH = 64 + hl.length * 56 + (s.sub ? 44 : 0) + 22;
  b += `<rect x="${PAD - 10}" y="${boxY}" width="${W - PAD * 2 + 20}" height="${boxH}" rx="24" fill="url(#msBox)" stroke="url(#msT)" stroke-width="3" filter="url(#msSh)"/>`;
  b += `<rect x="${cx - 150}" y="${boxY - 22}" width="300" height="44" rx="22" fill="url(#msT)"/>`;
  b += text('DESTAQUE DO DIA', cx, boxY + 8, { font: F.bold, size: 22, anchor: 'middle', fill: '#FFFFFF', tracking: 0.16 });
  hl.forEach((l, i) => (b += text(l, cx, boxY + 82 + i * 56, { font: F.bold, size: 50, anchor: 'middle', fill: '#FFFFFF' })));
  if (s.sub) b += text(s.sub, cx, boxY + 82 + hl.length * 56 + 6, { font: F.body, size: 26, anchor: 'middle', fill: '#C9D2DE', maxWidth: W - PAD * 2 - 40 });
  b += text(up(s.footer), PAD, H - 32, { font: F.bold, size: 22, fill: '#FFFFFF', tracking: 0.12, opacity: 0.7 });
  b += text(up((s as { brand?: Brand }).brand?.handle ?? BRAND.handle), W - PAD, H - 32, { font: F.bold, size: 22, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, opacity: 0.7 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${b}</svg>`;
}

/* ---------- Jornal da Rodada: capa de jornal em papel ---------- */
const PAPER = { bg: '#F2EDE3', ink: '#15130F', soft: '#5C564B', rule: '#15130F', box: '#E7E0D2' };

function newspaper(s: Extract<ArtSpec, { kind: 'newspaper' }>): string {
  const P = 56;
  let b = '';
  // cabeçalho
  b += `<rect x="${P}" y="54" width="${W - P * 2}" height="4" fill="${PAPER.rule}"/>`;
  b += text(s.masthead ?? 'DIÁRIO DA BOLA', W / 2, 176, { font: F.black, size: s.masthead && s.masthead.length <= 10 ? 140 : 112, anchor: 'middle', fill: PAPER.ink, tracking: 0.02 });
  b += text(s.tagline ?? 'O JORNAL DA LIGA', W / 2, 204, { font: F.bold, size: 22, anchor: 'middle', fill: C.red, tracking: 0.18 });
  b += `<rect x="${P}" y="222" width="${W - P * 2}" height="2" fill="${PAPER.rule}"/><rect x="${P}" y="270" width="${W - P * 2}" height="4" fill="${PAPER.rule}"/>`;
  b += text(up(s.edition), P, 256, { font: F.bold, size: 26, fill: PAPER.ink, tracking: 0.1, maxWidth: 420 });
  b += text(up(s.date), W - P, 256, { font: F.bold, size: 26, anchor: 'end', fill: PAPER.ink, tracking: 0.1, maxWidth: 420 });
  b += text(BRAND.full, W / 2, 256, { font: F.black, size: 26, anchor: 'middle', fill: C.red, tracking: 0.14 });
  // manchete
  let y = 330;
  const hl = wrap(up(s.headline), F.black, 96, W - P * 2, 3);
  hl.forEach((l, i) => (b += text(l, P, y + 70 + i * 90, { font: F.black, size: 96, fill: PAPER.ink })));
  y += 70 + (hl.length - 1) * 90 + 26;
  // faixa com escudos e placar
  if (s.win && s.lose && s.score) {
    b += `<rect x="${P}" y="${y}" width="${W - P * 2}" height="150" fill="${PAPER.ink}"/>`;
    b += crest(s.win.crest, s.win.name, P + 90, y + 75, 110);
    b += crest(s.lose.crest, s.lose.name, W - P - 90, y + 75, 110);
    b += text(s.score, W / 2, y + 104, { font: F.black, size: 100, anchor: 'middle', fill: PAPER.bg });
    b += text(up(s.win.name), P + 170, y + 86, { font: F.bold, size: 34, fill: PAPER.bg, maxWidth: W / 2 - P - 260 });
    b += text(up(s.lose.name), W - P - 170, y + 86, { font: F.bold, size: 34, anchor: 'end', fill: '#B9B2A4', maxWidth: W / 2 - P - 260 });
    y += 150;
  }
  const sl = wrap(s.sub, F.bodyBold, 32, W - P * 2, 2);
  sl.forEach((l, i) => (b += text(l, P, y + 52 + i * 42, { font: F.bodyBold, size: 32, fill: PAPER.ink })));
  y += 52 + sl.length * 42 + 10;
  // duas colunas
  const colW = (W - P * 2 - 40) / 2;
  const x2 = P + colW + 40;
  b += `<rect x="${P}" y="${y}" width="${W - P * 2}" height="2" fill="${PAPER.rule}"/><rect x="${P + colW + 19}" y="${y + 20}" width="2" height="${H - 120 - y - 20}" fill="${PAPER.rule}" opacity="0.4"/>`;
  y += 48;
  b += text(s.notesTitle ?? 'GIRO DA RODADA', P, y, { font: F.black, size: 34, fill: C.red, tracking: 0.06 });
  b += text('CLASSIFICADOS', x2, y, { font: F.black, size: 34, fill: C.red, tracking: 0.06 });
  const maxY = H - 130;
  let ly = y + 24;
  for (const n of s.notes) {
    const ls = wrap(n, F.body, 25, colW, 4);
    if (ly + ls.length * 31 + 10 > maxY) break;
    ls.forEach((l, i) => (b += text(l, P, ly + 28 + i * 31, { font: F.body, size: 25, fill: PAPER.ink })));
    ly += ls.length * 31 + 18;
  }
  let ry = y + 24;
  for (const a of s.ads) {
    const ls = wrap(a, F.body, 22, colW - 32, 4);
    const h = ls.length * 27 + 28;
    if (ry + h > maxY - 8) break;
    b += `<rect x="${x2}" y="${ry + 4}" width="${colW}" height="${h}" fill="${PAPER.box}" stroke="${PAPER.ink}" stroke-width="2"/>`;
    ls.forEach((l, i) => (b += text(l, x2 + 16, ry + 32 + i * 27, { font: i === 0 ? F.bodyBold : F.body, size: 22, fill: PAPER.ink })));
    ry += h + 12;
  }
  if (s.question && ry + 100 < maxY) {
    b += text(s.questionTitle ?? 'PERGUNTA DO DIA', x2, ry + 34, { font: F.black, size: 28, fill: PAPER.ink, tracking: 0.06 });
    wrap(s.question, F.bodyBold, 24, colW, 3).forEach((l, i) => (b += text(l, x2, ry + 70 + i * 30, { font: F.bodyBold, size: 24, fill: PAPER.ink })));
  }
  b += `<rect x="${P}" y="${H - 98}" width="${W - P * 2}" height="4" fill="${PAPER.rule}"/>`;
  b += text(up(s.footer), P, H - 50, { font: F.bold, size: 24, fill: PAPER.soft, tracking: 0.1, maxWidth: W - P * 2 - 260 });
  b += text(BRAND.full, W - P, H - 50, { font: F.black, size: 26, anchor: 'end', fill: C.red, tracking: 0.1 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${PAPER.bg}"/>${b}</svg>`;
}

/* ---------- Classificados da Bola: identidade Donos da Bola (estádio, selo e cards) ---------- */
const AD_COLOR: Record<string, string> = { VENDE: '#FFD23F', DOA: '#FFD23F', TROCA: '#C9A7FF', ALUGA: '#C9A7FF', PROCURA: '#FF6B6B', DESAPARECID: '#FF6B6B', PERDEU: '#FF6B6B', ACHADOS: '#FF6B6B', PRECISA: '#FF8A3D', CONTRATA: '#FF8A3D', OFERECE: '#2FD07F', RECOMPENSA: '#FF6B6B' };
const adColor = (tipo: string) => Object.entries(AD_COLOR).find(([k]) => up(tipo).startsWith(k))?.[1] ?? '#FFD23F';

function classifiedsArt(s: Extract<ArtSpec, { kind: 'classifieds' }>): string {
  const accent = '#FFD23F';
  let b = '';
  // topo: marca à esquerda, rodada à direita (como o Craque da Rodada)
  b += brandAvatar(PAD + 34, 86, 38);
  b += text(BRAND.full, PAD + 88, 102, { font: F.black, size: 42, fill: '#FFFFFF', tracking: 0.02 });
  b += text(up(s.edition), W - PAD, 102, { font: F.black, size: 36, anchor: 'end', fill: '#FFFFFF', tracking: 0.06 });
  // chapéu + selo inclinado
  const kicker = up(s.title);
  const kw = width(kicker, F.bold, 30, 0.12) + 40;
  const ky = 196;
  b += `<rect x="${PAD}" y="${ky}" width="${kw}" height="48" rx="24" fill="url(#brand)"/>`;
  b += text(kicker, PAD + 20, ky + 35, { font: F.bold, size: 30, fill: '#fff', tracking: 0.12 });
  const eu = emojiUri('📌');
  const stick = 'ANÚNCIOS';
  const sw = width(stick, F.black, 30, 0.06) + (eu ? 74 : 36);
  const sx = Math.min(PAD + kw + 18, W - PAD - sw);
  b += `<g transform="rotate(-4 ${sx + sw / 2} ${ky + 24})"><rect x="${sx}" y="${ky - 2}" width="${sw}" height="52" rx="10" fill="${accent}"/>`;
  if (eu) b += `<image href="${eu}" x="${sx + 14}" y="${ky + 8}" width="32" height="32"/>`;
  b += text(stick, sx + (eu ? 56 : 18), ky + 36, { font: F.black, size: 30, fill: '#0A0D12', tracking: 0.06 }) + '</g>';
  // manchete
  b += text('CLASSIFICADOS', PAD, 372, { font: F.black, size: 132, fill: '#FFFFFF', maxWidth: W - PAD * 2 });
  b += text('DA BOLA', PAD, 470, { font: F.black, size: 110, fill: accent });
  b += text('ANÚNCIOS PAGOS COM PONTOS PERDIDOS', W - PAD, 462, { font: F.bold, size: 24, anchor: 'end', fill: '#D5DBE3', tracking: 0.1 });
  b += `<rect x="${PAD}" y="494" width="120" height="8" rx="4" fill="${accent}"/><rect x="${PAD + 128}" y="494" width="60" height="8" rx="4" fill="#8E2DE2"/>`;
  // cards em duas colunas
  const ads = s.ads.slice(0, 6);
  const top = 532;
  const bottom = H - 104;
  const gap = 18;
  const rows = Math.max(1, Math.ceil(ads.length / 2));
  const cw = (W - PAD * 2 + 32 - gap) / 2;
  const ch = Math.min(250, (bottom - top - gap * (rows - 1)) / rows);
  ads.forEach((a, i) => {
    const x = PAD - 16 + (i % 2) * (cw + gap);
    const y = top + Math.floor(i / 2) * (ch + gap);
    const col = adColor(a.tipo);
    b += `<rect x="${x}" y="${y}" width="${cw}" height="${ch}" rx="22" fill="#0A0D12" fill-opacity="0.84" stroke="#FFFFFF" stroke-opacity="0.08"/>`;
    b += `<rect x="${x}" y="${y + 18}" width="6" height="${ch - 36}" rx="3" fill="${col}"/>`;
    const tw = width(up(a.tipo), F.black, 28, 0.06) + 28;
    b += `<rect x="${x + 22}" y="${y + 18}" width="${Math.min(tw, cw - 110)}" height="40" rx="8" fill="${col}"/>`;
    b += text(up(a.tipo), x + 36, y + 48, { font: F.black, size: 28, fill: '#0A0D12', tracking: 0.06, maxWidth: cw - 138 });
    if (a.crest) b += crest(a.crest, a.name ?? '', x + cw - 46, y + 40, 52);
    const maxL = Math.max(2, Math.floor((ch - 90) / 32));
    wrap(a.text, F.body, 26, cw - 50, maxL).forEach((l, k) => (b += text(l, x + 24, y + 96 + k * 32, { font: F.body, size: 26, fill: '#E6EAF0' })));
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.09 0"/></filter>
    <pattern id="dots" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#FFFFFF" fill-opacity="0.07"/></pattern>
    <linearGradient id="dotfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient>
    <mask id="dotmask"><rect width="${W}" height="${H}" fill="url(#dotfade)"/></mask>
    <linearGradient id="shadeAds" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070A" stop-opacity="0.62"/><stop offset="0.3" stop-color="#05070A" stop-opacity="0.2"/><stop offset="0.45" stop-color="#05070A" stop-opacity="0.65"/><stop offset="1" stop-color="#05070A" stop-opacity="0.95"/></linearGradient>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="url(#shadeAds)"/>
  <rect width="${W}" height="${H}" fill="url(#dots)" mask="url(#dotmask)"/>
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  ${b}
  <rect x="${PAD}" y="${H - 80}" width="${W - PAD * 2}" height="2" fill="#FFFFFF" fill-opacity="0.15"/>
  ${text(up(s.footer), PAD, H - 36, { font: F.bold, size: 26, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 240 })}
  ${text(BRAND.handle, W - PAD, H - 36, { font: F.black, size: 26, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/* ---------- Classificados da Bola (meme): anúncio de "marketplace" zoando um clube ---------- */
const starPath = (cx: number, cy: number, r: number) => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
};

function classifiedMemeArt(s: Extract<ArtSpec, { kind: 'classifiedMeme' }>): string {
  // cada divisão com a sua cara: 1ª = folheto branco "elite", 2ª = papel amarelado de jornal de bairro
  const T = s.tier === 2
    ? { paper: '#F2E2A4', ink: '#1A1408', soft: '#6B5A2A', line: '#D9C47F', accent: '#FF8A3D', ribbon: '#1A1408', ribbonInk: '#F2E2A4', sticker: 'QUEIMA DE ESTOQUE', emoji: '🧯', price: '#C2185B', cta: '#1A1408', tag: '2ª DIVISÃO · SEGUNDA MÃO' }
    : { paper: '#F7F4EE', ink: '#0A0D12', soft: '#5B6472', line: '#E3DED3', accent: '#FFD23F', ribbon: '#D32F2F', ribbonInk: '#FFFFFF', sticker: 'OFERTA RELÂMPAGO', emoji: '🔥', price: '#7B2FF7', cta: '#7B2FF7', tag: '1ª DIVISÃO · ARTIGO DE LUXO' };
  const m = s.main;
  const hx = (x: string | undefined, d: string) => (!x ? d : x.startsWith('#') ? x : kitHex(x));
  const [c1, c2] = [hx(m.colors[0], '#8E2DE2'), hx(m.colors[1] ?? m.colors[0], '#0A0D12')];
  let b = '';
  b += brandAvatar(PAD + 34, 86, 38);
  b += text(BRAND.full, PAD + 88, 102, { font: F.black, size: 42, fill: '#FFFFFF', tracking: 0.02 });
  b += text(up(s.edition), W - PAD, 102, { font: F.black, size: 36, anchor: 'end', fill: '#FFFFFF', tracking: 0.06 });
  const kicker = up(`Classificados · ${s.title}`);
  const kw = width(kicker, F.bold, 28, 0.12) + 40;
  const ky = 160;
  b += `<rect x="${PAD}" y="${ky}" width="${kw}" height="46" rx="23" fill="url(#brand)"/>`;
  b += text(kicker, PAD + 20, ky + 33, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12 });
  const eu = emojiUri(T.emoji);
  const sw = width(T.sticker, F.black, 28, 0.06) + (eu ? 70 : 34);
  const sx = Math.min(PAD + kw + 16, W - PAD - sw);
  b += `<g transform="rotate(-4 ${sx + sw / 2} ${ky + 23})"><rect x="${sx}" y="${ky - 2}" width="${sw}" height="50" rx="6" fill="${T.accent}"/>`;
  if (eu) b += `<image href="${eu}" x="${sx + 13}" y="${ky + 7}" width="30" height="30"/>`;
  b += text(T.sticker, sx + (eu ? 52 : 17), ky + 34, { font: F.black, size: 28, fill: '#0A0D12', tracking: 0.06 }) + '</g>';

  // ===== o anúncio impresso, colado com fita =====
  const cx = PAD - 8, cy = 246, cwid = W - PAD * 2 + 16;
  let card = '';
  const ph = 300;
  // "foto": cor sólida do clube com listras de camisa (nada de degradê liso)
  card += `<clipPath id="ph"><rect x="${cx + 18}" y="${cy + 18}" width="${cwid - 36}" height="${ph}" rx="6"/></clipPath>`;
  card += `<g clip-path="url(#ph)"><rect x="${cx}" y="${cy}" width="${cwid}" height="${ph + 40}" fill="${c1}"/><rect x="${cx}" y="${cy}" width="${cwid}" height="${ph + 40}" fill="url(#stripes)"/><rect x="${cx}" y="${cy}" width="${cwid}" height="${ph + 40}" fill="url(#vig)"/></g>`;
  card += crest(m.crest ?? null, m.name, W / 2, cy + 18 + ph / 2, 196);
  // etiqueta do tipo, recortada torta
  const tw = width(up(m.tipo), F.black, 46, 0.06) + 44;
  card += `<g transform="rotate(-7 ${cx + 40 + tw / 2} ${cy + 60})"><rect x="${cx + 36}" y="${cy + 34}" width="${tw}" height="64" fill="${T.ribbon}"/>`;
  card += text(up(m.tipo), cx + 36 + tw / 2, cy + 82, { font: F.black, size: 46, anchor: 'middle', fill: T.ribbonInk, tracking: 0.06 }) + '</g>';
  // carimbo da zoeira (contorno, como carimbo de borracha)
  const st = up(m.aviso);
  const stw = Math.min(width(st, F.black, 30, 0.06) + 40, 560);
  const stx = cx + cwid - stw - 40, sty = cy + ph - 64;
  card += `<g transform="rotate(5 ${stx + stw / 2} ${sty + 26})" opacity="0.95"><rect x="${stx}" y="${sty}" width="${stw}" height="56" rx="4" fill="${T.paper}" stroke="#D32F2F" stroke-width="5"/>`;
  card += text(st, stx + stw / 2, sty + 39, { font: F.black, size: 30, anchor: 'middle', fill: '#D32F2F', tracking: 0.06, maxWidth: stw - 30 }) + '</g>';
  // título e detalhe
  let y = cy + 18 + ph + 70;
  const tl = wrap(up(m.produto), F.black, 62, cwid - 80, 2);
  tl.forEach((l, i) => (card += text(l, cx + 40, y + i * 60, { font: F.black, size: 62, fill: T.ink })));
  y += 60 * tl.length - 6;
  card += text(m.detalhe, cx + 40, y + 12, { font: F.bodyBold, size: 32, fill: T.soft, maxWidth: cwid - 80 });
  // preço: etiqueta de papel torta, valor antigo riscado à mão
  y += 70;
  card += text('DE R$ 50 MILHÕES', cx + 40, y + 8, { font: F.bold, size: 28, fill: T.soft });
  const ow = width('DE R$ 50 MILHÕES', F.bold, 28);
  card += `<path d="M${cx + 36} ${y - 2} L${cx + 44 + ow} ${y - 12}" stroke="#D32F2F" stroke-width="4" stroke-linecap="round"/>`;
  card += text('-99%', cx + 56 + ow, y + 8, { font: F.black, size: 30, fill: '#D32F2F' });
  const pw = Math.min(width(up(m.preco), F.black, 58) + 56, cwid - 80);
  card += `<g transform="rotate(-2.5 ${cx + 40 + pw / 2} ${y + 62})"><path d="M${cx + 40} ${y + 26} h${pw - 24} l24 36 l-24 36 h${-(pw - 24)} Z" fill="${T.accent}"/><circle cx="${cx + 40 + pw - 30}" cy="${y + 62}" r="7" fill="${T.paper}"/>`;
  card += text(up(m.preco), cx + 62, y + 84, { font: F.black, size: 58, fill: '#0A0D12', maxWidth: pw - 70 }) + '</g>';
  // vendedor
  y += 124;
  card += `<rect x="${cx + 34}" y="${y}" width="${cwid - 68}" height="2" fill="${T.line}"/>`;
  card += crest(m.crest ?? null, m.name, cx + 72, y + 54, 46);
  card += text(`VENDEDOR: ${m.coach ? `@${up(m.coach)}` : up(m.name)}`, cx + 112, y + 46, { font: F.black, size: 30, fill: T.ink, maxWidth: cwid - 470 });
  card += text(up(m.name), cx + 112, y + 78, { font: F.bold, size: 22, fill: T.soft, tracking: 0.08 });
  for (let i = 0; i < 5; i++) card += `<polygon points="${starPath(cx + cwid - 262 + i * 40, y + 44, 17)}" fill="${i < Math.round(m.rating) ? '#F5B301' : T.line}"/>`;
  card += text(m.rating.toFixed(1).replace('.', ','), cx + cwid - 40, y + 54, { font: F.black, size: 36, anchor: 'end', fill: T.ink });
  card += text(m.rating <= 2 ? 'VENDEDOR NÃO RECOMENDADO' : m.rating >= 4.5 ? 'VENDEDOR TOP DA LIGA' : 'VENDEDOR MEIA BOCA', cx + cwid - 40, y + 84, { font: F.bold, size: 20, anchor: 'end', fill: m.rating <= 2 ? '#D32F2F' : '#1B9E5A', tracking: 0.06 });
  // botões chapados
  const by = y + 112;
  const bw = (cwid - 80 - 16) / 2;
  card += `<rect x="${cx + 40}" y="${by}" width="${bw}" height="62" rx="10" fill="${T.cta}"/>`;
  card += text('COMPRAR AGORA', cx + 40 + bw / 2, by + 42, { font: F.black, size: 30, anchor: 'middle', fill: '#FFFFFF', tracking: 0.06 });
  card += `<rect x="${cx + 56 + bw}" y="${by}" width="${bw}" height="62" rx="10" fill="none" stroke="${T.cta}" stroke-width="3"/>`;
  card += text('CHAMAR NO GRUPO', cx + 56 + bw * 1.5, by + 42, { font: F.black, size: 30, anchor: 'middle', fill: T.cta, tracking: 0.06 });
  const ch = by + 62 + 30 - cy;
  // sombra, papel com textura, fitas
  const rot = s.tier === 2 ? 1.2 : -1.2;
  b += `<g transform="rotate(${rot} ${W / 2} ${cy + ch / 2})">`;
  b += `<rect x="${cx + 8}" y="${cy + 12}" width="${cwid}" height="${ch}" rx="6" fill="#000" opacity="0.35"/><rect x="${cx + 4}" y="${cy + 6}" width="${cwid}" height="${ch}" rx="6" fill="#000" opacity="0.25"/>`;
  b += `<rect x="${cx}" y="${cy}" width="${cwid}" height="${ch}" rx="6" fill="${T.paper}"/>`;
  b += card;
  b += `<rect x="${cx + 70}" y="${cy - 22}" width="150" height="44" fill="#EDE6D3" opacity="0.82" transform="rotate(-8 ${cx + 145} ${cy})"/>`;
  b += `<rect x="${cx + cwid - 220}" y="${cy - 22}" width="150" height="44" fill="#EDE6D3" opacity="0.82" transform="rotate(7 ${cx + cwid - 145} ${cy})"/>`;
  b += '</g>';
  // outros anúncios + selo da divisão
  const oy = cy + ch + 34;
  b += text(T.tag, PAD, oy + 8, { font: F.black, size: 24, fill: T.accent, tracking: 0.1 });
  if (s.others.length) {
    const ow2 = (W - PAD * 2 - 24) / 3;
    s.others.slice(0, 3).forEach((o, i) => {
      const x = PAD + i * (ow2 + 12);
      b += `<rect x="${x}" y="${oy + 22}" width="${ow2}" height="96" rx="12" fill="#0A0D12" fill-opacity="0.86" stroke="#FFFFFF" stroke-opacity="0.1"/>`;
      b += crest(o.crest ?? null, o.name, x + 44, oy + 70, 50);
      b += text(up(o.tipo), x + 82, oy + 60, { font: F.black, size: 24, fill: adColor(o.tipo), tracking: 0.06, maxWidth: ow2 - 96 });
      wrap(o.produto, F.body, 20, ow2 - 96, 2).forEach((l, k) => (b += text(l, x + 82, oy + 86 + k * 22, { font: F.body, size: 20, fill: '#E6EAF0' })));
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <pattern id="stripes" width="90" height="90" patternUnits="userSpaceOnUse" patternTransform="rotate(0)"><rect width="45" height="90" fill="${c2}" fill-opacity="0.55"/></pattern>
    <radialGradient id="vig" cx="0.5" cy="0.5" r="0.75"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.45"/></radialGradient>
    <filter id="soft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="14"/></filter>
    <filter id="paper" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="3" seed="3" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.3  0 0 0 0 0.2  0 0 0 0.16 0"/></filter>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.11 0"/></filter>
    <linearGradient id="shadeAds" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070A" stop-opacity="0.62"/><stop offset="0.3" stop-color="#05070A" stop-opacity="0.25"/><stop offset="0.7" stop-color="#05070A" stop-opacity="0.7"/><stop offset="1" stop-color="#05070A" stop-opacity="0.95"/></linearGradient>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="url(#shadeAds)"/>
  ${b}
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  <rect x="${PAD}" y="${H - 80}" width="${W - PAD * 2}" height="2" fill="#FFFFFF" fill-opacity="0.15"/>
  ${text(up(s.footer), PAD, H - 36, { font: F.bold, size: 26, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 240 })}
  ${text(BRAND.handle, W - PAD, H - 36, { font: F.black, size: 26, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/* ---------- Plantão do Setorista: "telejornal" de boato, na identidade Donos da Bola ---------- */
function rumorArt(s: Extract<ArtSpec, { kind: 'rumor' }>): string {
  const T = s.tier === 2 ? { hot: '#FF6A00', bar: '#1A1408', sticker: 'SÉRIE B URGENTE' } : { hot: '#E53935', bar: '#0A0D12', sticker: 'URGENTE' };
  const m = s.main;
  const hx = (x: string | undefined, d: string) => (!x ? d : x.startsWith('#') ? x : kitHex(x));
  const [c1, c2] = [hx(m.colors[0], '#8E2DE2'), hx(m.colors[1] ?? m.colors[0], '#0A0D12')];
  let b = '';
  b += brandAvatar(PAD + 34, 86, 38);
  b += text(BRAND.full, PAD + 88, 102, { font: F.black, size: 42, fill: '#FFFFFF', tracking: 0.02 });
  b += text(up(s.edition), W - PAD, 102, { font: F.black, size: 36, anchor: 'end', fill: '#FFFFFF', tracking: 0.06 });
  const kicker = up(`Plantão do Setorista · ${s.title}`);
  const kw = width(kicker, F.bold, 28, 0.12) + 40;
  const ky = 160;
  b += `<rect x="${PAD}" y="${ky}" width="${kw}" height="46" rx="23" fill="url(#brand)"/>`;
  b += text(kicker, PAD + 20, ky + 33, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12 });
  const eu = emojiUri('🚨');
  const sw = width(T.sticker, F.black, 28, 0.06) + (eu ? 70 : 34);
  const sx = Math.min(PAD + kw + 16, W - PAD - sw);
  b += `<g transform="rotate(-4 ${sx + sw / 2} ${ky + 23})"><rect x="${sx}" y="${ky - 2}" width="${sw}" height="50" rx="6" fill="${T.hot}"/>`;
  if (eu) b += `<image href="${eu}" x="${sx + 13}" y="${ky + 7}" width="30" height="30"/>`;
  b += text(T.sticker, sx + (eu ? 52 : 17), ky + 34, { font: F.black, size: 28, fill: '#FFFFFF', tracking: 0.06 }) + '</g>';

  // "tela da TV": cores do clube em listras, escudo, AO VIVO
  const tx = PAD - 16, ty = 236, tw = W - PAD * 2 + 32, th = 420;
  b += `<clipPath id="tv"><rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="16"/></clipPath>`;
  b += `<g clip-path="url(#tv)"><rect x="${tx}" y="${ty}" width="${tw}" height="${th}" fill="${c1}"/><rect x="${tx}" y="${ty}" width="${tw}" height="${th}" fill="url(#stripes)"/><rect x="${tx}" y="${ty}" width="${tw}" height="${th}" fill="url(#scan)"/><rect x="${tx}" y="${ty}" width="${tw}" height="${th}" fill="url(#vig)"/></g>`;
  b += `<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="16" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="2"/>`;
  b += crest(m.crest ?? null, m.name, W / 2, ty + th / 2 - 10, 230);
  b += `<rect x="${tx + 24}" y="${ty + 24}" width="150" height="44" rx="6" fill="${T.hot}"/><circle cx="${tx + 48}" cy="${ty + 46}" r="8" fill="#FFFFFF"/>`;
  b += text('AO VIVO', tx + 64, ty + 56, { font: F.black, size: 28, fill: '#FFFFFF', tracking: 0.08 });
  b += text(up(m.name), tx + tw - 24, ty + 56, { font: F.black, size: 28, anchor: 'end', fill: '#FFFFFF', tracking: 0.08, maxWidth: tw - 240 });

  // tarja do telejornal: BOATO + manchete
  const ly = ty + th - 40;
  const lines = wrap(up(m.manchete), F.black, 54, tw - 70, 2);
  const lh = 30 + lines.length * 56;
  b += `<rect x="${tx}" y="${ly}" width="210" height="52" fill="${T.hot}"/>`;
  b += text('BOATO', tx + 105, ly + 38, { font: F.black, size: 36, anchor: 'middle', fill: '#FFFFFF', tracking: 0.12 });
  b += text(up(m.tag), tx + 228, ly + 38, { font: F.black, size: 26, fill: '#FFD23F', tracking: 0.1, maxWidth: tw - 250 });
  b += `<rect x="${tx}" y="${ly + 52}" width="${tw}" height="${lh}" fill="#FFFFFF"/>`;
  lines.forEach((l, i) => (b += text(l, tx + 32, ly + 52 + 64 + i * 56, { font: F.black, size: 54, fill: '#0A0D12' })));
  // linha de baixo: o boato completo, tipo letreiro
  const ry = ly + 52 + lh;
  const rl = wrap(m.text, F.body, 26, tw - 64, 3);
  b += `<rect x="${tx}" y="${ry}" width="${tw}" height="${28 + rl.length * 34}" fill="${T.bar}"/>`;
  rl.forEach((l, i) => (b += text(l, tx + 32, ry + 40 + i * 34, { font: F.body, size: 26, fill: '#E6EAF0' })));
  // medidor de credibilidade
  const cy2 = ry + 28 + rl.length * 34 + 46;
  b += text('CREDIBILIDADE', PAD, cy2 + 6, { font: F.black, size: 26, fill: '#FFFFFF', tracking: 0.1 });
  for (let i = 0; i < 10; i++) b += `<rect x="${PAD + 230 + i * 46}" y="${cy2 - 20}" width="38" height="30" rx="4" fill="${i <= m.cred ? T.hot : '#FFFFFF'}" fill-opacity="${i <= m.cred ? 1 : 0.16}"/>`;
  b += text(`${m.cred + 1}/10`, W - PAD, cy2 + 6, { font: F.black, size: 34, anchor: 'end', fill: '#FFFFFF' });
  // outros boatos
  const oy = cy2 + 40;
  if (s.others.length) {
    b += text('OUTROS BOATOS', PAD, oy + 14, { font: F.black, size: 24, fill: '#FFD23F', tracking: 0.12 });
    s.others.slice(0, 3).forEach((o, i) => {
      const y = oy + 30 + i * 62;
      if (y + 52 > H - 96) return;
      b += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="52" rx="10" fill="#0A0D12" fill-opacity="0.82"/>`;
      b += crest(o.crest ?? null, o.name, PAD + 14, y + 26, 36);
      b += text(up(o.manchete), PAD + 46, y + 36, { font: F.black, size: 24, fill: '#FFFFFF', maxWidth: W - PAD * 2 - 60 });
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <pattern id="stripes" width="90" height="90" patternUnits="userSpaceOnUse"><rect width="45" height="90" fill="${c2}" fill-opacity="0.5"/></pattern>
    <pattern id="scan" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="2" fill="#000" fill-opacity="0.18"/></pattern>
    <radialGradient id="vig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/></radialGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.11 0"/></filter>
    <linearGradient id="shadeAds" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070A" stop-opacity="0.62"/><stop offset="0.3" stop-color="#05070A" stop-opacity="0.3"/><stop offset="0.7" stop-color="#05070A" stop-opacity="0.75"/><stop offset="1" stop-color="#05070A" stop-opacity="0.95"/></linearGradient>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="url(#shadeAds)"/>
  ${b}
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  <rect x="${PAD}" y="${H - 80}" width="${W - PAD * 2}" height="2" fill="#FFFFFF" fill-opacity="0.15"/>
  ${text('NOTÍCIAS INVENTADAS · ZOEIRA DA LIGA', PAD, H - 36, { font: F.bold, size: 24, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 260 })}
  ${text(BRAND.handle, W - PAD, H - 36, { font: F.black, size: 26, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/* ---------- Manchetes: lista de manchetes sensacionalistas ---------- */
function headlinesArt(s: Extract<ArtSpec, { kind: 'headlines' }>): string {
  const { top } = frame(s, '');
  let y = top;
  let body = '';
  for (const it of s.items.slice(0, 5)) {
    const hl = wrap(up(it.text), F.black, 50, W - PAD * 2 - 150, 2);
    const sl = wrap(it.sub, F.body, 27, W - PAD * 2 - 150, 1);
    const h = 40 + hl.length * 50 + sl.length * 34 + 22;
    if (y + h > H - 118) break;
    body += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="${h}" rx="20" fill="${C.panel}"/>`;
    body += `<rect x="${PAD - 16}" y="${y}" width="10" height="${h}" rx="5" fill="${C.red}"/>`;
    if (it.club) body += crest(it.club.crest, it.club.name, PAD + 50, y + h / 2, Math.min(92, h - 30));
    const tx = PAD + (it.club ? 120 : 20);
    hl.forEach((l, i) => (body += text(l, tx, y + 74 + i * 50, { font: F.black, size: 50, fill: C.text })));
    sl.forEach((l, i) => (body += text(l, tx, y + 74 + hl.length * 50 + 4 + i * 34, { font: F.body, size: 27, fill: C.muted })));
    y += h + 16;
  }
  return frame(s, body).svg;
}

/* ---------- Meme: post em card branco ---------- */
function meme(s: Extract<ArtSpec, { kind: 'meme' }>): string {
  let body = '';
  const cx = PAD - 16;
  const cw = W - PAD * 2 + 32;
  const paras = s.text.split('\n').filter(Boolean);
  const size = 60;
  const lines: string[][] = paras.map((p) => wrap(p, F.bodyBold, size, cw - 100, 4));
  const total = lines.reduce((t, l) => t + l.length, 0);
  const lh = size * 1.22;
  const textH = total * lh + (paras.length - 1) * 28;
  const ch = Math.max(560, textH + 300);
  const y0 = Math.max(230, (H - ch) / 2 + 20);
  body += `<rect x="${cx}" y="${y0}" width="${cw}" height="${ch}" rx="34" fill="#FFFFFF"/>`;
  // cabeçalho do post
  body += `<circle cx="${cx + 78}" cy="${y0 + 78}" r="34" fill="${C.red}"/>${text('SM', cx + 78, y0 + 90, { font: F.black, size: 30, anchor: 'middle', fill: '#fff' })}`;
  body += text(BRAND.title, cx + 128, y0 + 72, { font: F.bodyBold, size: 32, fill: '#0F1419' });
  body += text('Donos da Bola · meme da rodada', cx + 128, y0 + 106, { font: F.body, size: 26, fill: '#536471' });
  if (s.index) body += text(s.index, cx + cw - 40, y0 + 86, { font: F.black, size: 34, anchor: 'end', fill: '#C7CDD3' });
  let y = y0 + 190;
  lines.forEach((ls, pi) => {
    ls.forEach((l) => {
      body += text(l, cx + 50, y, { font: F.bodyBold, size, fill: '#0F1419' });
      y += lh;
    });
    if (pi < lines.length - 1) y += 28;
  });
  // rodapé do post: escudo + técnico
  if (s.club || s.handle) {
    const fy = y0 + ch - 70;
    body += `<rect x="${cx + 50}" y="${fy - 46}" width="${cw - 100}" height="2" fill="#EFF3F4"/>`;
    if (s.club) body += crest(s.club.crest, s.club.name, cx + 86, fy, 64);
    body += text([s.handle, s.club?.name].filter(Boolean).join(' · '), cx + (s.club ? 136 : 50), fy + 11, { font: F.bodyBold, size: 30, fill: '#536471', maxWidth: cw - 200 });
  }
  return frame({ kicker: s.kicker, footer: s.footer }, body).svg;
}

/** Camisa ilustrada com as iniciais do jogador (sem foto de pessoa real). */
function jersey(cx: number, cy: number, h: number, name: string, accent: string): string {
  const s = h / 100;
  const ini = name
    .split(/\s+/)
    .filter((w) => /^[A-ZÁ-Úa-zá-ú]/.test(w))
    .map((w) => w[0]!.toLocaleUpperCase('pt-BR'))
    .slice(0, 2)
    .join('');
  return `<g transform="translate(${cx - 50 * s},${cy - 50 * s}) scale(${s})"><path d="M30 6 L42 2 Q50 10 58 2 L70 6 L96 22 L86 42 L76 36 L76 96 L24 96 L24 36 L14 42 L4 22 Z" fill="${C.panel2}" stroke="${accent}" stroke-width="3" stroke-linejoin="round"/></g>${text(ini, cx, cy + h * 0.2, { font: F.black, size: h * 0.36, anchor: 'middle', fill: C.text })}`;
}

function playersArt(s: Extract<ArtSpec, { kind: 'players' }>): string {
  const { top } = frame(s, '');
  let y = top - 10;
  let body = '';
  const sections = s.sections.filter((x) => x.items.length);
  const rows = sections.reduce((t, x) => t + Math.min(3, x.items.length), 0);
  const rowH = Math.min(132, Math.floor((H - 130 - top - sections.length * 62) / Math.max(rows, 1)));
  for (const sec of sections) {
    const col = sec.tone === 'win' ? C.win : C.loss;
    body += `<rect x="${PAD - 16}" y="${y}" width="8" height="40" rx="4" fill="${col}"/>`;
    body += text(up(sec.label), PAD + 6, y + 33, { font: F.black, size: 40, fill: col, tracking: 0.06 });
    y += 58;
    for (const it of sec.items.slice(0, 3)) {
      const mid = y + rowH / 2;
      body += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="${rowH - 10}" rx="18" fill="${C.panel}"/>`;
      const jh = rowH - 34;
      const team = /^(Zaga|Ataque|Defesa) d[oa] /.test(it.name);
      if (team && it.club) body += crest(it.club.crest, it.club.name, PAD + 44, mid - 5, jh);
      else {
        body += jersey(PAD + 44, mid - 5, jh, it.name, col);
        if (it.club) body += crest(it.club.crest, it.club.name, PAD + 44 + jh * 0.42, mid + jh * 0.28, jh * 0.42);
      }
      const tx = PAD + 120;
      const bw = Math.min(300, width(it.badge, F.black, 26, 0.04) + 36);
      body += `<rect x="${W - PAD - bw}" y="${y + 16}" width="${bw}" height="40" rx="20" fill="${col}"/>`;
      body += text(it.badge, W - PAD - bw / 2, y + 45, { font: F.black, size: 26, anchor: 'middle', fill: '#0A0D12', tracking: 0.04, maxWidth: bw - 20 });
      body += text(up(it.name), tx, y + 46, { font: F.black, size: Math.min(42, rowH * 0.33), fill: C.text, maxWidth: W - PAD - bw - tx - 20 });
      const ls = wrap(it.line, F.body, 22, W - PAD * 2 - 140, 2);
      ls.forEach((l, i) => (body += text(l, tx, y + 76 + i * 26, { font: F.body, size: 22, fill: C.muted })));
      y += rowH;
    }
    y += 4;
  }
  return frame(s, body).svg;
}

/* ---------- Mercado: grade de reforços (estilo "novos reforços") ---------- */
function reforcos(s: Extract<ArtSpec, { kind: 'reforcos' }>): string {
  let b = '';
  // cabeçalho próprio: escudo grande + "NOVOS REFORÇOS"
  const hx = PAD;
  let y = 150;
  if (s.club) {
    b += crest(s.club.crest, s.club.name, hx + 70, y + 92, 150);
  }
  const tx = s.club ? hx + 170 : hx;
  b += text(up(s.kicker), tx, y + 34, { font: F.bold, size: 30, fill: C.red, tracking: 0.12 });
  const tl = wrap(up(s.title), F.black, 92, W - PAD - tx, 2);
  tl.forEach((l, i) => (b += text(l, tx, y + 118 + i * 84, { font: F.black, size: 92, fill: C.text })));
  y += 118 + (tl.length - 1) * 84;
  if (s.subtitle) b += text(s.subtitle, tx, y + 48, { font: F.body, size: 28, fill: C.muted, maxWidth: W - PAD - tx });
  y += s.subtitle ? 90 : 46;
  y = Math.max(y, s.club ? 400 : y);
  // grade 3 colunas
  const list = s.players.slice(0, 9);
  const cols = list.length <= 4 ? 2 : 3;
  const rows = Math.ceil(list.length / cols);
  const gap = 18;
  const cw = (W - PAD * 2 + 32 - gap * (cols - 1)) / cols;
  const avail = H - 120 - y;
  const ch = Math.min(cols === 2 ? 340 : 320, (avail - gap * (rows - 1)) / rows);
  list.forEach((p, i) => {
    const cx = PAD - 16 + (i % cols) * (cw + gap);
    const cy = y + Math.floor(i / cols) * (ch + gap);
    b += `<rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="18" fill="${C.panel}"/>`;
    b += `<polygon points="${cx + cw * 0.55},${cy} ${cx + cw},${cy} ${cx + cw},${cy + ch * 0.55}" fill="${C.red}" opacity="0.16"/>`;
    const jh = ch * 0.42;
    b += jersey(cx + cw / 2, cy + 22 + jh / 2, jh, p.name, p.status === 'aceita' ? C.muted : C.red);
    if (p.to && !s.club) b += crest(p.to.crest, p.to.name, cx + 40, cy + 40, 52);
    if (p.status === 'aceita') b += `<rect x="${cx + cw - 112}" y="${cy + 14}" width="98" height="30" rx="15" fill="${C.panel2}"/>${text('ACERTO', cx + cw - 63, cy + 36, { font: F.black, size: 20, anchor: 'middle', fill: C.muted, tracking: 0.08 })}`;
    // faixa vermelha com o nome
    const ny = cy + 30 + jh;
    b += `<rect x="${cx + 12}" y="${ny}" width="${cw - 24}" height="${Math.min(62, ch * 0.19)}" rx="8" fill="${C.red}"/>`;
    b += text(up(p.name), cx + cw / 2, ny + Math.min(62, ch * 0.19) * 0.7, { font: F.black, size: Math.min(36, ch * 0.11), anchor: 'middle', fill: '#fff', maxWidth: cw - 44 });
    const ly = ny + Math.min(62, ch * 0.19) + 34;
    b += text(up(p.line1), cx + cw / 2, ly, { font: F.bold, size: 22, anchor: 'middle', fill: C.text, tracking: 0.08, maxWidth: cw - 30 });
    b += text(p.line2, cx + cw / 2, ly + 30, { font: F.body, size: 21, anchor: 'middle', fill: C.muted, maxWidth: cw - 30 });
  });
  return frame({ kicker: '', footer: s.footer }, b).svg.replace(/<text[^>]*><\/text>/g, '');
}

/* ---------- Tomou uma Facada? ---------- */
function facadaArt(s: Extract<ArtSpec, { kind: 'facada' }>): string {
  const { top } = frame(s, '');
  let body = '';
  let y = top;
  const hero = s.items[0];
  if (hero && hero.pct > 15) {
    body += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="250" rx="24" fill="${C.loss}"/>`;
    body += text('FACADA DA SEMANA', PAD + 14, y + 52, { font: F.black, size: 30, fill: '#0A0D12', tracking: 0.12 });
    body += text(`+${hero.pct}%`, W - PAD - 10, y + 150, { font: F.black, size: 140, anchor: 'end', fill: '#0A0D12' });
    if (hero.to) body += crest(hero.to.crest, hero.to.name, PAD + 70, y + 150, 110);
    body += text(up(hero.player), PAD + 150, y + 128, { font: F.black, size: 50, fill: '#0A0D12', maxWidth: W - PAD * 2 - 460 });
    body += text(`pagou ${hero.paid} · vale ${hero.value}`, PAD + 150, y + 170, { font: F.bodyBold, size: 26, fill: '#0A0D12', maxWidth: W - PAD * 2 - 460 });
    body += text(hero.to?.name ?? '', PAD + 150, y + 210, { font: F.body, size: 24, fill: '#0A0D12', maxWidth: W - PAD * 2 - 460 });
    y += 280;
  }
  const rest = s.items.slice(hero && hero.pct > 15 ? 1 : 0, 6);
  const rowH = Math.min(118, Math.floor((H - 120 - y) / Math.max(rest.length, 1)));
  for (const it of rest) {
    body += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="${rowH - 12}" rx="16" fill="${C.panel}"/>`;
    const mid = y + (rowH - 12) / 2;
    if (it.to) body += crest(it.to.crest, it.to.name, PAD + 30, mid, rowH * 0.5);
    body += text(up(it.player), PAD + 80, mid - 4, { font: F.black, size: 36, fill: C.text, maxWidth: W - PAD * 2 - 330 });
    body += text(`${it.to?.name ?? ''} · pagou ${it.paid} · vale ${it.value}`, PAD + 80, mid + 30, { font: F.body, size: 22, fill: C.muted, maxWidth: W - PAD * 2 - 330 });
    const col = it.pct > 15 ? C.loss : it.pct < -15 ? C.win : C.draw;
    body += `<rect x="${W - PAD - 170}" y="${mid - 26}" width="170" height="52" rx="26" fill="${col}"/>`;
    body += text(`${it.pct > 0 ? '+' : ''}${it.pct}%`, W - PAD - 85, mid + 13, { font: F.black, size: 34, anchor: 'middle', fill: '#0A0D12' });
    y += rowH;
  }
  return frame(s, body).svg;
}

/* ---------- Coletiva de imprensa: painel de patrocinadores ao fundo ---------- */
function coletivaArt(s: Extract<ArtSpec, { kind: 'coletiva' }>): string {
  let wall = '';
  for (let r = 0; r < 14; r++)
    for (let c = 0; c < 5; c++) {
      const x = (c + (r % 2 ? 0.5 : 0)) * 240 - 60;
      const y = 130 + r * 96;
      wall += text(BRAND.full, x, y, { font: F.black, size: 30, fill: '#FFFFFF', tracking: 0.06 });
    }
  let b = `<g opacity="0.03">${wall}</g>`;
  b += `<rect x="0" y="0" width="${W}" height="${H}" fill="url(#fade)" opacity="0.2"/>`;
  // microfone
  const mx = W - PAD - 70;
  b += `<g transform="translate(${mx - 40},150)"><rect x="18" y="0" width="44" height="78" rx="22" fill="${C.red}"/><path d="M8 50a32 32 0 0 0 64 0" fill="none" stroke="${C.text}" stroke-width="7"/><rect x="36" y="82" width="8" height="34" fill="${C.text}"/><rect x="16" y="114" width="48" height="8" rx="4" fill="${C.text}"/></g>`;
  if (s.club) b += crest(s.club.crest, s.club.name, PAD + 80, 330, 150);
  b += text('COLETIVA DE IMPRENSA', PAD + 180, 300, { font: F.bold, size: 30, fill: C.red, tracking: 0.12 });
  b += text(up(s.coach), PAD + 180, 372, { font: F.black, size: 76, fill: C.text, maxWidth: W - PAD * 2 - 300 });
  b += text(s.subtitle, PAD + 180, 416, { font: F.body, size: 28, fill: C.muted, maxWidth: W - PAD * 2 - 200 });
  let y = 470;
  const avail = H - 130 - y;
  const qs = s.questions.slice(0, 3);
  const wrapped = qs.map((q) => wrap(q, F.bodyBold, 36, W - PAD * 2 - 140, 3));
  const lines = wrapped.reduce((t, l) => t + l.length, 0);
  const lh = Math.min(46, (avail - qs.length * 70) / Math.max(lines, 1));
  wrapped.forEach((ls, i) => {
    const h = ls.length * lh + 54;
    b += `<rect x="${PAD - 16}" y="${y}" width="${W - PAD * 2 + 32}" height="${h}" rx="20" fill="${C.panel}"/>`;
    b += text(String(i + 1), PAD + 34, y + h / 2 + 26, { font: F.black, size: 76, anchor: 'middle', fill: C.red });
    ls.forEach((l, j) => (b += text(l, PAD + 96, y + 44 + j * lh + lh * 0.3, { font: F.bodyBold, size: Math.min(36, lh * 0.8), fill: C.text })));
    y += h + 18;
  });
  b += text('RESPONDA NO GRUPO', W / 2, H - 120, { font: F.black, size: 30, anchor: 'middle', fill: C.red, tracking: 0.16 });
  return frame({ kicker: '', footer: s.footer }, b).svg;
}

/* ---------- Fábrica de Memes: imagem + texto de meme (contorno preto) ---------- */
function memeText(s: string, x: number, y: number, size: number): string {
  if (!s) return '';
  const w = width(s, F.black, size);
  const d = F.black.getPath(s, x - w / 2, y, size).toPathData(2);
  return `<path d="${d}" fill="#FFFFFF" stroke="#000000" stroke-width="${Math.round(size / 9)}" stroke-linejoin="round" paint-order="stroke"/>`;
}

export interface MemeComposite {
  format?: 'post' | 'duas' | 'lado' | 'legenda' | 'comparacao' | 'classico';
  images: Buffer[];
  legenda?: string;
  top: string;
  bottom: string;
  club?: ClubRef;
  handle?: string;
  footer: string;
}

const noEmoji = (t: string) => t.replace(/[\p{Extended_Pictographic}️‍]/gu, '').replace(/[ \t]+\n/g, '\n').trim();
const imgUri = async (b: Buffer, w: number, h: number) => `data:image/jpeg;base64,${(await sharp(b).resize(Math.round(w), Math.round(h), { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer()).toString('base64')}`;
const imageEl = (uri: string, x: number, y: number, w: number, h: number, clip?: string) =>
  `<image href="${uri}" xlink:href="${uri}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"${clip ? ` clip-path="url(#${clip})"` : ''}/>`;
const svgDoc = (h: number, body: string, bg = '#FFFFFF') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}"><rect width="${W}" height="${h}" fill="${bg}"/>${body}</svg>`;

/** Marca d'água discreta, como nas páginas de meme. */
function watermark(x: number, y: number, anchor: 'start' | 'end' = 'end'): string {
  const t = 'DONOS DA BOLA';
  return `${text(t, x + 2, y + 2, { font: F.bold, size: 24, anchor, fill: '#000000', tracking: 0.08, opacity: 0.45 })}${text(t, x, y, { font: F.bold, size: 24, anchor, fill: '#FFFFFF', tracking: 0.08, opacity: 0.85 })}`;
}

/** Legenda em minúsculas, alinhada à esquerda, quebrando por linha do usuário e por largura. */
function captionLines(t: string, size: number, maxW: number, maxLines: number): string[] {
  const out: string[] = [];
  for (const para of noEmoji(t).split('\n')) {
    if (!para.trim()) continue;
    out.push(...wrap(para.trim(), F.bodyBold, size, maxW, maxLines));
  }
  return out.slice(0, maxLines);
}

/* ---- Post no padrão das páginas de meme (card branco com avatar, nome, selo e @) ---- */
const POST = { pad: 60, ink: '#141414', name: '#2B2B2B', handle: '#9A9A9A', radius: 26 };

/** Selo azul de perfil verificado (borda ondulada + check). */
function verifiedBadge(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (Math.PI * 2 * i) / 24 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.84;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  const k = r / 20;
  return `<polygon points="${pts.join(' ')}" fill="#1D9BF0" stroke="#1D9BF0" stroke-width="${2 * k}" stroke-linejoin="round"/><path d="M${cx - 8 * k} ${cy + 0.5 * k}l${5.5 * k} ${5.5 * k}l${10.5 * k} ${-11 * k}" fill="none" stroke="#FFFFFF" stroke-width="${3.6 * k}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

/** Texto do post: respeita as quebras do usuário, linha em branco vira espaço entre parágrafos. */
function postLines(t: string, size: number, maxW: number): Array<string | null> {
  const out: Array<string | null> = [];
  const paras = noEmoji(t).split('\n').map((x) => x.trim());
  paras.forEach((para, i) => {
    if (!para) {
      if (out.length && out[out.length - 1] !== null && i < paras.length - 1) out.push(null);
      return;
    }
    out.push(...wrap(para, F.pop, size, maxW, 8));
  });
  while (out.length && out[out.length - 1] === null) out.pop();
  return out;
}

/* ---------- Marca da liga nas artes (Donos da Bola por padrão; outras ligas trocam nome, @ e cores) ---------- */
export interface Brand { theme?: string; line1?: string; line2?: string; title?: string; handle?: string }
const DEFAULT_BRAND = { theme: 'donos', line1: 'DONOS', line2: 'DA BOLA', title: 'Donos da Bola', full: 'DONOS DA BOLA', handle: '@DONOSDABOLA' };
let BRAND = { ...DEFAULT_BRAND };
/** Paleta por tema: troca as cores da marca Donos (roxo e magenta) pelas da liga. */
const THEME_COLORS: Record<string, Array<[string, string]>> = {
  uel: [['#8E2DE2', '#FF7A00'], ['#8e2de2', '#ff7a00'], ['#C2185B', '#FFB020'], ['#0B0820', '#0B0B0B'], ['#1B1533', '#1A1A1A'], ['#B9B2D6', '#CFC6BA'], ['#E6E1F5', '#F2EADF'], ['#2A2245', '#262321'], ['#3A3157', '#34302C'], ['#8E7CC3', '#9A6A3E'], ['#7FE0A8', '#FF9A3D'], ['#7FFFB2', '#FFB866'], ['#1F6B45', '#5A2A00']],
  ucl: [['#8E2DE2', '#2B59E0'], ['#8e2de2', '#2b59e0'], ['#C2185B', '#00A6E6'], ['#0B0820', '#050F2C'], ['#1B1533', '#0C1B45'], ['#B9B2D6', '#AFC2E8'], ['#E6E1F5', '#DCE6FA'], ['#2A2245', '#13275C'], ['#3A3157', '#1A3170'], ['#8E7CC3', '#6F8FD8']],
};
function withBrand<T>(b: Brand | undefined | null, fn: () => T): T {
  const prev = BRAND;
  if (b && (b.line1 || b.theme)) {
    const line1 = (b.line1 ?? DEFAULT_BRAND.line1).toUpperCase(), line2 = (b.line2 ?? '').toUpperCase();
    BRAND = { theme: b.theme ?? 'custom', line1, line2, title: b.title ?? `${line1} ${line2}`.trim(), full: `${line1} ${line2}`.trim(), handle: b.handle ?? DEFAULT_BRAND.handle };
  }
  try {
    return fn();
  } finally {
    BRAND = prev;
  }
}
function recolor(svg: string, theme: string): string {
  for (const [a, b] of THEME_COLORS[theme] ?? []) svg = svg.split(a).join(b);
  return svg;
}
/** Selo próprio da liga Champions (estrelas em volta e as iniciais), sem usar logotipo de terceiros. */
function uclMark(cx: number, cy: number, r: number): string {
  let stars = '';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2, sx = cx + Math.cos(a) * r * 0.72, sy = cy + Math.sin(a) * r * 0.72, k = r * 0.12;
    let d = '';
    for (let j = 0; j < 10; j++) {
      const aa = (j / 10) * Math.PI * 2 - Math.PI / 2, rr = j % 2 ? k * 0.45 : k;
      d += `${j ? 'L' : 'M'}${(sx + Math.cos(aa) * rr).toFixed(1)} ${(sy + Math.sin(aa) * rr).toFixed(1)}`;
    }
    stars += `<path d="${d}Z" fill="#E8EEF9"/>`;
  }
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#050F2C"/><circle cx="${cx}" cy="${cy}" r="${r * 0.94}" fill="none" stroke="#C9D6EE" stroke-width="${Math.max(2, r * 0.05)}"/>${stars}${text('CL', cx, cy + r * 0.2, { font: F.black, size: r * 0.62, fill: '#FFFFFF', anchor: 'middle' })}`;
}

const assetCache = new Map<string, string | null>();
/** Imagens da marca da liga (logo, letreiro, fundo) embutidas na arte. */
function brandAsset(file: string, mime: string): string | null {
  if (!assetCache.has(file)) {
    try {
      assetCache.set(file, `data:${mime};base64,${readFileSync(new URL(`../assets/brand/${file}`, import.meta.url)).toString('base64')}`);
    } catch {
      assetCache.set(file, null);
    }
  }
  return assetCache.get(file) ?? null;
}

/** Logo do Donos da Bola em círculo (avatar do cabeçalho dos posts). */
let avatarUri: string | null | undefined;
function brandAvatar(cx: number, cy: number, r: number): string {
  if (BRAND.theme === 'uel') {
    const ic = brandAsset('uel-icon.png', 'image/png');
    if (ic) return `<image href="${ic}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  if (BRAND.theme === 'ucl') {
    const ic = brandAsset('ucl-icon.png', 'image/png');
    if (!ic) return uclMark(cx, cy, r);
    return `<image href="${ic}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  if (avatarUri === undefined) {
    try {
      avatarUri = `data:image/jpeg;base64,${readFileSync(new URL('../assets/brand/avatar.jpg', import.meta.url)).toString('base64')}`;
    } catch {
      avatarUri = null;
    }
  }
  const id = `av${Math.round(cx)}${Math.round(cy)}`;
  if (!avatarUri) return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#0A0A0A"/>`;
  return `<defs><clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath></defs><circle cx="${cx}" cy="${cy}" r="${r}" fill="#0A0A0A"/><image href="${avatarUri}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" clip-path="url(#${id})" preserveAspectRatio="xMidYMid slice"/>`;
}

async function postCard(m: MemeComposite, fmt: 'post' | 'duas' | 'lado'): Promise<Buffer> {
  const { pad } = POST;
  const iw = W - pad * 2;
  const [img1, img2] = m.images;
  // cabeçalho: avatar preto "DDB", nome em negrito, selo azul e o @
  const r = 54;
  let b = brandAvatar(pad + r, pad + r, r);
  const nx = pad + r * 2 + 26;
  b += text(BRAND.full, nx, pad + 46, { font: F.popBold, size: 38, fill: POST.name });
  b += verifiedBadge(nx + width('DONOS DA BOLA', F.popBold, 38) + 28, pad + 33, 17);
  b += text('@donosdabola', nx, pad + 92, { font: F.pop, size: 29, fill: POST.handle });
  // texto
  let size = 44;
  let lines = postLines(m.legenda ?? '', size, iw);
  if (lines.length > 6) {
    size = 38;
    lines = postLines(m.legenda ?? '', size, iw);
  }
  const lh = size * 1.42;
  let y = pad + r * 2 + 40;
  for (const l of lines) {
    if (l === null) {
      y += lh * 0.7;
      continue;
    }
    b += text(l, pad, y + size * 0.95, { font: F.pop, size, fill: POST.ink });
    y += lh;
  }
  y += lines.length ? 30 : 0;
  // imagem(ns)
  // duas imagens lado a lado ficam quadradas (cards de placar, tabela e print não são cortados)
  const ih = fmt === 'duas' ? Math.round((iw - 12) / 2) : Math.max(640, Math.min(fmt === 'lado' ? 1000 : 960, 1350 - y - pad));
  const h = y + ih + pad;
  const rad = POST.radius;
  if (fmt === 'post') {
    b += `<defs><clipPath id="c1"><rect x="${pad}" y="${y}" width="${iw}" height="${ih}" rx="${rad}"/></clipPath></defs>`;
    b += imageEl(await imgUri(img1!, iw, ih), pad, y, iw, ih, 'c1');
  } else if (fmt === 'duas') {
    const gap = 12;
    const hw = (iw - gap) / 2;
    b += `<defs><clipPath id="c1"><rect x="${pad}" y="${y}" width="${hw}" height="${ih}" rx="${rad}"/></clipPath><clipPath id="c2"><rect x="${pad + hw + gap}" y="${y}" width="${hw}" height="${ih}" rx="${rad}"/></clipPath></defs>`;
    b += imageEl(await imgUri(img1!, hw, ih), pad, y, hw, ih, 'c1');
    b += imageEl(await imgUri(img2 ?? img1!, hw, ih), pad + hw + gap, y, hw, ih, 'c2');
  } else {
    // imagem à esquerda, texto grande à direita, duas linhas (como "carregando o vídeo / o anúncio")
    const gap = 10;
    const rh = (ih - gap) / 2;
    const lw = Math.round(iw * 0.5);
    const tx = pad + lw + 34;
    const tw = W - pad - tx;
    b += `<defs><clipPath id="c1"><path d="M${pad + rad} ${y}h${lw - rad}v${rh}h${-lw}v${-(rh - rad)}a${rad} ${rad} 0 0 1 ${rad} ${-rad}z"/></clipPath><clipPath id="c2"><path d="M${pad} ${y + rh + gap}h${lw}v${rh}h${-(lw - rad)}a${rad} ${rad} 0 0 1 ${-rad} ${-rad}z"/></clipPath></defs>`;
    b += imageEl(await imgUri(img1!, lw, rh), pad, y, lw, rh, 'c1');
    b += imageEl(await imgUri(img2 ?? img1!, lw, rh), pad, y + rh + gap, lw, rh, 'c2');
    const side = (t: string, cy: number) => {
      const s0 = noEmoji(t);
      if (!s0) return '';
      let sz = 66;
      let ls = wrap(s0, F.popBold, sz, tw, 5);
      while (sz > 40 && (ls.length > 4 || ls.some((l) => width(l, F.popBold, sz) > tw))) {
        sz -= 4;
        ls = wrap(s0, F.popBold, sz, tw, 5);
      }
      const llh = sz * 1.12;
      const y0 = cy - (ls.length * llh) / 2 + sz * 0.8;
      return ls.map((l, i) => text(l, tx + tw / 2, y0 + i * llh, { font: F.popBold, size: sz, anchor: 'middle', fill: '#0A0A0A' })).join('');
    };
    b += side(m.top, y + rh / 2) + side(m.bottom, y + rh + gap + rh / 2);
  }
  return sharp(Buffer.from(svgDoc(h, b))).png({ compressionLevel: 9 }).toBuffer();
}

/** Meme final. Formatos no padrão das páginas de meme de futebol. */
export async function renderMeme(m: MemeComposite): Promise<Buffer> {
  const fmt = m.format ?? 'classico';
  const [img1, img2] = m.images;
  if (!img1) throw new Error('imagem do meme ausente');

  if (fmt === 'legenda') {
    let size = 56;
    let lines = captionLines(m.legenda ?? '', size, W - 96, 5);
    if (lines.length > 3) {
      size = 46;
      lines = captionLines(m.legenda ?? '', size, W - 96, 6);
    }
    const lh = size * 1.22;
    const head = lines.length ? 52 + lines.length * lh + 22 : 0;
    const h = Math.min(1350, Math.max(1080, head + 960));
    const ih = h - head;
    let b = lines.map((l, i) => text(l, 48, 52 + size * 0.8 + i * lh, { font: F.bodyBold, size, fill: '#0F1419' })).join('');
    b += imageEl(await imgUri(img1, W, ih), 0, head, W, ih);
    b += watermark(W - 32, h - 30);
    return sharp(Buffer.from(svgDoc(h, b))).png({ compressionLevel: 9 }).toBuffer();
  }

  if (fmt === 'post' || fmt === 'duas' || fmt === 'lado') return postCard(m, fmt);

  if (fmt === 'comparacao') {
    const size = 50;
    const lines = captionLines(m.legenda ?? '', size, W - 96, 3);
    const lh = size * 1.22;
    const head = lines.length ? 48 + lines.length * lh + 18 : 0;
    const h = 1350;
    const ph = (h - head - 8) / 2;
    let b = lines.map((l, i) => text(l, 48, 48 + size * 0.8 + i * lh, { font: F.bodyBold, size, fill: '#0F1419' })).join('');
    b += imageEl(await imgUri(img1, W, ph), 0, head, W, ph);
    b += imageEl(await imgUri(img2 ?? img1, W, ph), 0, head + ph + 8, W, ph);
    const chip = (t: string, y: number) => {
      const T = up(noEmoji(t));
      if (!T) return '';
      const w = width(T, F.black, 44, 0.06) + 48;
      return `<rect x="28" y="${y}" width="${w}" height="66" rx="10" fill="#000000" opacity="0.82"/>${text(T, 52, y + 48, { font: F.black, size: 44, fill: '#FFFFFF', tracking: 0.06 })}`;
    };
    b += chip(m.top || 'EXPECTATIVA', head + 24) + chip(m.bottom || 'REALIDADE', head + ph + 8 + 24);
    b += watermark(W - 32, h - 30);
    return sharp(Buffer.from(svgDoc(h, b))).png({ compressionLevel: 9 }).toBuffer();
  }

  // clássico: texto branco com contorno em cima e embaixo, faixa com escudo
  const uri = await imgUri(img1, 1080, 1080);
  const block = (t: string, fromTop: boolean) => {
    const T = up(noEmoji(t));
    if (!T) return '';
    let size = 92;
    let lines = wrap(T, F.black, size, 1000, 2);
    while (size > 54 && lines.some((l) => width(l, F.black, size) > 1000)) {
      size -= 6;
      lines = wrap(T, F.black, size, 1000, 2);
    }
    const lh = size * 0.98;
    return lines.map((l, i) => memeText(l, 540, fromTop ? 40 + size * 0.86 + i * lh : 1080 - 40 - (lines.length - 1 - i) * lh, size)).join('');
  };
  let band = `<rect x="0" y="1080" width="${W}" height="${H - 1080}" fill="${C.bg}"/><rect x="0" y="1080" width="${W}" height="6" fill="${C.red}"/>`;
  if (m.club) band += crest(m.club.crest, m.club.name, PAD + 50, 1080 + 135, 120);
  const tx = m.club ? PAD + 130 : PAD;
  band += text(m.handle ? up(m.handle) : 'FÁBRICA DE MEMES', tx, 1080 + 118, { font: F.black, size: 48, fill: C.text, maxWidth: W - tx - PAD - 230 });
  band += text(up(m.footer), tx, 1080 + 166, { font: F.bold, size: 26, fill: C.muted, tracking: 0.08, maxWidth: W - tx - PAD - 230 });
  band += brandAvatar(W - PAD - 30, 1080 + 125, 36);
  band += text(BRAND.full, W - PAD - 80, 1080 + 128, { font: F.black, size: 30, anchor: 'end', fill: C.text });
  band += text('FÁBRICA DE MEMES', W - PAD - 80, 1080 + 162, { font: F.bold, size: 22, anchor: 'end', fill: C.red, tracking: 0.1 });
  const svg = svgDoc(H, `${imageEl(uri, 0, 0, 1080, 1080)}${block(m.top, true)}${block(m.bottom, false)}${band}`, C.bg);
  return sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
}

/* ---------- Post de estatística: card branco com emoji (Twemoji) e escudos nas cores dos clubes ---------- */
export interface StatTile {
  name: string;
  crest: string | null;
  colors: string[];
}
const TWEMOJI = (() => {
  try {
    return dirname(createRequire(import.meta.url).resolve('@twemoji/svg/package.json'));
  } catch {
    return null;
  }
})();
const emojiCache = new Map<string, string | null>();
const EMOJI_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const segmenter = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });
function emojiUri(cluster: string): string | null {
  if (emojiCache.has(cluster)) return emojiCache.get(cluster)!;
  let uri: string | null = null;
  if (TWEMOJI) {
    const cps = [...cluster].map((c) => c.codePointAt(0)!.toString(16));
    for (const name of [cps.filter((c) => c !== 'fe0f').join('-'), cps.join('-')]) {
      const f = join(TWEMOJI, `${name}.svg`);
      if (existsSync(f)) {
        uri = `data:image/svg+xml;base64,${readFileSync(f).toString('base64')}`;
        break;
      }
    }
  }
  emojiCache.set(cluster, uri);
  return uri;
}
const clusters = (s: string) => [...segmenter.segment(s)].map((x) => x.segment);
function richWidth(s: string, font: Font, size: number): number {
  let w = 0;
  let run = '';
  for (const c of clusters(s)) {
    if (EMOJI_RE.test(c)) {
      if (run) w += width(run, font, size);
      run = '';
      w += size * 1.18;
    } else run += c;
  }
  return w + (run ? width(run, font, size) : 0);
}
function richWrap(s: string, font: Font, size: number, maxW: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const t = line ? `${line} ${word}` : word;
    if (line && richWidth(t, font, size) > maxW) {
      out.push(line);
      line = word;
    } else line = t;
  }
  if (line) out.push(line);
  return out;
}
function richText(s: string, x: number, y: number, font: Font, size: number, fill: string): string {
  let b = '';
  let cx = x;
  let run = '';
  const flush = () => {
    if (!run) return;
    b += text(run, cx, y, { font, size, fill });
    cx += width(run, font, size);
    run = '';
  };
  for (const c of clusters(s)) {
    if (EMOJI_RE.test(c)) {
      flush();
      const uri = emojiUri(c);
      if (uri) b += `<image href="${uri}" xlink:href="${uri}" x="${(cx + size * 0.06).toFixed(1)}" y="${(y - size * 0.86).toFixed(1)}" width="${size * 1.02}" height="${size * 1.02}"/>`;
      cx += size * 1.18;
    } else run += c;
  }
  flush();
  return b;
}

async function statCard(s: Extract<ArtSpec, { kind: 'stat' }>): Promise<Buffer> {
  const { pad } = POST;
  const iw = W - pad * 2;
  const r = 54;
  let b = brandAvatar(pad + r, pad + r, r);
  const nx = pad + r * 2 + 26;
  b += text(BRAND.full, nx, pad + 46, { font: F.popBold, size: 38, fill: POST.name });
  b += verifiedBadge(nx + width('DONOS DA BOLA', F.popBold, 38) + 28, pad + 33, 17);
  b += text('@donosdabola', nx, pad + 92, { font: F.pop, size: 29, fill: POST.handle });
  // imagens: fotos (1 ou 2 lado a lado, como nas páginas) ou escudos dos clubes
  const photos = (s.photos ?? []).filter(Boolean).slice(0, 2);
  const tiles = photos.length ? [] : s.tiles.slice(0, 5);
  const gap = photos.length ? 6 : 12;
  const n = photos.length || tiles.length;
  const tw = n ? (iw - gap * (n - 1)) / n : 0;
  const ihFor = () => (photos.length === 2 ? Math.round(tw * 1.02) : photos.length === 1 ? Math.round(iw * 0.62) : !tiles.length ? 0 : tiles.length <= 2 ? Math.round(tw * 0.82) : Math.round(tw * 1.3));
  // texto: linha inteira entre **asteriscos** sai em negrito (o destaque das páginas)
  const paras = s.text.split('\n').map((x) => x.trim());
  type L = { t: string; bold: boolean } | null;
  let size = 42;
  let lines: L[] = [];
  const build = () => {
    lines = [];
    paras.forEach((p, i) => {
      if (!p) {
        if (lines.length && lines[lines.length - 1] !== null && i < paras.length - 1) lines.push(null);
        return;
      }
      const bold = /^\*\*.+\*\*$/.test(p) || /^\*[^*].*\*$/.test(p);
      const t = bold ? p.replace(/^\*+|\*+$/g, '').trim() : p.replace(/\*\*/g, '');
      for (const w of richWrap(t, bold ? F.popBold : F.pop, size, iw)) lines.push({ t: w, bold });
    });
  };
  const top = pad + r * 2 + 40;
  const lh = () => size * 1.36;
  const heightOf = () => top + lines.reduce<number>((a, l) => a + (l === null ? size * 0.8 : lh()), 0) + (n ? 30 + ihFor() : 0) + pad;
  build();
  while (size > 30 && heightOf() > 1350) {
    size -= 2;
    build();
  }
  let y = top;
  for (const l of lines) {
    if (l === null) {
      y += size * 0.8;
      continue;
    }
    b += richText(l.t, pad, y + size * 0.95, l.bold ? F.popBold : F.pop, size, POST.ink);
    y += lh();
  }
  if (n) {
    y += 30;
    const ih = ihFor();
    let defs = '';
    if (photos.length) {
      // contorno arredondado só nas pontas de fora, como o par de fotos das páginas
      defs += `<clipPath id="ph"><rect x="${pad}" y="${y}" width="${iw}" height="${ih}" rx="${POST.radius}"/></clipPath>`;
      let g = '';
      photos.forEach((u, i) => {
        const x = pad + i * (tw + gap);
        g += `<image href="${u}" xlink:href="${u}" x="${x}" y="${y}" width="${tw}" height="${ih}" preserveAspectRatio="xMidYMid slice"/>`;
      });
      b += `<g clip-path="url(#ph)">${g}</g>`;
    } else {
      tiles.forEach((t, i) => {
        const x = pad + i * (tw + gap);
        const [c1, c2] = [kitHex(t.colors[0] ?? ''), kitHex(t.colors[1] ?? t.colors[0] ?? '')];
        defs += `<clipPath id="t${i}"><rect x="${x}" y="${y}" width="${tw}" height="${ih}" rx="${POST.radius}"/></clipPath><linearGradient id="g${i}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>`;
        b += `<g clip-path="url(#t${i})"><rect x="${x}" y="${y}" width="${tw}" height="${ih}" fill="url(#g${i})"/><rect x="${x}" y="${y + ih * 0.55}" width="${tw}" height="${ih * 0.45}" fill="#000" fill-opacity="0.18"/></g>`;
        b += crest(t.crest, t.name, x + tw / 2, y + ih * 0.46, Math.min(tw * 0.62, ih * 0.62));
        if (tiles.length >= 3) b += text(up(t.name), x + tw / 2, y + ih - 22, { font: F.bold, size: 22, anchor: 'middle', fill: '#FFFFFF', maxWidth: tw - 16 });
      });
    }
    b = `<defs>${defs}</defs>` + b;
    y += ih;
  }
  const h = Math.round(y + pad);
  return sharp(Buffer.from(svgDoc(h, b))).png({ compressionLevel: 9 }).toBuffer();
}

/* ---------- Craque da Rodada: votação (4 candidatos) e vencedor ---------- */
export interface CraqueArtItem {
  player: string;
  club: string;
  crest: string | null;
  reason: string;
  goals: number;
}
const GOLD = '#F2C230';

function craqueArt(s: Extract<ArtSpec, { kind: 'craque' }>): string {
  let b = '';
  const head = (sub: string) => {
    b += brandAvatar(PAD + 34, 86, 38);
    b += text(BRAND.full, PAD + 88, 102, { font: F.black, size: 42, fill: C.text, tracking: 0.02 });
    b += text(`RODADA ${s.round}`, W - PAD, 102, { font: F.bold, size: 30, anchor: 'end', fill: C.muted, tracking: 0.1 });
    b += text('CRAQUE', PAD, 260, { font: F.black, size: 150, fill: GOLD });
    b += text('DA RODADA', PAD, 380, { font: F.black, size: 120, fill: C.text });
    b += text(up(sub), PAD, 440, { font: F.bold, size: 30, fill: C.muted, tracking: 0.08 });
  };
  if (s.winner && s.bg) {
    // imagem do craque: foto gerada (pessoa genérica com as cores do clube) + nome e votos embaixo
    const w = s.winner;
    b += `<image href="${s.bg}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`;
    b += `<rect width="${W}" height="${H}" fill="url(#shadeC)"/>`;
    b += brandAvatar(PAD + 34, 86, 38);
    b += text(BRAND.full, PAD + 88, 102, { font: F.black, size: 42, fill: '#FFFFFF', tracking: 0.02 });
    b += text(`RODADA ${s.round}`, W - PAD, 102, { font: F.bold, size: 30, anchor: 'end', fill: '#E6E9EE', tracking: 0.1 });
    const lines = wrap(up(w.item.player), F.black, 110, W - PAD * 2 - 160, 2);
    const base = H - 150 - (lines.length - 1) * 100;
    b += `<rect x="${PAD}" y="${base - 230}" width="${width('CRAQUE DA RODADA', F.black, 44, 0.06) + 40}" height="64" rx="6" fill="${GOLD}"/>`;
    b += text('CRAQUE DA RODADA', PAD + 20, base - 184, { font: F.black, size: 44, fill: '#0A0D12', tracking: 0.06 });
    lines.forEach((l, i) => (b += text(l, PAD, base - 70 + i * 100, { font: F.black, size: 110, fill: '#FFFFFF' })));
    b += crest(w.item.crest, w.item.club, W - PAD - 60, base - 150, 110);
    const meta = `${up(w.item.club)}${w.total ? ` · ${w.votes} DE ${w.total} VOTOS (${Math.round((w.votes / w.total) * 100)}%)` : ''}`;
    b += text(meta, PAD, base - 70 + lines.length * 100 - 40, { font: F.bold, size: 32, fill: GOLD, tracking: 0.06, maxWidth: W - PAD * 2 });
  } else if (s.winner) {
    const w = s.winner;
    head(w.total ? `${w.votes} de ${w.total} votos · ${Math.round((w.votes / w.total) * 100)}%` : 'Escolhido pelo grupo');
    b += `<rect x="${PAD}" y="490" width="${W - PAD * 2}" height="430" rx="28" fill="${C.panel}" stroke="${GOLD}" stroke-width="4"/>`;
    b += crest(w.item.crest, w.item.club, W / 2, 610, 170);
    const lines = wrap(up(w.item.player), F.black, 92, W - PAD * 2 - 80, 2);
    lines.forEach((l, i) => (b += text(l, W / 2, 790 + i * 86, { font: F.black, size: 92, anchor: 'middle', fill: C.text })));
    b += text(up(w.item.club), W / 2, 790 + lines.length * 86 - 20 + 26, { font: F.bold, size: 34, anchor: 'middle', fill: GOLD, tracking: 0.08 });
    const rest = s.items.filter((x) => x.player !== w.item.player).slice(0, 3);
    rest.forEach((it, i) => {
      const y = 990 + i * 70;
      b += text(`${i + 2}º`, PAD + 10, y, { font: F.black, size: 40, fill: C.muted });
      b += text(up(it.player), PAD + 90, y, { font: F.black, size: 40, fill: C.text, maxWidth: 620 });
      b += text(up(it.club), W - PAD, y, { font: F.bold, size: 28, anchor: 'end', fill: C.muted, maxWidth: 280 });
    });
  } else {
    head('Vote na enquete do grupo');
    s.items.slice(0, 4).forEach((it, i) => {
      const y = 490 + i * 168;
      b += `<rect x="${PAD}" y="${y}" width="${W - PAD * 2}" height="148" rx="22" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>`;
      b += text(String(i + 1), PAD + 44, y + 98, { font: F.black, size: 72, anchor: 'middle', fill: GOLD });
      b += crest(it.crest, it.club, PAD + 150, y + 74, 96);
      b += text(up(it.player), PAD + 220, y + 66, { font: F.black, size: 48, fill: C.text, maxWidth: W - PAD * 2 - 380 });
      b += text(`${up(it.club)} · ${it.reason}`, PAD + 220, y + 112, { font: F.bold, size: 26, fill: C.muted, maxWidth: W - PAD * 2 - 380 });
      b += `<rect x="${W - PAD - 130}" y="${y + 38}" width="104" height="72" rx="14" fill="${C.panel2}"/>`;
      b += text(String(it.goals), W - PAD - 78, y + 86, { font: F.black, size: 46, anchor: 'middle', fill: C.text });
      b += text(it.goals === 1 ? 'GOL' : 'GOLS', W - PAD - 78, y + 106, { font: F.bold, size: 16, anchor: 'middle', fill: C.muted, tracking: 0.1 });
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><radialGradient id="cg" cx="0.85" cy="0.1" r="0.9"><stop offset="0" stop-color="${GOLD}" stop-opacity="0.22"/><stop offset="1" stop-color="${C.bg}" stop-opacity="0"/></radialGradient>
  <linearGradient id="shadeC" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070A" stop-opacity="0.6"/><stop offset="0.2" stop-color="#05070A" stop-opacity="0"/><stop offset="0.55" stop-color="#05070A" stop-opacity="0.15"/><stop offset="0.8" stop-color="#05070A" stop-opacity="0.9"/><stop offset="1" stop-color="#05070A" stop-opacity="0.98"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="${C.bg}"/><rect width="${W}" height="${H}" fill="url(#cg)"/>
  ${b}
  <rect x="${PAD}" y="${H - 80}" width="${W - PAD * 2}" height="2" fill="#FFFFFF" fill-opacity="0.15"/>
  ${text(up(s.footer), PAD, H - 36, { font: F.bold, size: 26, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 240 })}
  ${text(BRAND.handle, W - PAD, H - 36, { font: F.black, size: 26, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/* ---------- Capa: foto (GPT) ou cores dos clubes + manchete, estilo página de resenha ---------- */
export type CapaScene = 'pre' | 'win' | 'draw' | 'news' | 'generic';

const KIT_HEX: Record<string, string> = {
  black: '#15171c', white: '#e9ecef', maroon: '#6b1020', red: '#c8102e', orange: '#e8691b', yellow: '#e9b824',
  green: '#16884a', 'sky blue': '#4aa8e0', 'navy blue': '#13285a', blue: '#1d58c8', purple: '#5b2aa6', pink: '#d24c8f',
};
export const kitHex = (n: string) => KIT_HEX[n] ?? '#1d2633';

/** Escudo protagonista: raios e brilho nas cores do clube, sombra colorida, cópia desfocada atrás e leve inclinação. */
function heroCrest(img: string, c1: string, c2: string): string {
  const cx = W - 330, cy = 400, sz = 560;
  const rays = Array.from({ length: 28 }, (_, i) => {
    const a0 = (i / 28) * Math.PI * 2, a1 = a0 + Math.PI / 28;
    const R = 1100;
    return `<path d="M${cx} ${cy} L${(cx + R * Math.cos(a0)).toFixed(0)} ${(cy + R * Math.sin(a0)).toFixed(0)} L${(cx + R * Math.cos(a1)).toFixed(0)} ${(cy + R * Math.sin(a1)).toFixed(0)} Z" fill="${i % 2 ? c2 : c1}"/>`;
  }).join('');
  return `<defs>
      <radialGradient id="raysFade" cx="${cx / W}" cy="${cy / H}" r="0.55"><stop offset="0" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
      <mask id="raysMask"><rect width="${W}" height="${H}" fill="url(#raysFade)"/></mask>
      <radialGradient id="halo" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${c1}" stop-opacity="0.9"/><stop offset="0.55" stop-color="${c1}" stop-opacity="0.35"/><stop offset="1" stop-color="${c1}" stop-opacity="0"/></radialGradient>
      <filter id="crestBlur" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="22"/></filter>
      <filter id="crestShadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="18" stdDeviation="20" flood-color="#000" flood-opacity="0.65"/></filter>
    </defs>
    <g mask="url(#raysMask)" opacity="0.32">${rays}</g>
    <circle cx="${cx}" cy="${cy}" r="${sz * 0.62}" fill="url(#halo)"/>
    <circle cx="${cx}" cy="${cy}" r="${sz * 0.56}" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="3" stroke-dasharray="6 14"/>
    <image href="${img}" x="${cx - sz * 0.62}" y="${cy - sz * 0.62}" width="${sz * 1.24}" height="${sz * 1.24}" opacity="0.45" filter="url(#crestBlur)" preserveAspectRatio="xMidYMid meet"/>
    <g transform="rotate(-7 ${cx} ${cy})" filter="url(#crestShadow)"><image href="${img}" x="${cx - sz / 2}" y="${cy - sz / 2}" width="${sz}" height="${sz}" preserveAspectRatio="xMidYMid meet"/></g>`;
}

/** Duelo: os dois escudos frente a frente, fundo rachado na diagonal com as cores de cada lado e um raio de VS. */
function heroDuel(a: string | null, b: string | null, an: string, bn: string, c1: string, c2: string): string {
  const sz = 400, ay = 380, ax = W * 0.29, bx = W * 0.71;
  const one = (img: string | null, name: string, cx: number, rot: number, col: string, id: string) => `
    <radialGradient id="h${id}" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${col}" stop-opacity="0.85"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>
    <circle cx="${cx}" cy="${ay}" r="${sz * 0.62}" fill="url(#h${id})"/>
    ${img ? `<g transform="rotate(${rot} ${cx} ${ay})" filter="url(#duelShadow)"><image href="${img}" x="${cx - sz / 2}" y="${ay - sz / 2}" width="${sz}" height="${sz}" preserveAspectRatio="xMidYMid meet"/></g>` : crest(null, name, cx, ay, sz * 0.7)}`;
  return `<defs><filter id="duelShadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="16" stdDeviation="18" flood-color="#000" flood-opacity="0.7"/></filter></defs>
    <path d="M0 0 L${W * 0.62} 0 L${W * 0.38} ${H * 0.62} L0 ${H * 0.62} Z" fill="${c1}" fill-opacity="0.35"/>
    <path d="M${W * 0.62} 0 L${W} 0 L${W} ${H * 0.62} L${W * 0.38} ${H * 0.62} Z" fill="${c2}" fill-opacity="0.35"/>
    <path d="M${W * 0.62} 0 L${W * 0.38} ${H * 0.62}" stroke="#FFFFFF" stroke-opacity="0.5" stroke-width="4"/>
    ${one(a, an, ax, -6, c1, 'a')}${one(b, bn, bx, 6, c2, 'b')}
    <g transform="translate(${W / 2} ${ay + 10})"><path d="M-30 -80 L22 -80 L2 -12 L40 -12 L-26 92 L-8 16 L-44 16 Z" fill="#FFD23F" stroke="#0A0D12" stroke-width="6" stroke-linejoin="round"/></g>`;
}

/** Estádio desenhado (vetor, sem foto): céu roxo, refletores, arquibancada em bokeh, gramado listrado e linha do meio. */
function stadiumBg(): string {
  if (BRAND.theme === 'uel' || BRAND.theme === 'ucl') return uefaBackdrop(BRAND.theme === 'uel', `sb${BRAND.theme}`, { frame: false });
  if (BRAND.theme === 'uel') {
    // preto com cortes laranja (identidade da Europa League da liga)
    let lights = '';
    for (let i = 0; i < 26; i++) lights += `<circle cx="${40 + i * 40}" cy="${330 + ((i * 37) % 60)}" r="${2 + (i % 3)}" fill="#FFD9A8" opacity="${0.25 + (i % 4) * 0.12}"/>`;
    return `<defs><linearGradient id="uelBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#151210"/><stop offset="0.55" stop-color="#0B0B0B"/><stop offset="1" stop-color="#050505"/></linearGradient><radialGradient id="uelGlow" cx="0.5" cy="0.3" r="0.6"><stop offset="0" stop-color="#FF7A00" stop-opacity="0.28"/><stop offset="1" stop-color="#FF7A00" stop-opacity="0"/></radialGradient></defs>
    <rect width="${W}" height="${H}" fill="url(#uelBg)"/><rect width="${W}" height="${H}" fill="url(#uelGlow)"/>${lights}
    <path d="M-40 ${H * 0.62} L${W * 0.42} ${H * 0.38} L${W * 0.46} ${H * 0.4} L-40 ${H * 0.7} Z" fill="#FF7A00" opacity="0.85"/>
    <path d="M${W + 40} ${H * 0.18} L${W * 0.62} ${H * 0.46} L${W * 0.6} ${H * 0.44} L${W + 40} ${H * 0.1} Z" fill="#FF7A00" opacity="0.8"/>
    <path d="M${W + 40} ${H * 0.86} L${W * 0.55} ${H} L${W * 0.48} ${H} L${W + 40} ${H * 0.78} Z" fill="#FFB020" opacity="0.6"/>
    <path d="M-40 ${H * 0.12} L${W * 0.3} 0 L${W * 0.36} 0 L-40 ${H * 0.2} Z" fill="#FF7A00" opacity="0.5"/>`;
  }
  if (BRAND.theme === 'ucl') {
    const hero = brandAsset('ucl-hero.jpg', 'image/jpeg');
    if (hero) return `<rect width="${W}" height="${H}" fill="#050F2C"/><image href="${hero}" x="${(W - H) / 2}" y="0" width="${H}" height="${H}" preserveAspectRatio="xMidYMid slice" opacity="0.55"/><rect width="${W}" height="${H}" fill="#050F2C" fill-opacity="0.35"/>`;
  }
  const hz = 700; // horizonte do gramado
  let rnd = 11;
  const r = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  const crowd = Array.from({ length: 420 }, () => {
    const x = r() * W, y = 300 + r() * (hz - 300);
    const c = ['#FFFFFF', '#C9A7FF', '#8E7CC3', '#FFD23F'][Math.floor(r() * 4)];
    return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(1.5 + r() * 3.5).toFixed(1)}" fill="${c}" fill-opacity="${(0.08 + r() * 0.22).toFixed(2)}"/>`;
  }).join('');
  const lamps = (cx: number, cy: number, rot: number) => {
    let g = '';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 6; j++) g += `<circle cx="${cx + j * 26}" cy="${cy + i * 22}" r="8" fill="#FFFFFF"/>`;
    return `<g transform="rotate(${rot} ${cx + 65} ${cy + 33})"><ellipse cx="${cx + 65}" cy="${cy + 33}" rx="150" ry="110" fill="#FFFFFF" fill-opacity="0.18" filter="url(#lampGlow)"/><g filter="url(#lampGlow)" opacity="0.9">${g}</g>${g}</g>`;
  };
  // faixas do gramado em perspectiva a partir do ponto de fuga
  const vx = W / 2, vy = hz - 260;
  const stripes = Array.from({ length: 14 }, (_, i) => {
    const x0 = -900 + i * 206, x1 = x0 + 206;
    const at = (x: number, y: number) => vx + (x - vx) * ((y - vy) / (H - vy));
    return `<path d="M${at(x0, hz).toFixed(0)} ${hz} L${at(x1, hz).toFixed(0)} ${hz} L${x1} ${H} L${x0} ${H} Z" fill="${i % 2 ? '#2E8B3A' : '#3AA046'}"/>`;
  }).join('');
  return `<defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B0B3F"/><stop offset="0.55" stop-color="#2A1166"/><stop offset="1" stop-color="#3A1A7A"/></linearGradient>
      <linearGradient id="grassFade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B0B3F" stop-opacity="0.7"/><stop offset="0.35" stop-color="#1B0B3F" stop-opacity="0.1"/><stop offset="1" stop-color="#05070A" stop-opacity="0.2"/></linearGradient>
      <radialGradient id="lightCone" cx="0.5" cy="0.25" r="0.7"><stop offset="0" stop-color="#B07CFF" stop-opacity="0.45"/><stop offset="1" stop-color="#B07CFF" stop-opacity="0"/></radialGradient>
      <filter id="lampGlow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter>
      <filter id="soft" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="2.2"/></filter>
      <filter id="lineGlow" x="-50%" y="-5%" width="200%" height="110%"><feGaussianBlur stdDeviation="6"/></filter>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#sky)"/>
    <rect width="${W}" height="${hz}" fill="url(#lightCone)"/>
    <linearGradient id="standFade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#140834" stop-opacity="0"/><stop offset="0.35" stop-color="#140834" stop-opacity="0.8"/><stop offset="1" stop-color="#0E0626" stop-opacity="0.95"/></linearGradient>
    <path d="M-40 ${hz - 330} Q${W / 2} ${hz - 470} ${W + 40} ${hz - 330} L${W + 40} ${hz} L-40 ${hz} Z" fill="url(#standFade)"/>
    <g filter="url(#soft)">${crowd}</g>
    <rect x="0" y="${hz - 26}" width="${W}" height="26" fill="#0E0626"/>
    ${lamps(40, 70, -18)}${lamps(W - 200, 70, 18)}
    ${stripes}
    <rect x="0" y="${hz}" width="${W}" height="${H - hz}" fill="url(#grassFade)"/>
    <path d="M${vx - 2} ${hz} L${vx + 2} ${hz} L${vx + 14} ${H} L${vx - 14} ${H} Z" fill="#FFFFFF" filter="url(#lineGlow)" opacity="0.7"/>
    <path d="M${vx - 2} ${hz} L${vx + 2} ${hz} L${vx + 10} ${H} L${vx - 10} ${H} Z" fill="#F4F4F4"/>
    <path d="M-60 ${hz - 40} L170 220 L250 220 L20 ${hz - 40} Z" fill="#8E2DE2" opacity="0.92"/>
    <path d="M${W + 60} ${hz - 60} L${W + 60} ${hz + 40} L${W - 200} ${H} L${W - 300} ${H} Z" fill="#8E2DE2" opacity="0.92"/>`;
}

/** Logo da liga centralizada no topo, como a marca do campeonato nas artes de TV. */
function brandLockup(cx: number, cy: number): string {
  if (BRAND.theme === 'uel') {
    const bn = brandAsset('uel-banner.jpg', 'image/jpeg');
    if (bn) {
      const w = 520, h = Math.round((w * 448) / 1224), x = cx - w / 2, y = cy - h / 2 - 8;
      return `<defs><radialGradient id="bnFade" cx="0.5" cy="0.5" r="0.5" gradientTransform="translate(0.5 0.5) scale(1 1.25) translate(-0.5 -0.5)"><stop offset="0.74" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient><mask id="bnMask" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#bnFade)"/></mask></defs><image href="${bn}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" mask="url(#bnMask)"/>`;
    }
  }
  if (BRAND.theme === 'ucl') {
    const lg = brandAsset('ucl-logo.png', 'image/png');
    if (lg) {
      const h = 170, w = Math.round((h * 386) / 360);
      return `<image href="${lg}" x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet"/>`;
    }
    const wm = brandAsset('ucl-wordmark.jpg', 'image/jpeg');
    if (wm) {
      const w = 620, h = Math.round((w * 256) / 912);
      const x = cx - w / 2, y = cy - h / 2 + 6;
      // bordas do letreiro somem no fundo (sem a caixa retangular da imagem)
      return `<defs><radialGradient id="wmFade" cx="0.5" cy="0.5" r="0.5" gradientTransform="translate(0.5 0.5) scale(1 1.6) translate(-0.5 -0.5)"><stop offset="0.72" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient><mask id="wmMask" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#wmFade)"/></mask></defs><image href="${wm}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" mask="url(#wmMask)" style="mix-blend-mode:screen"/>`;
    }
  }
  const r = 78, tw = Math.max(width(BRAND.line1, F.black, 66, 0.01), width(BRAND.line2, F.black, 66, 0.01));
  const x0 = cx - (r * 2 + 24 + tw) / 2;
  return `${brandAvatar(x0 + r, cy, r)}${text(BRAND.line1, x0 + r * 2 + 24, cy - 6, { font: F.black, size: 66, fill: '#FFFFFF', tracking: 0.01 })}${text(BRAND.line2, x0 + r * 2 + 24, cy + 58, { font: F.black, size: 66, fill: '#FFFFFF', tracking: 0.01 })}`;
}

const crestImg = (img: string | null, name: string, cx: number, cy: number, sz: number) =>
  img ? `<g filter="url(#cshadow)"><image href="${img}" x="${cx - sz / 2}" y="${cy - sz / 2}" width="${sz}" height="${sz}" preserveAspectRatio="xMidYMid meet"/></g>` : crest(null, name, cx, cy, sz * 0.8);
const cshadow = `<defs><filter id="cshadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="14" stdDeviation="16" flood-color="#000" flood-opacity="0.6"/></filter></defs>`;

/** Dois escudos lado a lado com X no meio (arte de jogo de TV). */
function crestPair(a: string | null, b: string | null, an: string, bn: string): string {
  const cy = 470, sz = 400;
  return `${cshadow}${crestImg(a, an, W * 0.27, cy, sz)}${crestImg(b, bn, W * 0.73, cy, sz)}${text('X', W / 2, cy + 58, { font: F.black, size: 170, anchor: 'middle', fill: '#FFFFFF' })}`;
}

/** Um escudo grande no centro, com brilho na cor do clube. */
function crestSolo(img: string, c1: string): string {
  const cy = 460;
  return `${cshadow}<defs><radialGradient id="soloHalo" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="${c1}" stop-opacity="0.7"/><stop offset="1" stop-color="${c1}" stop-opacity="0"/></radialGradient></defs><circle cx="${W / 2}" cy="${cy}" r="300" fill="url(#soloHalo)"/>${crestImg(img, '', W / 2, cy, 440)}`;
}

export type CapaMood = 'festa' | 'crise' | 'mercado' | 'polemica' | 'neutro';
/** Clima da manchete pelas palavras (para o selo e para a cena da foto). */
export function capaMood(t: string): CapaMood {
  const x = t.toLowerCase();
  if (/contrat|acert|assina|reforço|reforco|transfer|negocia|propost|milh|venda|vende|empr[eé]st/.test(x)) return 'mercado';
  if (/pol[eê]mic|critic|detona|rebate|briga|confus|expuls|arbitr|var\b|pol[eê]mica|desabaf|cobra|irrit/.test(x)) return 'polemica';
  if (/crise|demit|demiss|derrota|perde|vexame|eliminad|lesão|lesao|rebaix|pressão|pressao|queda|tropeç|tropec/.test(x)) return 'crise';
  if (/vence|vit[oó]ria|goleia|golea|lider|ponta|título|titulo|campe|classific|sorri|elogi|show|brilha|decide|virada|recorde/.test(x)) return 'festa';
  return 'neutro';
}
const MOOD_STICKER: Record<CapaMood, [string, string, string]> = {
  festa: ['🔥', 'TÁ VOANDO', '#FFD23F'],
  crise: ['😬', 'CLIMA TENSO', '#FF5A5F'],
  mercado: ['💰', 'MERCADO', '#2FD07F'],
  polemica: ['👀', 'POLÊMICA', '#FF9F1C'],
  neutro: ['⚽', 'RESENHA', '#C9A7FF'],
};

const lum = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const n = parseInt(m[1]!, 16);
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};

type CardTier = { from: string; to: string; edge: string; ink: string; sub: string };
const TIERS: Record<'craque' | 'ouro' | 'prata' | 'bronze', CardTier> = {
  craque: { from: '#7B2FF7', to: '#24083F', edge: '#FFD23F', ink: '#FFFFFF', sub: '#FFD23F' },
  ouro: { from: '#F7E08A', to: '#C9972E', edge: '#FFF3C4', ink: '#2B1D05', sub: '#5A3E0A' },
  prata: { from: '#F1F3F6', to: '#A9B0BA', edge: '#FFFFFF', ink: '#1E232B', sub: '#3F4653' },
  bronze: { from: '#EDB685', to: '#9A6136', edge: '#FBD9BA', ink: '#2A1508', sub: '#4E2A12' },
};

/**
 * Cartinha do Time da Rodada (desenho próprio, não imita carta de jogo nenhum): cor pela nota
 * (ouro 9-10, prata 7-8, bronze até 6; craque em roxo e dourado), nota e posição no canto,
 * escudo, camisa do clube no lugar do rosto, nome e a linha do jogo (gols, assistências, minutos).
 */
function playerCard(cx: number, cy: number, p: { name: string; crest: string | null; rating: number; goals: number; assists: number; minutes?: number; mom?: boolean; pos?: string; craque: boolean; noStats?: boolean }, c1: string, c2: string): string {
  const w = 168, h = 196, x = cx - w / 2, y = cy - h / 2, c = 22;
  const t = p.craque ? TIERS.craque : p.rating >= 9 ? TIERS.ouro : p.rating >= 7 ? TIERS.prata : TIERS.bronze;
  const id = `cg${Math.round(cx)}_${Math.round(cy)}`;
  const shape = `M${x + c} ${y} L${x + w - c} ${y} L${x + w} ${y + c} L${x + w} ${y + h - 30} L${cx} ${y + h} L${x} ${y + h - 30} L${x} ${y + c} Z`;
  let o = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="${t.from}"/><stop offset="1" stop-color="${t.to}"/></linearGradient></defs>`;
  o += `<path d="${shape}" transform="translate(5 8)" fill="#000" fill-opacity="0.4"/>`;
  o += `<path d="${shape}" fill="url(#${id})" stroke="${t.edge}" stroke-width="${p.craque ? 5 : 3}" stroke-linejoin="round"/>`;
  // brilho diagonal
  o += `<path d="M${x + w * 0.55} ${y + 3} L${x + w - c + 2} ${y + 3} L${x + w * 0.2} ${y + h * 0.75} L${x + 3} ${y + h * 0.75} Z" fill="#FFFFFF" fill-opacity="0.12"/>`;
  // nota em destaque, no mesmo canto: selo escuro (dourado no craque) com o número grande
  const nb = p.craque ? '#FFD23F' : '#0A0D12';
  const nf = p.craque ? '#0A0D12' : p.rating >= 9 ? '#FFD23F' : '#FFFFFF';
  o += `<rect x="${x + 8}" y="${y + 12}" width="52" height="64" rx="12" fill="${nb}" stroke="${t.edge}" stroke-width="2"/>`;
  o += text(p.rating.toFixed(0), x + 34, y + 56, { font: F.black, size: p.rating >= 10 ? 38 : 44, anchor: 'middle', fill: nf });
  o += text('NOTA', x + 34, y + 71, { font: F.black, size: 11, anchor: 'middle', fill: nf, tracking: 0.12 });
  o += text(p.pos ?? '', x + 34, y + 96, { font: F.black, size: 18, anchor: 'middle', fill: t.ink, tracking: 0.04 });
  if (p.craque || p.mom) {
    const eu = emojiUri('⭐');
    if (eu) o += `<image href="${eu}" x="${x + w - 40}" y="${y + 14}" width="28" height="28"/>`;
  }
  // escudo grande no centro da carta
  if (p.crest) o += `<image href="${p.crest}" x="${cx - 34}" y="${y + 30}" width="84" height="84" preserveAspectRatio="xMidYMid meet" filter="url(#cardCrest)"/>`;
  else o += crest(null, p.name, cx + 8, y + 72, 70);
  // nome
  const nm = up(p.name.split(' ').slice(-1)[0] ?? p.name);
  o += `<rect x="${x + 10}" y="${y + 122}" width="${w - 20}" height="2" fill="${t.sub}" fill-opacity="0.45"/>`;
  o += text(nm, cx, y + (p.noStats ? 156 : 145), { font: F.black, size: p.noStats ? 26 : 22, anchor: 'middle', fill: t.ink, maxWidth: w - 24 });
  if (p.noStats) return o;
  // linha do jogo
  const cols: Array<[string, string]> = [['GOL', String(p.goals)], ['AST', String(p.assists)], ['MIN', String(p.minutes ?? 90)]];
  cols.forEach(([k, v], i) => {
    const sx = cx + (i - 1) * 36;
    o += text(v, sx, y + 162, { font: F.black, size: 18, anchor: 'middle', fill: t.ink });
    o += text(k, sx, y + 174, { font: F.bold, size: 10, anchor: 'middle', fill: t.sub, tracking: 0.08 });
  });
  return o;
}

/** Camisa desenhada (figurinha): cor do clube, gola e mangas na segunda cor, escudo no peito e a nota grande. */
function kitShirt(cx: number, cy: number, w: number, c1: string, c2: string, crestImg: string | null, rating: number, gold: boolean, plain = false): string {
  const h = w * 0.95, x = cx - w / 2, y = cy - h / 2;
  const P = (px: number, py: number) => `${(x + (px / 100) * w).toFixed(1)} ${(y + (py / 100) * h).toFixed(1)}`;
  const body = `M${P(36, 2)} Q${P(50, 14)} ${P(64, 2)} L${P(86, 9)} L${P(100, 32)} L${P(84, 42)} L${P(80, 34)} L${P(80, 100)} L${P(20, 100)} L${P(20, 34)} L${P(16, 42)} L${P(0, 32)} L${P(14, 9)} Z`;
  const ink = lum(c1) > 0.62 ? '#0A0D12' : '#FFFFFF';
  let o = `<path d="${body}" transform="translate(4 7)" fill="#000" fill-opacity="0.35"/>`;
  o += `<path d="${body}" fill="${c1}" stroke="${gold ? '#FFF3B0' : '#0A0D12'}" stroke-opacity="${gold ? 1 : 0.35}" stroke-width="${gold ? 5 : 3}" stroke-linejoin="round"/>`;
  // mangas e gola na segunda cor
  o += `<path d="M${P(100, 32)} L${P(84, 42)} L${P(81, 36)} L${P(96, 26)} Z" fill="${c2}"/><path d="M${P(0, 32)} L${P(16, 42)} L${P(19, 36)} L${P(4, 26)} Z" fill="${c2}"/>`;
  o += `<path d="M${P(36, 2)} Q${P(50, 14)} ${P(64, 2)} Q${P(50, 22)} ${P(36, 2)} Z" fill="${c2}"/>`;
  // listra lateral
  o += `<rect x="${x + w * 0.2}" y="${y + h * 0.9}" width="${w * 0.6}" height="${h * 0.06}" fill="${c2}" fill-opacity="0.9"/>`;
  if (crestImg) o += `<image href="${crestImg}" x="${x + w * 0.58}" y="${y + h * 0.15}" width="${w * 0.15}" height="${w * 0.15}" preserveAspectRatio="xMidYMid meet"/>`;
  if (plain) return o;
  o += text('NOTA', cx, y + h * 0.44, { font: F.black, size: w * 0.11, anchor: 'middle', fill: ink, tracking: 0.12 });
  o += text(rating.toFixed(0), cx, y + h * 0.84, { font: F.black, size: w * 0.38, anchor: 'middle', fill: ink });
  if (gold) {
    const eu = emojiUri('⭐');
    if (eu) o += `<image href="${eu}" x="${x + w * 0.27}" y="${y + h * 0.15}" width="${w * 0.15}" height="${w * 0.15}"/>`;
  }
  return o;
}

/** Time da Rodada: campo visto de cima com os 11 por linha, escudo, nome, nota e o craque destacado em dourado. */

/** Scout da partida: placar, gols com minuto, barras de estatística lado a lado, destaques e tática. */
function scoutArt(s: Extract<ArtSpec, { kind: 'scout' }>): string {
  let b = '';
  // cor escura some no fundo escuro: troca por branco/dourado
  const vis = (c: string, alt: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
    if (!m) return alt;
    const n = parseInt(m[1]!, 16), r = (n >> 16) & 255, g = (n >> 8) & 255, bl = n & 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl < 60 ? alt : c;
  };
  const hc = vis(s.home.color, '#E6E9EE');
  let ac = vis(s.away.color, '#FFD23F');
  if (ac.toLowerCase() === hc.toLowerCase()) ac = hc === '#FFD23F' ? '#E6E9EE' : '#FFD23F';
  // placar
  const py = 280;
  const ng = Math.min(3, Math.max(s.home.goals.length, s.away.goals.length));
  const ph = (s.home.pen !== null ? 196 : 160) + ng * 30 + (ng ? 12 : 0);
  b += `<rect x="${PAD - 16}" y="${py}" width="${W - PAD * 2 + 32}" height="${ph}" rx="28" fill="#0A0D12" fill-opacity="0.86" stroke="#FFFFFF" stroke-opacity="0.08"/>`;
  b += `<rect x="${PAD - 16}" y="${py}" width="10" height="${ph}" rx="5" fill="${hc}"/><rect x="${W - PAD + 6}" y="${py}" width="10" height="${ph}" rx="5" fill="${ac}"/>`;
  const side = (x: number, t: ScoutSide, anchor: 'start' | 'end') => {
    const cx = anchor === 'start' ? x + 62 : x - 62;
    let g = crest(t.crest, t.name, cx, py + 78, 110);
    const tx = anchor === 'start' ? x + 136 : x - 136;
    g += text(up(t.name), tx, py + 66, { font: F.black, size: 40, fill: '#FFFFFF', anchor, maxWidth: 225 });
    if (t.coach) g += text(`@${t.coach}`, tx, py + 104, { font: F.bodyBold, size: 24, fill: '#C9A7FF', anchor, maxWidth: 225 });
    t.goals.slice(0, 3).forEach((gl, i) => {
      const gy = py + (s.home.pen !== null ? 200 : 168) + i * 30;
      g += `<circle cx="${anchor === 'start' ? x + 14 : x - 14}" cy="${gy - 8}" r="8" fill="#FFFFFF"/><circle cx="${anchor === 'start' ? x + 14 : x - 14}" cy="${gy - 8}" r="3.5" fill="#0A0D12"/>`;
      g += text(`${gl.name} ${gl.mins}`.trim(), anchor === 'start' ? x + 32 : x - 32, gy, { font: F.bodyBold, size: 23, fill: '#E6E9EE', anchor, maxWidth: 330 });
    });
    return g;
  };
  b += side(PAD + 8, s.home, 'start') + side(W - PAD - 8, s.away, 'end');
  b += text(`${s.home.score}×${s.away.score}`, W / 2, py + 120, { font: F.black, size: 118, anchor: 'middle', fill: '#FFFFFF' });
  if (s.home.pen !== null && s.away.pen !== null) b += text(`PÊNALTIS ${s.home.pen}–${s.away.pen}`, W / 2, py + 162, { font: F.black, size: 28, anchor: 'middle', fill: '#FFD23F', tracking: 0.08 });
  // estatísticas
  const vLines = s.verdict ? wrap(s.verdict, F.bodyBold, 26, W - PAD * 2 - 40, 2) : [];
  const sy = py + ph + 50, bw = 360;
  const tail = 14 + 176 + 200 + (vLines.length ? 48 + 30 + vLines.length * 34 : 0);
  const over = sy + 40 + s.stats.length * 76 + tail - (H - 60);
  const rowH = over > 0 ? Math.max(60, 76 - Math.ceil(over / Math.max(1, s.stats.length))) : 76;
  b += text('NÚMEROS DO JOGO', W / 2, sy, { font: F.black, size: 30, anchor: 'middle', fill: '#FFD23F', tracking: 0.14 });
  s.stats.forEach((st, i) => {
    const y = sy + 40 + i * rowH;
    const tot = st.h + st.a || 1;
    const hw = Math.max(6, (st.h / tot) * bw), aw = Math.max(6, (st.a / tot) * bw);
    const hWin = st.h > st.a, aWin = st.a > st.h;
    b += text(up(st.label), W / 2, y + 22, { font: F.bold, size: 24, anchor: 'middle', fill: '#AEB7C2', tracking: 0.1 });
    b += `<rect x="${W / 2 - 12 - bw}" y="${y + 34}" width="${bw}" height="16" rx="8" fill="#FFFFFF" fill-opacity="0.08"/><rect x="${W / 2 - 12 - hw}" y="${y + 34}" width="${hw}" height="16" rx="8" fill="${hc}" fill-opacity="${hWin ? 1 : 0.55}"/>`;
    b += `<rect x="${W / 2 + 12}" y="${y + 34}" width="${bw}" height="16" rx="8" fill="#FFFFFF" fill-opacity="0.08"/><rect x="${W / 2 + 12}" y="${y + 34}" width="${aw}" height="16" rx="8" fill="${ac}" fill-opacity="${aWin ? 1 : 0.55}"/>`;
    b += text(`${st.h}${st.unit ?? ''}`, PAD, y + 50, { font: F.black, size: 44, fill: hWin ? '#FFFFFF' : '#8C97A6' });
    b += text(`${st.a}${st.unit ?? ''}`, W - PAD, y + 50, { font: F.black, size: 44, anchor: 'end', fill: aWin ? '#FFFFFF' : '#8C97A6' });
  });
  // destaques
  const hy = sy + 40 + s.stats.length * rowH + 14;
  const n = Math.min(3, s.highlights.length);
  const gap = 16, cw = (W - PAD * 2 - gap * (n - 1)) / Math.max(1, n);
  const toneC = { gold: '#FFD23F', green: '#2FD07F', red: '#FF5A5F' } as const;
  s.highlights.slice(0, 3).forEach((h, i) => {
    const x = PAD + i * (cw + gap);
    const col = toneC[h.tone];
    b += `<rect x="${x}" y="${hy}" width="${cw}" height="176" rx="20" fill="#0A0D12" fill-opacity="0.86" stroke="${col}" stroke-opacity="0.7" stroke-width="2"/>`;
    b += text(up(h.tag), x + 20, hy + 38, { font: F.black, size: 24, fill: col, tracking: 0.1, maxWidth: cw - 40 });
    b += crest(h.crest, h.club, x + 44, hy + 100, 54);
    b += text(h.name, x + 82, hy + 96, { font: F.black, size: 32, fill: '#FFFFFF', maxWidth: cw - (h.nota !== null ? 160 : 100) });
    b += text(h.line, x + 82, hy + 128, { font: F.bodyBold, size: 20, fill: '#AEB7C2', maxWidth: cw - 100 });
    if (h.nota !== null) {
      b += `<rect x="${x + cw - 74}" y="${hy + 60}" width="56" height="56" rx="12" fill="${col}"/>`;
      b += text(String(h.nota), x + cw - 46, hy + 100, { font: F.black, size: 36, anchor: 'middle', fill: '#0A0D12' });
    }
  });
  // tática e veredito
  const ty = hy + 200;
  if (s.home.tactic || s.away.tactic) {
    b += text('TÁTICA', W / 2, ty + 26, { font: F.black, size: 22, anchor: 'middle', fill: '#FFD23F', tracking: 0.14 });
    b += text(up(s.home.tactic ?? '—'), PAD, ty + 28, { font: F.bold, size: 24, fill: '#E6E9EE', maxWidth: W / 2 - PAD - 70, tracking: 0.04 });
    b += text(up(s.away.tactic ?? '—'), W - PAD, ty + 28, { font: F.bold, size: 24, anchor: 'end', fill: '#E6E9EE', maxWidth: W / 2 - PAD - 70, tracking: 0.04 });
  }
  if (s.verdict) {
    const lines = vLines;
    b += `<rect x="${PAD - 10}" y="${ty + 48}" width="${W - PAD * 2 + 20}" height="${30 + lines.length * 34}" rx="14" fill="url(#brand)" fill-opacity="0.9"/>`;
    lines.forEach((l, i) => (b += text(l, W / 2, ty + 84 + i * 34, { font: F.bodyBold, size: 26, anchor: 'middle', fill: '#FFFFFF' })));
  }
  const kw = width(up(s.kicker), F.bold, 28, 0.12) + 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.08 0"/></filter>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.72"/>
  ${brandLockup(W / 2, 110)}
  <rect x="${(W - Math.min(kw, W - 80)) / 2}" y="206" width="${Math.min(kw, W - 80)}" height="46" rx="23" fill="url(#brand)"/>
  ${text(up(s.kicker), W / 2, 239, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12, anchor: 'middle', maxWidth: W - 120 })}
  ${b}
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  ${s.venue ? text(up(s.venue), PAD, H - 26, { font: F.bold, size: 20, fill: '#AEB7C2', tracking: 0.08, maxWidth: W - PAD * 2 - 220 }) : text(up(s.footer), PAD, H - 26, { font: F.bold, size: 22, fill: '#AEB7C2', tracking: 0.1 })}
  ${text(BRAND.handle, W - PAD, H - 26, { font: F.black, size: 22, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/** Destaque da partida: a carta do jogador em tamanho grande, números do jogo, placar e uma frase de resenha. */
function destaqueArt(s: Extract<ArtSpec, { kind: 'destaque' }>): string {
  const p = s.player;
  const [c1] = s.colors;
  let b = '';
  // carta grande (a mesma carta do Time da Rodada, ampliada)
  const scale = 2.15, cy = 520;
  b += `<ellipse cx="${W / 2}" cy="${cy + 40}" rx="330" ry="250" fill="${c1}" fill-opacity="0.22" filter="url(#glow)"/>`;
  b += `<g transform="translate(${W / 2} ${cy}) scale(${scale}) translate(${-W / 2} ${-cy})">${playerCard(W / 2, cy, { name: p.name, crest: p.crest, rating: p.rating, goals: p.goals, assists: p.assists, minutes: p.minutes, mom: p.mom, pos: p.pos, craque: p.mom || !!s.gold, noStats: true }, s.colors[0], s.colors[1])}</g>`;
  // nome e clube
  const ny = cy + 98 * scale + 92;
  b += text(up(p.name), W / 2, ny, { font: F.black, size: 76, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - PAD * 2 });
  b += text(`${up(p.club)}${p.coach ? `  ·  @${p.coach}` : ''}`, W / 2, ny + 46, { font: F.bold, size: 28, anchor: 'middle', fill: '#C9A7FF', tracking: 0.06, maxWidth: W - PAD * 2 });
  // números
  const boxes: Array<[string, string]> = [['NOTA OFICIAL', String(p.rating)], ['GOLS', String(p.goals)], ['ASSIST.', String(p.assists)], p.donos !== undefined ? ['NOTA DONOS', String(p.donos).replace('.', ',')] : ['MINUTOS', String(p.minutes)]];
  const bw = 200, gap = 18, bx0 = (W - (bw * 4 + gap * 3)) / 2, by = ny + 78;
  boxes.forEach(([k, v], i) => {
    const x = bx0 + i * (bw + gap);
    const hot = i === 0 || (i === 1 && p.goals > 0) || (i === 2 && p.assists > 0) || (i === 3 && p.donos !== undefined);
    b += `<rect x="${x}" y="${by}" width="${bw}" height="112" rx="18" fill="#0A0D12" fill-opacity="0.86" stroke="${hot ? '#FFD23F' : '#FFFFFF'}" stroke-opacity="${hot ? 0.9 : 0.12}" stroke-width="2"/>`;
    b += text(v, x + bw / 2, by + 66, { font: F.black, size: 56, anchor: 'middle', fill: hot ? '#FFD23F' : '#FFFFFF' });
    b += text(k, x + bw / 2, by + 96, { font: F.black, size: 18, anchor: 'middle', fill: '#AEB7C2', tracking: 0.12 });
  });
  // placar
  const my = by + 140;
  b += `<rect x="${PAD}" y="${my}" width="${W - PAD * 2}" height="74" rx="37" fill="#0A0D12" fill-opacity="0.86"/>`;
  b += crest(s.match.homeCrest, s.match.home, PAD + 46, my + 37, 50) + crest(s.match.awayCrest, s.match.away, W - PAD - 46, my + 37, 50);
  b += text(`${up(s.match.home)}  ${s.match.score}  ${up(s.match.away)}`, W / 2, my + 48, { font: F.black, size: 32, anchor: 'middle', fill: '#FFFFFF', maxWidth: W - PAD * 2 - 150 });
  if (s.match.pens) b += text(`PÊNALTIS ${s.match.pens}`, W / 2, my + 100, { font: F.black, size: 22, anchor: 'middle', fill: '#FFD23F', tracking: 0.1 });
  // frase
  if (s.line) {
    const ly = my + (s.match.pens ? 118 : 96);
    const lines = wrap(s.line, F.bodyBold, 28, W - PAD * 2 - 40, 2);
    b += `<rect x="${PAD}" y="${ly}" width="${W - PAD * 2}" height="${28 + lines.length * 36}" rx="16" fill="url(#brand)" fill-opacity="0.92"/>`;
    lines.forEach((l, i) => (b += text(l, W / 2, ly + 40 + i * 36, { font: F.bodyBold, size: 28, anchor: 'middle', fill: '#FFFFFF' })));
  }
  const kw = width(up(s.kicker), F.bold, 28, 0.12) + 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="60"/></filter>
    <filter id="cardCrest" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#000" flood-opacity="0.35"/></filter>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="11" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.08 0"/></filter>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.7"/>
  ${brandLockup(W / 2, 110)}
  <rect x="${(W - Math.min(kw, W - 80)) / 2}" y="206" width="${Math.min(kw, W - 80)}" height="46" rx="23" fill="${s.gold ? GOLD : 'url(#brand)'}"/>
  ${text(up(s.kicker), W / 2, 239, { font: F.bold, size: 28, fill: s.gold ? '#0A0D12' : '#fff', tracking: 0.12, anchor: 'middle', maxWidth: W - 120 })}
  ${b}
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  ${text(up(s.footer), PAD, H - 26, { font: F.bold, size: 22, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 240 })}
  ${text(BRAND.handle, W - PAD, H - 26, { font: F.black, size: 22, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}


export interface TecRow { photo?: string | null; coach: string; club: string; crest: string | null; points: number; avg: number; games: number; rank: number; titles: number; list: string }

/** Troféu desenhado (sem emoji): taça cheia na cor pedida. */
function cupGlyph(cx: number, cy: number, h: number, fill: string): string {
  const s = h / 24;
  return `<g transform="translate(${cx - 12 * s} ${cy - 12 * s}) scale(${s})"><path d="M6 2h12v6a6 6 0 0 1-12 0z" fill="${fill}"/><path d="M6 4H2.5v2a4 4 0 0 0 4 4M18 4h3.5v2a4 4 0 0 1-4 4" fill="none" stroke="${fill}" stroke-width="1.8"/><rect x="10.6" y="13.5" width="2.8" height="4.5" fill="${fill}"/><rect x="7" y="18" width="10" height="3.6" rx="1" fill="${fill}"/></g>`;
}


/** Enquete da Rodada: o lance em destaque (escudos, placar, o número que deu o que falar e a pergunta). */
function enqueteArt(s: Extract<ArtSpec, { kind: 'enquete' }>): string {
  const items = s.items.slice(0, 3);
  const one = items.length === 1;
  const cs = one ? 190 : items.length === 2 ? 120 : 96;
  const cSize = one ? 44 : 32, cLh = one ? 54 : 40, qSize = one ? 36 : 27, qLh = one ? 46 : 34;
  const blocks = items.map((it) => {
    const ctx = wrap(it.context, F.black, cSize, W - PAD * 2 - 20, 2);
    const qt = it.question.replace(/^[^:]+:\s*/, '').split(/(?<=[.!])\s+/).filter(Boolean).at(-1) ?? it.question;
    const q = wrap(qt, F.black, one ? qSize + 10 : qSize, W - PAD * 2 - 40, 2);
    const h = 40 + cs + 46 + 30 + ctx.length * cLh + 14 + q.length * qLh + 34;
    return { it, ctx, q, h };
  });
  const gap = 24, top = 300, bottom = H - 130;
  const total = blocks.reduce((a, b) => a + b.h, 0) + gap * (blocks.length - 1);
  let y = top + Math.max(0, (bottom - top - total) / 2);
  let b = '';
  for (const { it, ctx, q, h } of blocks) {
    b += `<rect x="${PAD - 24}" y="${y}" width="${W - PAD * 2 + 48}" height="${h}" rx="28" fill="#0B0820" fill-opacity="0.9" stroke="#FFD23F" stroke-opacity="0.55" stroke-width="3"/>`;
    const cy = y + 40 + cs / 2;
    const lx = PAD + 40 + cs / 2, rx = W - PAD - 40 - cs / 2;
    b += it.homeCrest ? `<image href="${it.homeCrest}" x="${lx - cs / 2}" y="${cy - cs / 2}" width="${cs}" height="${cs}" preserveAspectRatio="xMidYMid meet"/>` : crest(null, it.home, lx, cy, cs * 0.8);
    b += it.awayCrest ? `<image href="${it.awayCrest}" x="${rx - cs / 2}" y="${cy - cs / 2}" width="${cs}" height="${cs}" preserveAspectRatio="xMidYMid meet"/>` : crest(null, it.away, rx, cy, cs * 0.8);
    b += text(it.score.replace('×', ' × '), W / 2, cy + (one ? 40 : 28), { font: F.black, size: one ? 120 : 84, anchor: 'middle', fill: '#FFFFFF' });
    b += text(up(it.home), lx, cy + cs / 2 + 34, { font: F.bold, size: one ? 26 : 21, anchor: 'middle', fill: '#D9C2FF', maxWidth: cs + 140 });
    b += text(up(it.away), rx, cy + cs / 2 + 34, { font: F.bold, size: one ? 26 : 21, anchor: 'middle', fill: '#D9C2FF', maxWidth: cs + 140 });
    let ty = cy + cs / 2 + 46 + 30 + cSize * 0.6;
    for (const l of ctx) { b += text(l, W / 2, ty, { font: F.black, size: cSize, anchor: 'middle', fill: '#FFD23F' }); ty += cLh; }
    ty += 14;
    for (const l of q) { b += text(l, W / 2, ty + (one ? 10 : 0), { font: F.black, size: one ? qSize + 10 : qSize, anchor: 'middle', fill: '#FFFFFF' }); ty += qLh + (one ? 10 : 0); }
    y += h + gap;
  }
  const head = items.length === 1 ? 'A ENQUETE DA RODADA' : 'AS ENQUETES DA RODADA';
  const kw = width(head, F.bold, 30, 0.12) + 44;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient></defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.6"/>
  ${brandLockup(W / 2, 110)}
  <rect x="${(W - kw) / 2}" y="200" width="${kw}" height="50" rx="25" fill="url(#brand)"/>
  ${text(head, W / 2, 236, { font: F.bold, size: 30, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${text(`RODADA ${s.round} · ${up(s.division)}`, W / 2, 280, { font: F.black, size: 22, fill: '#FFD23F', tracking: 0.1, anchor: 'middle' })}
  ${b}
  <rect x="${(W - 520) / 2}" y="${H - 112}" width="520" height="56" rx="28" fill="#FFD23F"/>
  ${text('VOTA NA ENQUETE AQUI EMBAIXO', W / 2, H - 74, { font: F.black, size: 26, fill: '#0A0D12', anchor: 'middle', tracking: 0.06 })}
</svg>`;
}

const WEEK = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
function dayLabel(d: string | null): string | null {
  if (!d || !/^\d{4}-\d{2}-\d{2}/.test(d)) return null;
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number);
  const wd = new Date(Date.UTC(y!, m! - 1, dd!)).getUTCDay();
  return `${WEEK[wd]} ${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

/** Placar de partida no formato da tela de jogo do SM (estádio, divisão, público, escudos, placar, técnicos e gols), com a nossa marca. */
function partidaArt(s: Extract<ArtSpec, { kind: 'partida' }>): string {
  const pos = s.mode === 'pos' && !!s.score;
  const x0 = 40, x1 = W - 40, cw = x1 - x0;
  const top = 268;
  const lx = x0 + 190, rx = x1 - 190;
  let b = '', defs = '';
  // cabeçalho do card: estádio · divisão · público
  const hy = top + 58;
  b += text('Estádio', x0 + 40, hy, { font: F.body, size: 24, fill: '#B9B2D6' });
  b += text(s.venue ?? `Casa do ${s.home.name}`, x0 + 40, hy + 40, { font: F.black, size: 34, fill: '#7FE0A8', maxWidth: 330 });
  b += text(up(s.division), W / 2, hy + 22, { font: F.black, size: 34, fill: '#FFD23F', anchor: 'middle', tracking: 0.04 });
  b += text(`RODADA ${s.round} · T${s.season}`, W / 2, hy + 56, { font: F.bold, size: 22, fill: '#B9B2D6', anchor: 'middle', tracking: 0.08 });
  const rl = pos ? 'Público' : 'Data';
  const rv = pos ? (s.crowd ?? '—') : (dayLabel(s.date) ?? 'Próxima rodada');
  b += text(rl, x1 - 40, hy, { font: F.body, size: 24, fill: '#B9B2D6', anchor: 'end' });
  b += text(rv, x1 - 40, hy + 40, { font: F.black, size: 34, fill: '#FFFFFF', anchor: 'end', maxWidth: 300 });
  const dv = hy + 82;
  b += `<rect x="${x0 + 40}" y="${dv}" width="${cw - 80}" height="2" fill="#FFFFFF" fill-opacity="0.16"/>`;
  // escudos em caixas
  const cy = dv + 140, box = 190;
  for (const [side, cx] of [[s.home, lx], [s.away, rx]] as const) {
    b += `<rect x="${cx - box / 2}" y="${cy - box / 2}" width="${box}" height="${box}" rx="30" fill="#1B1533" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="2"/>`;
    b += side.crest ? `<image href="${side.crest}" x="${cx - box * 0.38}" y="${cy - box * 0.38}" width="${box * 0.76}" height="${box * 0.76}" preserveAspectRatio="xMidYMid meet"/>` : crest(null, side.name, cx, cy, box * 0.7);
  }
  // placar e status
  if (pos) b += text(`${s.score![0]} – ${s.score![1]}`, W / 2, cy + 52, { font: F.black, size: 158, fill: '#FFFFFF', anchor: 'middle' });
  else b += text('×', W / 2, cy + 44, { font: F.black, size: 150, fill: '#FFFFFF', anchor: 'middle' });
  const st = pos ? 'FIM DE JOGO' : 'PRÉ-JOGO';
  const sw = width(st, F.black, 34, 0.06) + 56;
  b += `<rect x="${W / 2 - sw / 2}" y="${cy + 92}" width="${sw}" height="58" rx="14" fill="${pos ? '#1F6B45' : '#6B4D0F'}"/>`;
  b += text(st, W / 2, cy + 133, { font: F.black, size: 34, fill: pos ? '#7FFFB2' : '#FFD23F', anchor: 'middle', tracking: 0.06 });
  // nomes dos clubes
  const ny = cy + box / 2 + 56;
  b += text(s.home.name, lx, ny, { font: F.black, size: 40, fill: '#7FE0A8', anchor: 'middle', maxWidth: 330 });
  b += text(s.away.name, rx, ny, { font: F.black, size: 40, fill: '#7FE0A8', anchor: 'middle', maxWidth: 330 });
  // técnicos: foto com coroa + nome
  const ty = ny + 62, pr = 32;
  const coachRow = (side: PartidaSide, cx: number, id: string) => {
    const name = side.coach ? side.coach.replace(/^@/, '').replace(/\s*\.+$/, '') : 'Sem técnico';
    const nw = Math.min(width(name, F.bodyBold, 28), 240);
    const px = cx - (pr * 2 + 14 + nw) / 2 + pr;
    defs += `<clipPath id="cp${id}"><circle cx="${px}" cy="${ty}" r="${pr}"/></clipPath>`;
    let g = `<circle cx="${px}" cy="${ty}" r="${pr + 3}" fill="#FFFFFF" fill-opacity="0.85"/>`;
    g += side.photo ? `<circle cx="${px}" cy="${ty}" r="${pr}" fill="#1A1A1F"/><image href="${side.photo}" x="${px - pr}" y="${ty - pr}" width="${pr * 2}" height="${pr * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#cp${id})"/>` : silhouette(px, ty, pr);
    // coroa
    const kx = px + pr * 0.62, ky = ty + pr * 0.62;
    g += `<circle cx="${kx}" cy="${ky}" r="15" fill="#F2B705" stroke="#0B0820" stroke-width="3"/><path d="M${kx - 8} ${ky + 5} L${kx - 9} ${ky - 5} L${kx - 4} ${ky - 1} L${kx} ${ky - 7} L${kx + 4} ${ky - 1} L${kx + 9} ${ky - 5} L${kx + 8} ${ky + 5} Z" fill="#FFFFFF"/>`;
    g += text(name, px + pr + 14, ty + 10, { font: F.bodyBold, size: 28, fill: '#E6E1F5', maxWidth: 240 });
    return g;
  };
  b += coachRow(s.home, lx, 'h') + coachRow(s.away, rx, 'a');
  // gols (pós) ou posição e forma (pré)
  let gy = ty + 82;
  let bottom = gy;
  if (pos) {
    const n = Math.max(s.home.goals.length, s.away.goals.length, 1);
    s.home.goals.slice(0, 5).forEach((g, i) => (b += text(g, x0 + 40, gy + i * 42, { font: F.bold, size: 32, fill: '#FFFFFF', maxWidth: cw / 2 - 60 })));
    s.away.goals.slice(0, 5).forEach((g, i) => (b += text(g, x1 - 40, gy + i * 42, { font: F.bold, size: 32, fill: '#FFFFFF', anchor: 'end', maxWidth: cw / 2 - 60 })));
    if (!s.home.goals.length && !s.away.goals.length) b += text('SEM GOLS', W / 2, gy, { font: F.bold, size: 30, fill: '#B9B2D6', anchor: 'middle', tracking: 0.08 });
    bottom = gy + (Math.min(n, 5) - 1) * 42 + 30;
    if (s.poss) {
      const [ph, pa] = s.poss, tot = ph + pa || 1;
      const by = bottom + 58, bx = x0 + 40, bw = cw - 80, bh = 26;
      b += `<rect x="${x0 + 40}" y="${bottom + 22}" width="${cw - 80}" height="2" fill="#FFFFFF" fill-opacity="0.16"/>`;
      b += text('POSSE DE BOLA', W / 2, by + 6, { font: F.bold, size: 26, fill: '#B9B2D6', anchor: 'middle', tracking: 0.1 });
      b += text(`${ph}%`, bx, by + 10, { font: F.black, size: 44, fill: '#FFFFFF' });
      b += text(`${pa}%`, bx + bw, by + 10, { font: F.black, size: 44, fill: '#FFFFFF', anchor: 'end' });
      const hw = Math.round((bw * ph) / tot);
      const ty2 = by + 30;
      defs += `<clipPath id="possClip"><rect x="${bx}" y="${ty2}" width="${bw}" height="${bh}" rx="${bh / 2}"/></clipPath>`;
      b += `<g clip-path="url(#possClip)"><rect x="${bx}" y="${ty2}" width="${bw}" height="${bh}" fill="#3A3157"/><rect x="${bx}" y="${ty2}" width="${hw}" height="${bh}" fill="${ph >= pa ? '#7FE0A8' : '#8E7CC3'}"/><rect x="${bx + hw}" y="${ty2}" width="${bw - hw}" height="${bh}" fill="${pa > ph ? '#7FE0A8' : '#8E7CC3'}"/><rect x="${bx + hw - 2}" y="${ty2}" width="4" height="${bh}" fill="#0B0820"/></g>`;
      bottom = ty2 + bh + 4;
    }
  } else {
    for (const [side, cx] of [[s.home, lx], [s.away, rx]] as const) {
      const line = [side.pos ? `${side.pos}º` : null, side.points !== null ? `${side.points} PTS` : null].filter(Boolean).join(' · ');
      if (line) b += text(line, cx, gy, { font: F.black, size: 34, fill: '#FFFFFF', anchor: 'middle' });
      const f = side.form.slice(-5), dw = 40;
      f.forEach((r, i) => {
        const dx = cx - (f.length * dw) / 2 + i * dw + dw / 2;
        const col = r === 'V' ? '#2FD07F' : r === 'D' ? '#F0444B' : '#8C97A6';
        b += `<rect x="${dx - 16}" y="${gy + 24}" width="32" height="32" rx="8" fill="${col}"/>`;
        b += text(r, dx, gy + 49, { font: F.black, size: 22, fill: '#0B0820', anchor: 'middle' });
      });
    }
    bottom = gy + 62;
  }
  const ch = bottom - top + 44;
  const card = `<rect x="${x0}" y="${top}" width="${cw}" height="${ch}" rx="34" fill="#0B0820" fill-opacity="0.9" stroke="#8E2DE2" stroke-opacity="0.7" stroke-width="3"/>`;
  // manchete abaixo do card
  const lines = wrap(s.headline, F.black, 64, W - PAD * 2, 2);
  const avail = H - 110 - (top + ch);
  let hy2 = top + ch + Math.max(104, (avail - lines.length * 70) / 2 + 52);
  let head = `<rect x="${x0}" y="${hy2 - 74}" width="${cw}" height="${lines.length * 70 + 50}" rx="26" fill="#0B0820" fill-opacity="0.85" stroke="#FFD23F" stroke-opacity="0.6" stroke-width="3"/>`;
  for (const l of lines) { head += text(up(l), W / 2, hy2, { font: F.black, size: 64, fill: '#FFD23F', anchor: 'middle', maxWidth: cw - 60 }); hy2 += 70; }
  const kick = `${pos ? 'PÓS-JOGO' : 'PRÉ-JOGO'} · RODADA ${s.round}`;
  const kw = width(kick, F.bold, 30, 0.12) + 44;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>${defs}</defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.55"/>
  ${brandLockup(W / 2, 104)}
  <rect x="${(W - kw) / 2}" y="196" width="${kw}" height="50" rx="25" fill="url(#brand)"/>
  ${text(kick, W / 2, 232, { font: F.bold, size: 30, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${card}
  ${b}
  ${head}
  ${brandAvatar(W / 2 - 132, H - 58, 30)}
  ${text(BRAND.handle, W / 2 - 90, H - 46, { font: F.black, size: 32, fill: '#FFFFFF', tracking: 0.08 })}
</svg>`;
}

/** Resultado do sorteio: as duas divisões lado a lado, clube + técnico, com o pote de origem. */
function sorteioArt(s: Extract<ArtSpec, { kind: 'sorteio' }>): string {
  const colW = (W - PAD * 2 - 24) / 2;
  const top = 360, rh = 80;
  let b = '';
  const col = (rows: SorteioRow[], x: number, label: string, sub: string, accent: string) => {
    let g = `<rect x="${x}" y="${top - 74}" width="${colW}" height="${rows.length * rh + 96}" rx="28" fill="#0B0820" fill-opacity="0.86" stroke="${accent}" stroke-opacity="0.7" stroke-width="3"/>`;
    g += text(label, x + colW / 2, top - 34, { font: F.black, size: 34, fill: accent, anchor: 'middle', tracking: 0.04 });
    g += text(sub, x + colW / 2, top - 6, { font: F.bold, size: 20, fill: '#B9B2D6', anchor: 'middle', tracking: 0.1 });
    rows.forEach((r, i) => {
      const y = top + 14 + i * rh;
      if (i) g += `<rect x="${x + 24}" y="${y - 6}" width="${colW - 48}" height="1.5" fill="#FFFFFF" fill-opacity="0.1"/>`;
      g += r.crest ? `<image href="${r.crest}" x="${x + 22}" y="${y + 6}" width="56" height="56" preserveAspectRatio="xMidYMid meet"/>` : crest(null, r.club, x + 50, y + 34, 52);
      g += text(r.club, x + 92, y + 32, { font: F.black, size: 28, fill: '#FFFFFF', maxWidth: colW - 170 });
      g += text(`@${r.coach.replace(/^@/, '')}`, x + 92, y + 62, { font: F.bodyBold, size: 22, fill: '#E6E1F5', maxWidth: colW - 170 });
      g += `<rect x="${x + colW - 66}" y="${y + 20}" width="44" height="30" rx="8" fill="#2A2245"/>`;
      g += text(`P${r.pot}`, x + colW - 44, y + 42, { font: F.black, size: 20, fill: accent, anchor: 'middle' });
    });
    return g;
  };
  b += col(s.d1, PAD, 'DIVISÃO 1', 'CHAMPIONS LEAGUE', '#FFD23F');
  b += col(s.d2, PAD + colW + 24, 'DIVISÃO 2', 'EUROPA LEAGUE', BRAND.theme === 'ucl' ? '#FF8A1F' : '#7FE0A8');
  const kick = 'RESULTADO DO SORTEIO';
  const kw = width(kick, F.bold, 30, 0.12) + 44;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient></defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.55"/>
  ${brandLockup(W / 2, 104)}
  <rect x="${(W - kw) / 2}" y="196" width="${kw}" height="50" rx="25" fill="url(#brand)"/>
  ${text(kick, W / 2, 232, { font: F.bold, size: 30, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${b}
  ${brandAvatar(W / 2 - 132, H - 58, 30)}
  ${text(BRAND.handle, W / 2 - 90, H - 46, { font: F.black, size: 32, fill: '#FFFFFF', tracking: 0.08 })}
</svg>`;
}

/** Bandeira desenhada (sem emoji, que o renderizador não tem) para o país da enquete. */
function flagArt(country: string, x: number, y: number, w: number, h: number, id: string): string {
  const k = country.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const v = (cs: string[]) => cs.map((c, i) => `<rect x="${x + (w / cs.length) * i}" y="${y}" width="${w / cs.length + 0.5}" height="${h}" fill="${c}"/>`).join('');
  const hz = (cs: string[], ws?: number[]) => {
    const tot = (ws ?? cs.map(() => 1)).reduce((a, b) => a + b, 0);
    let yy = y;
    return cs.map((c, i) => { const hh = (h * (ws?.[i] ?? 1)) / tot; const r = `<rect x="${x}" y="${yy}" width="${w}" height="${hh + 0.5}" fill="${c}"/>`; yy += hh; return r; }).join('');
  };
  let body: string;
  if (k.startsWith('ital')) body = v(['#009246', '#FFFFFF', '#CE2B37']);
  else if (k.startsWith('espan') || k.startsWith('spain')) body = hz(['#AA151B', '#F1BF00', '#AA151B'], [1, 2, 1]);
  else if (k.startsWith('alema') || k.startsWith('german')) body = hz(['#111111', '#DD0000', '#FFCE00']);
  else if (k.startsWith('fran')) body = v(['#0055A4', '#FFFFFF', '#EF4135']);
  else if (k.startsWith('holan') || k.startsWith('paises')) body = hz(['#AE1C28', '#FFFFFF', '#21468B']);
  else if (k.startsWith('belg')) body = v(['#111111', '#FDDA24', '#EF3340']);
  else if (k.startsWith('portug')) body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#FF0000"/><rect x="${x}" y="${y}" width="${w * 0.4}" height="${h}" fill="#006600"/><circle cx="${x + w * 0.4}" cy="${y + h / 2}" r="${h * 0.22}" fill="#FFCC00"/>`;
  else if (k.startsWith('ingla') || k.startsWith('engl')) body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#FFFFFF"/><rect x="${x + w / 2 - h * 0.1}" y="${y}" width="${h * 0.2}" height="${h}" fill="#CE1124"/><rect x="${x}" y="${y + h * 0.4}" width="${w}" height="${h * 0.2}" fill="#CE1124"/>`;
  else if (k.startsWith('bras')) body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#009C3B"/><path d="M${x + w / 2} ${y + h * 0.12} L${x + w * 0.9} ${y + h / 2} L${x + w / 2} ${y + h * 0.88} L${x + w * 0.1} ${y + h / 2} Z" fill="#FFDF00"/><circle cx="${x + w / 2}" cy="${y + h / 2}" r="${h * 0.22}" fill="#002776"/>`;
  else if (k.startsWith('argen')) body = hz(['#74ACDF', '#FFFFFF', '#74ACDF']);
  else body = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#3A3F55"/>`;
  return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6"/></clipPath><g clip-path="url(#${id})">${body}</g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="none" stroke="#FFFFFF" stroke-opacity="0.35" stroke-width="2"/>`;
}

/** Banner da chamada da enquete dos clubes (16:9): pergunta grande, bandeiras dos países e o aviso para votar nas opções. */
function clubesBanner(s: Extract<ArtSpec, { kind: 'clubes' }>): string {
  const BW = 1600, BH = 900;
  const accent = BRAND.theme === 'uel' ? '#FF8A1F' : '#FFD23F';
  const total = s.groups.reduce((n, g) => n + g.clubs.length, 0);
  const kick = 'ENQUETE DOS TREINADORES';
  const kw = width(kick, F.bold, 30, 0.14) + 52;
  const t1 = `QUAIS ${s.pick} CLUBES`;
  const t2 = 'ENTRAM NA LIGA?';
  // bandeiras dos países lado a lado, centralizadas
  const fw = 96, fh = 64, slot = Math.min(250, (BW - 240) / Math.max(1, s.groups.length));
  const x0 = BW / 2 - (slot * s.groups.length) / 2;
  let flags = '';
  s.groups.forEach((g, i) => {
    const cx = x0 + slot * i + slot / 2;
    flags += flagArt(g.country, cx - fw / 2, 520, fw, fh, `bf${i}`);
    flags += text(up(g.country), cx, 626, { font: F.black, size: 30, fill: '#FFFFFF', anchor: 'middle', tracking: 0.06, maxWidth: slot - 16 });
    flags += text(`${g.clubs.length} ${g.clubs.length === 1 ? 'clube' : 'clubes'}`, cx, 660, { font: F.bodyBold, size: 22, fill: '#CFC8E8', anchor: 'middle' });
  });
  const cta = s.polls > 1 ? 'VOTE EM 1 CLUBE NAS ENQUETES ABAIXO' : 'VOTE EM 1 CLUBE NA ENQUETE ABAIXO';
  const cw = width(cta, F.black, 34, 0.08) + 200;
  const cy = 720;
  const arrow = (x: number) => `<path d="M${x - 11} ${cy + 22} L${x + 11} ${cy + 22} L${x + 11} ${cy + 34} L${x + 22} ${cy + 34} L${x} ${cy + 54} L${x - 22} ${cy + 34} L${x - 11} ${cy + 34} Z" fill="#0B0820"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${BW}" height="${BH}" viewBox="0 0 ${BW} ${BH}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
  <radialGradient id="bvig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.35" stop-color="#0B0820" stop-opacity="0.25"/><stop offset="1" stop-color="#0B0820" stop-opacity="0.85"/></radialGradient></defs>
  <svg x="0" y="0" width="${BW}" height="${BH}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${stadiumBg()}</svg>
  <rect width="${BW}" height="${BH}" fill="#0B0820" fill-opacity="0.5"/>
  <rect width="${BW}" height="${BH}" fill="url(#bvig)"/>
  <g transform="translate(${(BW - W) / 2} 4)">${brandLockup(W / 2, 96)}</g>
  <rect x="${(BW - kw) / 2}" y="198" width="${kw}" height="52" rx="26" fill="url(#brand)"/>
  ${text(kick, BW / 2, 235, { font: F.bold, size: 30, fill: '#fff', tracking: 0.14, anchor: 'middle' })}
  ${text(t1, BW / 2, 352, { font: F.black, size: 112, fill: '#FFFFFF', anchor: 'middle', tracking: 0.01 })}
  ${text(t2, BW / 2, 466, { font: F.black, size: 112, fill: accent, anchor: 'middle', tracking: 0.01 })}
  ${flags}
  <rect x="${(BW - cw) / 2}" y="${cy}" width="${cw}" height="76" rx="38" fill="${accent}"/>
  ${arrow((BW - cw) / 2 + 56)}${arrow((BW + cw) / 2 - 56)}
  ${text(cta, BW / 2, cy + 50, { font: F.black, size: 34, fill: '#0B0820', anchor: 'middle', tracking: 0.08 })}
  ${text(`${total} clubes na disputa · 1 voto por técnico · os ${s.pick} mais votados entram`, BW / 2, 840, { font: F.bodyBold, size: 26, fill: '#E6E1F5', anchor: 'middle' })}
  ${text(BRAND.handle, BW / 2, 880, { font: F.black, size: 24, fill: '#FFFFFF', anchor: 'middle', tracking: 0.1 })}
</svg>`;
}

/** Chamada do sorteio (16:9): "seu link chegou no privado, abra para ver o seu clube". */
function sorteioCtaArt(s: Extract<ArtSpec, { kind: 'sorteio_cta' }>): string {
  const BW = 1600, BH = 900;
  const accent = BRAND.theme === 'uel' ? '#FF8A1F' : '#FFD23F';
  const kick = s.test ? 'TESTE · SORTEIO OFICIAL' : 'SORTEIO OFICIAL';
  const kw = width(kick, F.bold, 30, 0.14) + 52;
  // bolinhas do sorteio
  let balls = '';
  for (let i = 0; i < 7; i++) {
    const cx = BW / 2 - 300 + i * 100, cy = 560, r = i === 3 ? 46 : 32;
    balls += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${i === 3 ? accent : '#FFFFFF'}" fill-opacity="${i === 3 ? 1 : 0.16}" stroke="#FFFFFF" stroke-opacity="0.5" stroke-width="2"/>`;
    if (i === 3) balls += text('?', cx, cy + 20, { font: F.black, size: 56, fill: '#0B0820', anchor: 'middle' });
  }
  const cta = 'ABRA SEU LINK NO PRIVADO';
  const cw = width(cta, F.black, 38, 0.08) + 120;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${BW}" height="${BH}" viewBox="0 0 ${BW} ${BH}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
  <radialGradient id="cvig" cx="0.5" cy="0.45" r="0.75"><stop offset="0.35" stop-color="#0B0820" stop-opacity="0.25"/><stop offset="1" stop-color="#0B0820" stop-opacity="0.85"/></radialGradient></defs>
  <svg x="0" y="0" width="${BW}" height="${BH}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${stadiumBg()}</svg>
  <rect width="${BW}" height="${BH}" fill="#0B0820" fill-opacity="0.5"/>
  <rect width="${BW}" height="${BH}" fill="url(#cvig)"/>
  <g transform="translate(${(BW - W) / 2} 4)">${brandLockup(W / 2, 96)}</g>
  <rect x="${(BW - kw) / 2}" y="198" width="${kw}" height="52" rx="26" fill="url(#brand)"/>
  ${text(kick, BW / 2, 235, { font: F.bold, size: 30, fill: '#fff', tracking: 0.14, anchor: 'middle' })}
  ${text('QUAL CLUBE VAI SER O SEU?', BW / 2, 352, { font: F.black, size: 100, fill: '#FFFFFF', anchor: 'middle', tracking: 0.01, maxWidth: BW - 160 })}
  ${text(`${s.total} técnicos · ${s.total} clubes · 1 link para cada um${s.when ? ` · ${s.when}` : ''}`, BW / 2, 430, { font: F.bodyBold, size: 32, fill: '#E6E1F5', anchor: 'middle', maxWidth: BW - 200 })}
  ${balls}
  <rect x="${(BW - cw) / 2}" y="660" width="${cw}" height="84" rx="42" fill="${accent}"/>
  ${text(cta, BW / 2, 716, { font: F.black, size: 38, fill: '#0B0820', anchor: 'middle', tracking: 0.08 })}
  ${text('Lá você vê o sorteio ao vivo e o seu clube em destaque quando a sua bolinha sair', BW / 2, 800, { font: F.bodyBold, size: 28, fill: '#FFFFFF', anchor: 'middle', maxWidth: BW - 200 })}
  ${text(BRAND.handle, BW / 2, 866, { font: F.black, size: 24, fill: '#FFFFFF', anchor: 'middle', tracking: 0.1 })}
</svg>`;
}

/** Clubes confirmados da liga, por país; os que vieram da votação dos técnicos levam o selo VOTADO. */
function confirmadosArt(s: Extract<ArtSpec, { kind: 'clubes_confirmados' }>): string {
  const accent = BRAND.theme === 'uel' ? '#FF8A1F' : '#FFD23F';
  const gap = 24, colW = (W - PAD * 2 - gap) / 2, top = 402, bottom = H - 150;
  const head = 62, padB = 14, cardGap = 16;
  const total = s.groups.reduce((n, g) => n + g.clubs.length, 0);
  const voted = new Set(s.voted.map((v) => v.toLowerCase()));
  const sizes = s.groups.map((g) => g.clubs.length + 1.5);
  const all = sizes.reduce((a, b) => a + b, 0);
  let cut = 1, best = Infinity, acc = 0;
  sizes.forEach((v, i) => {
    acc += v;
    const d = Math.abs(all - 2 * acc);
    if (i < sizes.length - 1 && d < best) { best = d; cut = i + 1; }
  });
  const cols = s.groups.length > 1 ? [s.groups.slice(0, cut), s.groups.slice(cut)] : [s.groups, []];
  const rh = Math.max(36, Math.min(60, Math.min(...cols.filter((c) => c.length).map((c) => (bottom - top - c.length * (head + padB + cardGap)) / Math.max(1, c.reduce((n, g) => n + g.clubs.length, 0))))));
  const fs = Math.round(Math.min(29, rh * 0.56));
  let b = '', fid = 0;
  cols.forEach((col, ci) => {
    const x = PAD + ci * (colW + gap);
    let y = top;
    for (const g of col) {
      const hgt = head + g.clubs.length * rh + padB;
      b += `<rect x="${x}" y="${y}" width="${colW}" height="${hgt}" rx="24" fill="#0B0820" fill-opacity="0.84" stroke="${accent}" stroke-opacity="0.5" stroke-width="2.5"/>`;
      b += flagArt(g.country, x + 22, y + 16, 48, 32, `cf${fid++}`);
      b += text(up(g.country), x + 84, y + 42, { font: F.black, size: 28, fill: '#FFFFFF', tracking: 0.06, maxWidth: colW - 160 });
      b += text(String(g.clubs.length), x + colW - 28, y + 42, { font: F.black, size: 28, fill: accent, anchor: 'end' });
      b += `<rect x="${x + 22}" y="${y + head - 6}" width="${colW - 44}" height="1.5" fill="#FFFFFF" fill-opacity="0.14"/>`;
      g.clubs.forEach((c, i) => {
        const cy = y + head + i * rh + rh / 2;
        const isV = voted.has(c.toLowerCase());
        b += `<rect x="${x + 24}" y="${cy - 9}" width="6" height="18" rx="3" fill="${isV ? accent : '#FFFFFF'}" fill-opacity="${isV ? 1 : 0.45}"/>`;
        const tw = Math.min(width(c, F.black, fs, 0), colW - (isV ? 190 : 80));
        b += text(c, x + 44, cy + fs * 0.36, { font: F.black, size: fs, fill: '#FFFFFF', maxWidth: colW - (isV ? 190 : 80) });
        if (isV) {
          const bx = x + 44 + tw + 12;
          b += `<rect x="${bx}" y="${cy - 13}" width="96" height="26" rx="13" fill="${accent}"/>`;
          b += text('VOTADO', bx + 48, cy + 6, { font: F.black, size: 16, fill: '#0B0820', anchor: 'middle', tracking: 0.1 });
        }
      });
      y += hgt + cardGap;
    }
  });
  const kick = s.season ? `${s.season} · CLUBES CONFIRMADOS` : 'CLUBES CONFIRMADOS';
  const kw = width(kick, F.bold, 26, 0.12) + 44;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient></defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.58"/>
  ${brandLockup(W / 2, 104)}
  <rect x="${(W - kw) / 2}" y="210" width="${kw}" height="46" rx="23" fill="url(#brand)"/>
  ${text(kick, W / 2, 242, { font: F.bold, size: 26, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${text(up(s.title), W / 2, 330, { font: F.black, size: 62, fill: '#FFFFFF', anchor: 'middle', maxWidth: W - PAD * 2 })}
  ${text(`${total} clubes · ${s.groups.length} países · ${s.voted.length} escolhidos pelos técnicos`, W / 2, 374, { font: F.bodyBold, size: 24, fill: '#E6E1F5', anchor: 'middle', maxWidth: W - PAD * 2 })}
  ${b}
  <rect x="${PAD}" y="${H - 132}" width="${W - PAD * 2}" height="56" rx="28" fill="${accent}"/>
  ${text('A DISPUTA COMEÇA AGORA', W / 2, H - 94, { font: F.black, size: 28, fill: '#0B0820', anchor: 'middle', tracking: 0.1 })}
  ${brandAvatar(W / 2 - 132, H - 32, 22)}
  ${text(BRAND.handle, W / 2 - 98, H - 23, { font: F.black, size: 26, fill: '#FFFFFF', tracking: 0.08 })}
</svg>`;
}

/** Parcial da enquete dos clubes: ranking em barras, ✅ para quem está dentro e aviso de empate na última vaga. */
function parcialArt(s: Extract<ArtSpec, { kind: 'clubes_parcial' }>): string {
  const accent = BRAND.theme === 'uel' ? '#FF8A1F' : '#FFD23F';
  const rows = s.results.slice(0, 12);
  const cut = rows[s.pick - 1]?.votes ?? 0;
  const above = rows.filter((r) => r.votes > cut).length;
  const tie = cut > 0 && rows.filter((r) => r.votes === cut).length > s.pick - above;
  const inside = (r: { votes: number }, i: number) => (tie ? r.votes > cut : i < s.pick);
  const max = Math.max(1, ...rows.map((r) => r.votes));
  const top = 420, bottom = H - 220;
  const rh = Math.min(84, (bottom - top) / Math.max(rows.length, 1));
  const fs = Math.round(Math.min(34, rh * 0.42));
  const x = PAD, wFull = W - PAD * 2, labelW = 380, barX = x + labelW, barW = wFull - labelW - 90;
  let b = '';
  rows.forEach((r, i) => {
    const y = top + i * rh;
    const isIn = inside(r, i), isTie = tie && r.votes === cut;
    const color = isIn ? accent : isTie ? '#FFFFFF' : '#8F87B5';
    b += `<rect x="${x}" y="${y + 6}" width="${wFull}" height="${rh - 12}" rx="${(rh - 12) / 2}" fill="#0B0820" fill-opacity="${isIn ? 0.86 : 0.62}" stroke="${isIn ? accent : isTie ? '#FFFFFF' : 'none'}" stroke-opacity="0.6" stroke-width="2"/>`;
    const cy = y + rh / 2;
    if (isIn) b += `<circle cx="${x + 34}" cy="${cy}" r="16" fill="${accent}"/><path d="M${x + 26} ${cy} l6 6 l11 -12" fill="none" stroke="#0B0820" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    else if (isTie) b += `<circle cx="${x + 34}" cy="${cy}" r="16" fill="none" stroke="#FFFFFF" stroke-width="3"/>${text('=', x + 34, cy + 9, { font: F.black, size: 26, fill: '#FFFFFF', anchor: 'middle' })}`;
    else b += text(String(i + 1), x + 34, cy + 10, { font: F.black, size: 26, fill: '#8F87B5', anchor: 'middle' });
    b += text(r.club, x + 66, cy + fs * 0.36, { font: F.black, size: fs, fill: '#FFFFFF', maxWidth: labelW - 80 });
    const bw = Math.max(10, (r.votes / max) * barW);
    b += `<rect x="${barX}" y="${cy - 11}" width="${barW}" height="22" rx="11" fill="#FFFFFF" fill-opacity="0.1"/><rect x="${barX}" y="${cy - 11}" width="${bw}" height="22" rx="11" fill="${color}"/>`;
    b += text(String(r.votes), x + wFull - 34, cy + fs * 0.38, { font: F.black, size: Math.round(fs * 1.15), fill: color, anchor: 'middle' });
  });
  const kick = s.final ? 'RESULTADO DA VOTAÇÃO' : 'PARCIAL DA VOTAÇÃO';
  const kw = width(kick, F.bold, 28, 0.12) + 44;
  const sub = `${s.voters}${s.members ? ` de ${s.members}` : ''} técnicos votaram · os ${s.pick} mais votados entram`;
  const vagas = s.pick - rows.filter((r, i) => inside(r, i)).length;
  const tiedN = rows.filter((r) => r.votes === cut).length;
  const msg = tie ? (vagas === 1 ? `${s.pick}ª VAGA EMPATADA ENTRE ${tiedN} CLUBES` : `${vagas} VAGAS EMPATADAS ENTRE ${tiedN} CLUBES`) : s.final ? `ESSES ${s.pick} ESTÃO DENTRO` : 'AINDA DÁ PARA VIRAR';
  const none = s.none.length ? `Sem voto: ${s.none.join(', ')}` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient></defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.6"/>
  ${brandLockup(W / 2, 104)}
  <rect x="${(W - kw) / 2}" y="210" width="${kw}" height="48" rx="24" fill="url(#brand)"/>
  ${text(kick, W / 2, 244, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${text(up(s.title), W / 2, 336, { font: F.black, size: 60, fill: '#FFFFFF', anchor: 'middle', maxWidth: W - PAD * 2 })}
  ${text(sub, W / 2, 380, { font: F.bodyBold, size: 24, fill: '#E6E1F5', anchor: 'middle', maxWidth: W - PAD * 2 })}
  ${b}
  ${none ? text(none, W / 2, H - 186, { font: F.bodyBold, size: 20, fill: '#B9B2D6', anchor: 'middle', maxWidth: W - PAD * 2 }) : ''}
  <rect x="${PAD}" y="${H - 154}" width="${W - PAD * 2}" height="60" rx="30" fill="${tie ? '#FFFFFF' : accent}"/>
  ${text(msg, W / 2, H - 113, { font: F.black, size: 30, fill: '#0B0820', anchor: 'middle', tracking: 0.08 })}
  ${brandAvatar(W / 2 - 132, H - 40, 24)}
  ${text(BRAND.handle, W / 2 - 96, H - 30, { font: F.black, size: 28, fill: '#FFFFFF', tracking: 0.08 })}
</svg>`;
}

/** Enquete dos clubes: países em cartões, clubes numerados como na mensagem do grupo. */
function clubesArt(s: Extract<ArtSpec, { kind: 'clubes' }>): string {
  const gap = 24, colW = (W - PAD * 2 - gap) / 2, top = 410, bottom = H - 160;
  const accent = BRAND.theme === 'uel' ? '#FF8A1F' : '#FFD23F';
  const total = s.groups.reduce((n, g) => n + g.clubs.length, 0);
  const head = 72, padB = 18, cardGap = 20;
  // países em ordem: os primeiros na coluna da esquerda, cortando onde as alturas ficam mais parecidas
  const sizes = s.groups.map((g) => g.clubs.length + 1.6);
  const all = sizes.reduce((a, b) => a + b, 0);
  let cut = 1, best = Infinity, acc = 0;
  sizes.forEach((v, i) => {
    acc += v;
    const diff = Math.abs(all - 2 * acc);
    if (i < sizes.length - 1 && diff < best) { best = diff; cut = i + 1; }
  });
  const cols: Array<typeof s.groups> = s.groups.length > 1 ? [s.groups.slice(0, cut), s.groups.slice(cut)] : [s.groups, []];
  const need = Math.max(...cols.map((c) => c.reduce((n, g) => n + head + padB + cardGap, 0)));
  const rowsMax = Math.max(...cols.map((c) => c.reduce((n, g) => n + g.clubs.length, 0)), 1);
  const rh = Math.max(40, Math.min(70, (bottom - top - need) / rowsMax));
  const fs = Math.round(Math.min(30, rh * 0.5));
  let n = 0, b = '', fid = 0;
  const numbers = new Map<string, number>();
  for (const g of s.groups) for (const c of g.clubs) numbers.set(`${g.country}|${c}`, ++n);
  cols.forEach((col, ci) => {
    const x = PAD + ci * (colW + gap);
    let y = top;
    for (const g of col) {
      const hgt = head + g.clubs.length * rh + padB;
      b += `<rect x="${x}" y="${y}" width="${colW}" height="${hgt}" rx="26" fill="#0B0820" fill-opacity="0.84" stroke="${accent}" stroke-opacity="0.55" stroke-width="2.5"/>`;
      b += flagArt(g.country, x + 24, y + 20, 54, 36, `fl${fid++}`);
      b += text(up(g.country), x + 94, y + 50, { font: F.black, size: 32, fill: '#FFFFFF', tracking: 0.06, maxWidth: colW - 120 });
      b += `<rect x="${x + 24}" y="${y + head - 4}" width="${colW - 48}" height="1.5" fill="#FFFFFF" fill-opacity="0.14"/>`;
      g.clubs.forEach((c, i) => {
        const cy = y + head + i * rh + rh / 2;
        const r = Math.min(19, rh * 0.36);
        b += `<circle cx="${x + 24 + r}" cy="${cy}" r="${r}" fill="${accent}"/>`;
        b += text(String(numbers.get(`${g.country}|${c}`)), x + 24 + r, cy + r * 0.38, { font: F.black, size: Math.round(r * 1.05), fill: '#0B0820', anchor: 'middle' });
        b += text(c, x + 24 + r * 2 + 16, cy + fs * 0.36, { font: F.black, size: fs, fill: '#FFFFFF', maxWidth: colW - r * 2 - 70 });
      });
      y += hgt + cardGap;
    }
  });
  const kick = 'ENQUETE DOS TREINADORES';
  const kw = width(kick, F.bold, 28, 0.12) + 44;
  const title = `QUAIS ${s.pick} CLUBES ENTRAM?`;
  const foot = `${total} clubes · 1 voto por técnico · os ${s.pick} mais votados entram`;
  const cta = s.polls > 1 ? 'VOTE EM 1 CLUBE NAS ENQUETES DO GRUPO' : 'VOTE EM 1 CLUBE NA ENQUETE DO GRUPO';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient></defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.55"/>
  ${brandLockup(W / 2, 104)}
  <rect x="${(W - kw) / 2}" y="210" width="${kw}" height="48" rx="24" fill="url(#brand)"/>
  ${text(kick, W / 2, 244, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${text(title, W / 2, 336, { font: F.black, size: 64, fill: '#FFFFFF', anchor: 'middle', tracking: 0.01, maxWidth: W - PAD * 2 })}
  ${text(foot, W / 2, 378, { font: F.bodyBold, size: 24, fill: '#E6E1F5', anchor: 'middle', maxWidth: W - PAD * 2 })}
  ${b}
  <rect x="${PAD}" y="${H - 138}" width="${W - PAD * 2}" height="56" rx="28" fill="${accent}"/>
  ${text(cta, W / 2, H - 100, { font: F.black, size: 28, fill: '#0B0820', anchor: 'middle', tracking: 0.08 })}
  ${brandAvatar(W / 2 - 132, H - 40, 24)}
  ${text(BRAND.handle, W / 2 - 96, H - 30, { font: F.black, size: 28, fill: '#FFFFFF', tracking: 0.08 })}
</svg>`;
}

/** Silhueta neutra para quem não tem foto no SM. */
function silhouette(cx: number, cy: number, r: number): string {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#D9DEE5"/><circle cx="${cx}" cy="${cy - r * 0.22}" r="${r * 0.34}" fill="#8A929E"/><path d="M${cx - r * 0.62} ${cy + r * 0.78} Q${cx - r * 0.6} ${cy + r * 0.18} ${cx} ${cy + r * 0.16} Q${cx + r * 0.6} ${cy + r * 0.18} ${cx + r * 0.62} ${cy + r * 0.78} Z" fill="#8A929E"/>`;
}

/** Top 10 de técnicos em lista escalonada: número grande, escudo, foto do perfil do SM e o nome numa faixa inclinada. */
function rankingTecArt(s: Extract<ArtSpec, { kind: 'tecnicos' }>): string {
  const rows = s.rows.slice(0, 10);
  const top = 318, rh = 88, skew = 22;
  let b = '', defs = '';
  rows.forEach((r, i) => {
    const y = top + i * rh, mid = y + rh / 2;
    const shift = Math.round(Math.abs(i - 4.5) < 5 ? (i < 5 ? 0 : (i - 4) * 10) : 0);
    const nx = 168 + shift;
    const medal = ['#F2C230', '#D9DEE5', '#D08A4E'][i];
    // número
    b += text(String(r.rank), nx, mid + 26, { font: F.black, size: i === 0 ? 78 : 70, anchor: 'end', fill: '#FFFFFF' });
    // escudo pequeno atrás e foto no círculo
    const pr = 36, px = nx + 104, cx0 = nx + 46;
    b += r.crest ? `<image href="${r.crest}" x="${cx0 - 24}" y="${mid - 24}" width="48" height="48" preserveAspectRatio="xMidYMid meet"/>` : '';
    defs += `<clipPath id="ph${i}"><circle cx="${px}" cy="${mid}" r="${pr}"/></clipPath>`;
    b += `<circle cx="${px}" cy="${mid}" r="${pr + 4}" fill="${medal ?? '#FFFFFF'}"/>`;
    b += r.photo ? `<circle cx="${px}" cy="${mid}" r="${pr}" fill="#1A1A1F"/><image href="${r.photo}" x="${px - pr}" y="${mid - pr}" width="${pr * 2}" height="${pr * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#ph${i})"/>` : silhouette(px, mid, pr);
    // faixa inclinada com o nome
    const bx = px + pr + 16, bw = W - PAD - bx - (rows.length - 1 - i) * 0 - 10, bh = 60, by = mid - bh / 2;
    b += `<path d="M${bx + skew} ${by} L${bx + bw} ${by} L${bx + bw - skew} ${by + bh} L${bx} ${by + bh} Z" fill="#111116" fill-opacity="0.92" stroke="${medal ?? '#FFFFFF'}" stroke-width="${medal ? 3.5 : 2.5}"/>`;
    const pts = `${r.points} PTS`;
    const pw = width(pts, F.black, 24, 0.04);
    b += text(up(r.coach), bx + skew + 16, mid + 12, { font: F.black, size: 34, fill: '#FFFFFF', maxWidth: bw - pw - skew * 2 - 50 });
    b += text(pts, bx + bw - skew - 14, mid + 9, { font: F.black, size: 24, anchor: 'end', fill: medal ?? '#FFD23F', tracking: 0.04 });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="tg" cx="0.5" cy="0.32" r="0.8"><stop offset="0" stop-color="#2A1450"/><stop offset="0.55" stop-color="#0E0B16"/><stop offset="1" stop-color="#050507"/></radialGradient>
    <filter id="tn" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.07 0"/></filter>
    ${defs}
  </defs>
  <rect width="${W}" height="${H}" fill="url(#tg)"/>
  <path d="M-80 ${H - 260} Q${W / 2} ${H - 520} ${W + 80} ${H - 300}" fill="none" stroke="#8E2DE2" stroke-opacity="0.35" stroke-width="2"/>
  <path d="M-80 ${H - 200} Q${W / 2} ${H - 470} ${W + 80} ${H - 240}" fill="none" stroke="#FFD23F" stroke-opacity="0.18" stroke-width="2"/>
  <rect width="${W}" height="${H}" filter="url(#tn)"/>
  ${text('OS 10 MELHORES', W / 2, 128, { font: F.black, size: 86, anchor: 'middle', fill: '#FFD23F' })}
  ${text('TÉCNICOS DO DONOS', W / 2, 218, { font: F.black, size: 86, anchor: 'middle', fill: '#FFD23F' })}
  ${text(`RANKING DE TÉCNICOS DO SOCCER MANAGER · TEMPORADA ${s.season}`, W / 2, 268, { font: F.bold, size: 24, anchor: 'middle', fill: '#C9A7FF', tracking: 0.08 })}
  ${b}
  ${brandAvatar(W / 2 - 132, H - 70, 34)}
  ${text(BRAND.handle, W / 2 - 86, H - 58, { font: F.black, size: 34, fill: '#FFFFFF', tracking: 0.08 })}
</svg>`;
}


/** Os 3 com mais títulos (taças listadas) ou os 3 sem título, no mesmo formato do Top 10: número, escudo, foto e faixa. */
function trioTecArt(s: Extract<ArtSpec, { kind: 'tecnicos' }>): string {
  const top3 = s.mode === 'top';
  const accent = top3 ? '#FFD23F' : '#FF4B55';
  const rows = s.rows.slice(0, 3);
  const top = 330, bh = 300, skew = 26;
  let b = '', defs = '';
  rows.forEach((r, i) => {
    const y = top + i * bh;
    const medal = top3 ? (['#F2C230', '#D9DEE5', '#D08A4E'][i] as string) : '#FF4B55';
    const mid = y + 74;
    // número, escudo e foto
    b += text(String(i + 1), 128, mid + 44, { font: F.black, size: 130, anchor: 'end', fill: '#FFFFFF' });
    const pr = 74, px = 268;
    defs += `<clipPath id="tp${i}"><circle cx="${px}" cy="${mid}" r="${pr}"/></clipPath>`;
    b += `<circle cx="${px}" cy="${mid}" r="${pr + 6}" fill="${medal}"/>`;
    b += r.photo ? `<circle cx="${px}" cy="${mid}" r="${pr}" fill="#1A1A1F"/><image href="${r.photo}" x="${px - pr}" y="${mid - pr}" width="${pr * 2}" height="${pr * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#tp${i})"/>` : silhouette(px, mid, pr);
    if (r.crest) b += `<circle cx="${px - pr + 10}" cy="${mid + pr - 14}" r="34" fill="#0E0B16" stroke="${medal}" stroke-width="3"/><image href="${r.crest}" x="${px - pr - 14}" y="${mid + pr - 38}" width="48" height="48" preserveAspectRatio="xMidYMid meet"/>`;
    // faixa com nome, clube e contador
    const bx = px + pr + 22, bw = W - PAD + 20 - bx, bhh = 112, by = mid - bhh / 2;
    b += `<path d="M${bx + skew} ${by} L${bx + bw} ${by} L${bx + bw - skew} ${by + bhh} L${bx} ${by + bhh} Z" fill="#111116" fill-opacity="0.94" stroke="${medal}" stroke-width="3.5"/>`;
    const n = String(r.titles);
    const cw = Math.max(width(n, F.black, 76, 0), width(r.titles === 1 ? 'TÍTULO' : 'TÍTULOS', F.black, 18, 0.1)) + 20;
    const cx = bx + bw - skew - 14 - cw / 2;
    b += text(n, cx, mid + 22, { font: F.black, size: 76, anchor: 'middle', fill: medal });
    b += text(r.titles === 1 ? 'TÍTULO' : 'TÍTULOS', cx, mid + 46, { font: F.black, size: 18, anchor: 'middle', fill: '#FFFFFF', tracking: 0.1 });
    const mw = bw - cw - skew * 2 - 40;
    b += text(up(r.coach), bx + skew + 18, mid - 4, { font: F.black, size: 44, fill: '#FFFFFF', maxWidth: mw });
    b += text(up(r.club), bx + skew + 6, mid + 36, { font: F.bold, size: 24, fill: '#C9A7FF', tracking: 0.06, maxWidth: mw });
    // embaixo: as taças (top) ou a estante vazia (fila)
    const pts = `${r.points} ${r.points === 1 ? 'PONTO' : 'PONTOS'} EM ${r.games} ${r.games === 1 ? 'JOGO' : 'JOGOS'}`;
    const detail = top3 ? r.list : r.titles ? `${r.list}` : 'NENHUMA TAÇA NA ESTANTE';
    const lines = wrap(detail, top3 ? F.bodyBold : F.black, top3 ? 27 : 26, W - PAD - bx, top3 ? 3 : 1);
    lines.forEach((l, k) => (b += text(l, bx + 6, by + bhh + 40 + k * 34, { font: top3 ? F.bodyBold : F.black, size: top3 ? 27 : 26, fill: top3 ? '#E6E9EE' : accent, tracking: top3 ? 0 : 0.06 })));
    if (!top3) b += text(pts, bx + 6, by + bhh + 76, { font: F.bold, size: 24, fill: '#AEB7C2', tracking: 0.06 });
  });
  const t1 = top3 ? 'OS 3 MAIORES' : 'OS 3 TÉCNICOS';
  const t2 = top3 ? 'CAMPEÕES DO DONOS' : 'SEM TAÇA';
  const sub = top3 ? 'TÍTULOS NA HISTÓRIA DA LIGA · DADOS DO SOCCER MANAGER' : 'A FILA DO TÍTULO · MENOS TAÇAS E MENOS PONTOS NO SM';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="tg" cx="0.5" cy="0.32" r="0.8"><stop offset="0" stop-color="${top3 ? '#2A1450' : '#3A0E18'}"/><stop offset="0.55" stop-color="#0E0B16"/><stop offset="1" stop-color="#050507"/></radialGradient>
    <filter id="tn" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.07 0"/></filter>
    ${defs}
  </defs>
  <rect width="${W}" height="${H}" fill="url(#tg)"/>
  <path d="M-80 ${H - 260} Q${W / 2} ${H - 520} ${W + 80} ${H - 300}" fill="none" stroke="${accent}" stroke-opacity="0.25" stroke-width="2"/>
  <rect width="${W}" height="${H}" filter="url(#tn)"/>
  ${text(t1, W / 2, 128, { font: F.black, size: 86, anchor: 'middle', fill: accent })}
  ${text(t2, W / 2, 218, { font: F.black, size: 86, anchor: 'middle', fill: accent })}
  ${text(sub, W / 2, 268, { font: F.bold, size: 22, anchor: 'middle', fill: '#C9A7FF', tracking: 0.08, maxWidth: W - PAD * 2 })}
  ${b}
  ${brandAvatar(W / 2 - 132, H - 70, 34)}
  ${text(BRAND.handle, W / 2 - 86, H - 58, { font: F.black, size: 34, fill: '#FFFFFF', tracking: 0.08 })}
</svg>`;
}

/** Técnicos: ranking oficial do SM (top 10) ou os 3 com mais/menos títulos, em cartões grandes. */
function tecnicosArt(s: Extract<ArtSpec, { kind: 'tecnicos' }>): string {
  if (s.mode === 'ranking') return rankingTecArt(s);
  return trioTecArt(s);
  const avg = (n: number) => n.toFixed(2).replace('.', ',');
  let b = '';
  let head = '', sub = '';
  {
    const top3 = s.mode === 'top';
    head = top3 ? 'OS DONOS DAS TAÇAS' : 'A FILA DO TÍTULO';
    sub = top3 ? 'OS 3 TÉCNICOS COM MAIS TÍTULOS NA LIGA' : 'OS 3 TÉCNICOS COM MENOS TÍTULOS NA LIGA';
    const top = 300, ch = Math.floor((H - 110 - top) / 3);
    s.rows.slice(0, 3).forEach((r, i) => {
      const y = top + i * ch, h = ch - 22;
      const color = top3 ? (['#F2C230', '#C9D1DB', '#D08A4E'][i] as string) : '#E0353D';
      b += `<rect x="${PAD - 24}" y="${y}" width="${W - PAD * 2 + 48}" height="${h}" rx="26" fill="#0B0820" fill-opacity="0.9" stroke="${color}" stroke-width="4"/>`;
      b += `<rect x="${PAD - 24}" y="${y}" width="16" height="${h}" rx="8" fill="${color}"/>`;
      // posição
      b += `<circle cx="${PAD + 36}" cy="${y + 58}" r="34" fill="${color}"/>`;
      b += text(top3 ? `${i + 1}º` : `${i + 1}`, PAD + 36, y + 72, { font: F.black, size: 36, anchor: 'middle', fill: '#0A0D12' });
      const cs = 140, cx = PAD + 36 + 20 + cs / 2 + 30;
      b += r.crest ? `<image href="${r.crest}" x="${cx - cs / 2}" y="${y + h / 2 - cs / 2}" width="${cs}" height="${cs}" preserveAspectRatio="xMidYMid meet"/>` : crest(null, r.club, cx, y + h / 2, cs * 0.8);
      // número de títulos (direita)
      const rx = W - PAD + 4, n = String(r.titles);
      b += text(n, rx - 60, y + 128, { font: F.black, size: 120, anchor: 'middle', fill: color });
      b += text(r.titles === 1 ? 'TÍTULO' : 'TÍTULOS', rx - 60, y + 162, { font: F.black, size: 22, anchor: 'middle', fill: '#FFFFFF', tracking: 0.12 });
      if (top3) b += cupGlyph(rx - 60, y + 196, 34, color);
      else b += text(r.titles ? `${r.points} PTS` : 'SEM TAÇA', rx - 60, y + 196, { font: F.black, size: 20, anchor: 'middle', fill: '#FF8A8E', tracking: 0.08 });
      const tx = cx + cs / 2 + 26, mw = rx - 140 - tx;
      b += text(up(r.coach), tx, y + 82, { font: F.black, size: 48, fill: '#FFFFFF', maxWidth: mw });
      b += text(r.club, tx, y + 120, { font: F.bold, size: 28, fill: '#D9C2FF', maxWidth: mw });
      const pts = `${r.points} ${r.points === 1 ? 'ponto' : 'pontos'} em ${r.games} ${r.games === 1 ? 'jogo' : 'jogos'}`;
      const detail = top3 ? r.list : r.titles ? `${pts}. Taças: ${r.list}` : `${pts}. Estante vazia.`;
      wrap(detail, F.bodyBold, 28, mw, 3).forEach((l, k) => (b += text(l, tx, y + 166 + k * 36, { font: F.bodyBold, size: 28, fill: '#E6E9EE' })));
    });
  }
  const accent = s.mode === 'bottom' ? '#E0353D' : s.mode === 'top' ? GOLD : 'url(#brand)';
  const kw = width(head, F.bold, 30, 0.12) + 44;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient></defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.62"/>
  ${brandLockup(W / 2, 110)}
  <rect x="${(W - kw) / 2}" y="204" width="${kw}" height="50" rx="25" fill="${accent}"/>
  ${text(head, W / 2, 240, { font: F.bold, size: 30, fill: s.mode === 'top' ? '#0A0D12' : '#fff', tracking: 0.12, anchor: 'middle' })}
  ${text(sub, W / 2, 284, { font: F.black, size: 22, fill: '#FFD23F', tracking: 0.08, anchor: 'middle' })}
  ${b}
  ${text(`TEMPORADA ${s.season} · DADOS DO SOCCER MANAGER`, PAD, H - 36, { font: F.bold, size: 22, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 240 })}
  ${text(BRAND.handle, W - PAD, H - 36, { font: F.black, size: 22, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

const MKT: Record<string, { label: string; color: string; ink: string }> = {
  fechado: { label: 'FECHADO', color: '#2FD07F', ink: '#06210F' },
  negociando: { label: 'NEGOCIANDO', color: '#FFD23F', ink: '#2B2200' },
  interesse: { label: 'INTERESSE', color: '#4DA3FF', ink: '#04172B' },
  melou: { label: 'MELOU', color: '#FF5A5F', ink: '#2B0506' },
  livre: { label: 'LIVRE', color: '#C7CDD6', ink: '#14181F' },
  renovou: { label: 'RENOVOU', color: '#B98CFF', ink: '#1C0A33' },
  outro: { label: 'MERCADO', color: '#C7CDD6', ink: '#14181F' },
};

/** Mercado da Bola: lista do vai e vem com escudos, rota de/para e selo da situação. */
function mercadoBolaArt(s: Extract<ArtSpec, { kind: 'mercadoBola' }>): string {
  let b = '';
  const rows = s.rows.slice(0, 7);
  const top = 310, bottom = H - 70, gap = 12;
  const ch = Math.min(150, (bottom - top - gap * (rows.length - 1)) / Math.max(1, rows.length));
  rows.forEach((r, i) => {
    const y = top + i * (ch + gap);
    const st = MKT[r.status] ?? MKT.outro!;
    const x = PAD - 10, w = W - PAD * 2 + 20;
    b += `<rect x="${x}" y="${y}" width="${w}" height="${ch}" rx="20" fill="#0A0D12" fill-opacity="0.88" stroke="${r.league ? '#FFD23F' : '#FFFFFF'}" stroke-opacity="${r.league ? 0.85 : 0.08}" stroke-width="${r.league ? 2.5 : 1}"/>`;
    b += `<rect x="${x}" y="${y}" width="10" height="${ch}" rx="5" fill="${st.color}"/>`;
    // selo da situação
    const bw = width(st.label, F.black, 22, 0.08) + 36;
    b += `<rect x="${x + w - bw - 20}" y="${y + 20}" width="${bw}" height="40" rx="20" fill="${st.color}"/>`;
    b += text(st.label, x + w - bw / 2 - 20, y + 48, { font: F.black, size: 22, anchor: 'middle', fill: st.ink, tracking: 0.08 });
    // jogador
    const lx = x + 34;
    const compact = ch < 118;
    b += text(up(r.player), lx, y + (compact ? 46 : 52), { font: F.black, size: compact ? 36 : 42, fill: '#FFFFFF', maxWidth: w - bw - 90 });
    // rota: escudo + nome  →  escudo + nome
    const ry = y + (compact ? 86 : 96);
    let cx = lx;
    const club = (name: string | null, crestImg: string | null) => {
      if (!name) {
        b += text('SEM CLUBE', cx, ry + 9, { font: F.bold, size: 22, fill: '#8C97A6', tracking: 0.06 });
        cx += width('SEM CLUBE', F.bold, 22, 0.06) + 14;
        return;
      }
      b += crest(crestImg, name, cx + 17, ry, 34);
      const nm = up(name);
      const nw = Math.min(width(nm, F.bold, 24, 0.04), 330);
      b += text(nm, cx + 42, ry + 9, { font: F.bold, size: 24, fill: '#E6E9EE', tracking: 0.04, maxWidth: 330 });
      cx += 42 + nw + 18;
    };
    club(r.from, r.fromCrest);
    b += `<path d="M${cx} ${ry} L${cx + 34} ${ry} M${cx + 24} ${ry - 9} L${cx + 35} ${ry} L${cx + 24} ${ry + 9}" stroke="${st.color}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
    cx += 52;
    club(r.to, r.toCrest);
    if (r.league && !compact) b += text(`NO DONOS: ${up(r.league)}`, lx, y + ch - 16, { font: F.black, size: 19, fill: '#FFD23F', tracking: 0.08, maxWidth: w - 60 });
    else if (r.league) b += text(`NO DONOS: ${up(r.league)}`, x + w - 20, y + ch - 14, { font: F.black, size: 16, anchor: 'end', fill: '#FFD23F', tracking: 0.06, maxWidth: bw + 200 });
  });
  const kicker = `MERCADO DA BOLA · ${s.date}`;
  const kw = width(kicker, F.bold, 28, 0.12) + 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="5" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.08 0"/></filter>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.74"/>
  ${brandLockup(W / 2, 110)}
  <rect x="${(W - Math.min(kw, W - 80)) / 2}" y="206" width="${Math.min(kw, W - 80)}" height="46" rx="23" fill="url(#brand)"/>
  ${text(kicker, W / 2, 239, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12, anchor: 'middle', maxWidth: W - 120 })}
  ${text('O VAI E VEM DO FUTEBOL MUNDIAL', W / 2, 282, { font: F.black, size: 22, fill: '#AEB7C2', tracking: 0.14, anchor: 'middle' })}
  ${b}
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  ${text(`FONTE: ${up(s.source)}`, PAD, H - 26, { font: F.bold, size: 22, fill: '#AEB7C2', tracking: 0.1 })}
  ${text(BRAND.handle, W - PAD, H - 26, { font: F.black, size: 22, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/** Estrela de "exclusivo" de tabloide. */
function starburst(cx: number, cy: number, r: number, spikes = 16) {
  const pts: string[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (Math.PI * i) / spikes - Math.PI / 2;
    const rr = i % 2 ? r * 0.78 : r;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return pts.join(' ');
}

/* ---------- Plantão do Setorista em tabloide: capa de jornal sensacionalista, marca própria ---------- */
function tabloidArt(s: Extract<ArtSpec, { kind: 'tabloid' }>): string {
  const RED = '#E10600', INK = '#0B0B0B', PAPER = '#F7F4EC', YEL = '#FFE11A';
  const hx = (x: string | undefined, d: string) => (!x ? d : x.startsWith('#') ? x : kitHex(x));
  const L = s.lead;
  let b = '';
  // cabeçalho vermelho
  b += `<rect x="0" y="0" width="${W}" height="186" fill="${RED}"/>`;
  b += brandAvatar(PAD + 40, 93, 46);
  b += `<g transform="translate(${PAD + 104} 0) skewX(-8)">${text('O SETORISTA', 0, 132, { font: F.black, size: 112, fill: '#FFFFFF', tracking: -0.01, maxWidth: W - PAD * 2 - 330 })}</g>`;
  const ed = `RODADA ${s.round}`;
  b += `<rect x="${W - PAD - 200}" y="40" width="200" height="104" fill="#FFFFFF"/>`;
  b += text(ed, W - PAD - 100, 86, { font: F.black, size: 34, anchor: 'middle', fill: RED, maxWidth: 180 });
  b += text(up(s.division), W - PAD - 100, 122, { font: F.black, size: 22, anchor: 'middle', fill: INK, tracking: 0.04, maxWidth: 180 });
  b += `<rect x="0" y="186" width="${W}" height="44" fill="${INK}"/>`;
  b += text('PLANTÃO DO DONOS DA BOLA · BOATOS 100% INVENTADOS · EDIÇÃO EXTRA', W / 2, 216, { font: F.black, size: 22, anchor: 'middle', fill: YEL, tracking: 0.1, maxWidth: W - 60 });

  // manchete principal: faixa diagonal com as cores dos dois clubes e os escudos
  const ly = 250;
  const [h1] = [hx(L.homeColors[0], '#444')], [a1] = [hx(L.awayColors[0], '#222')];
  b += `<polygon points="${PAD - 20},${ly} ${W / 2 + 60},${ly} ${W / 2 - 60},${ly + 210} ${PAD - 20},${ly + 210}" fill="${h1}"/>`;
  b += `<polygon points="${W / 2 + 60},${ly} ${W - PAD + 20},${ly} ${W - PAD + 20},${ly + 210} ${W / 2 - 60},${ly + 210}" fill="${a1}"/>`;
  b += `<rect x="${PAD - 20}" y="${ly}" width="${W - PAD * 2 + 40}" height="210" fill="url(#dots)"/>`;
  b += crest(L.homeCrest, L.home, PAD + 130, ly + 105, 170) + crest(L.awayCrest, L.away, W - PAD - 130, ly + 105, 170);
  b += `<circle cx="${W / 2}" cy="${ly + 105}" r="54" fill="${INK}" stroke="#FFFFFF" stroke-width="5"/>`;
  b += text('X', W / 2, ly + 126, { font: F.black, size: 60, anchor: 'middle', fill: '#FFFFFF' });
  // estrela EXCLUSIVO
  const sx = W - PAD - 64, sy = ly + 206;
  b += `<g transform="rotate(-12 ${sx} ${sy})"><polygon points="${starburst(sx, sy, 78)}" fill="${YEL}" stroke="${INK}" stroke-width="4"/>`;
  b += text('EXCLU-', sx, sy - 6, { font: F.black, size: 26, anchor: 'middle', fill: INK });
  b += text('SIVO!', sx, sy + 22, { font: F.black, size: 26, anchor: 'middle', fill: RED }) + '</g>';
  // selo do tipo de boato
  const tg = up(L.tag);
  const tw = width(tg, F.black, 26, 0.08) + 36;
  b += `<g transform="rotate(-3 ${PAD + tw / 2} ${ly + 226})"><rect x="${PAD - 10}" y="${ly + 204}" width="${tw}" height="46" fill="${RED}"/>`;
  b += text(tg, PAD + 8, ly + 236, { font: F.black, size: 26, fill: '#FFFFFF', tracking: 0.08 }) + '</g>';
  // MANCHETE gigante
  const hl = wrap(up(L.manchete), F.black, 96, W - PAD * 2 - 120, 3);
  const size = hl.length >= 3 ? 84 : 96;
  const hlines = size === 96 ? hl : wrap(up(L.manchete), F.black, 84, W - PAD * 2 + 10, 3);
  let y = ly + 262;
  hlines.forEach((l, i) => {
    const lw = Math.min(width(l, F.black, size), W - PAD * 2 + 10);
    if (i === 0) b += `<rect x="${PAD - 14}" y="${y + 6}" width="${lw + 28}" height="${size * 0.98}" fill="${YEL}"/>`;
    b += text(l, PAD, y + size * 0.88, { font: F.black, size, fill: INK, maxWidth: W - PAD * 2 + 10, tracking: -0.01 });
    y += size * 1.0;
  });
  // linha fina + boato
  y += 14;
  b += `<rect x="${PAD}" y="${y}" width="${W - PAD * 2}" height="4" fill="${INK}"/>`;
  const dl = wrap(L.boato.replace(/@/g, '@'), F.bodyBold, 29, W - PAD * 2, 3);
  dl.forEach((l, i) => (b += text(l, PAD, y + 42 + i * 37, { font: F.bodyBold, size: 29, fill: '#2A2A2A' })));
  y += 42 + dl.length * 37;
  // credibilidade
  b += text('CREDIBILIDADE', PAD, y + 22, { font: F.black, size: 22, fill: RED, tracking: 0.1 });
  for (let i = 0; i < 10; i++) b += `<rect x="${PAD + 196 + i * 34}" y="${y + 2}" width="28" height="24" fill="${i <= L.cred ? RED : INK}" fill-opacity="${i <= L.cred ? 1 : 0.12}"/>`;
  b += text(`${L.cred + 1}/10`, PAD + 196 + 10 * 34 + 10, y + 23, { font: F.black, size: 24, fill: INK });
  y += 50;

  // outras manchetes: grade 2×2
  const others = s.others.slice(0, 4);
  if (others.length) {
    const gy = y + 10;
    const cols = 2, gap = 16, cw = (W - PAD * 2 + 20 - gap) / cols;
    const rows = Math.ceil(others.length / cols);
    const ch = Math.min(210, (H - 74 - gy - gap * (rows - 1)) / rows);
    others.forEach((o, i) => {
      const x = PAD - 10 + (i % cols) * (cw + gap), yy = gy + Math.floor(i / cols) * (ch + gap);
      b += `<rect x="${x}" y="${yy}" width="${cw}" height="${ch}" fill="#FFFFFF" stroke="${INK}" stroke-width="3"/>`;
      b += `<rect x="${x}" y="${yy}" width="${cw}" height="38" fill="${INK}"/>`;
      b += crest(o.homeCrest, o.home, x + 24, yy + 19, 26) + crest(o.awayCrest, o.away, x + 54, yy + 19, 26);
      b += text(`${up(o.home)} × ${up(o.away)}`, x + 76, yy + 27, { font: F.black, size: 18, fill: '#FFFFFF', tracking: 0.04, maxWidth: cw - 90 });
      const t = up(o.tag);
      b += `<rect x="${x + 14}" y="${yy + 50}" width="${width(t, F.black, 16, 0.08) + 18}" height="26" fill="${RED}"/>`;
      b += text(t, x + 23, yy + 69, { font: F.black, size: 16, fill: '#FFFFFF', tracking: 0.08 });
      const fs = ch >= 180 ? 36 : 30;
      const ol = wrap(up(o.manchete), F.black, fs, cw - 28, ch >= 180 ? 3 : 2);
      ol.forEach((l, j) => (b += text(l, x + 14, yy + 88 + fs + j * (fs + 2), { font: F.black, size: fs, fill: INK, maxWidth: cw - 28 })));
    });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <pattern id="dots" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="7" cy="7" r="2.6" fill="#000" fill-opacity="0.22"/></pattern>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="3" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.07 0"/></filter>
  </defs>
  <rect width="${W}" height="${H}" fill="${PAPER}"/>
  ${b}
  <rect x="0" y="${H - 58}" width="${W}" height="58" fill="${INK}"/>
  ${text('NOTÍCIAS INVENTADAS · QUALQUER SEMELHANÇA É ZOEIRA', PAD, H - 21, { font: F.black, size: 20, fill: '#FFFFFF', tracking: 0.08, maxWidth: W - PAD * 2 - 230 })}
  ${text(BRAND.handle, W - PAD, H - 21, { font: F.black, size: 22, anchor: 'end', fill: YEL, tracking: 0.1 })}
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
</svg>`;
}

function timeRodadaArt(s: Extract<ArtSpec, { kind: 'timeRodada' }>): string {
  const top = 300, bot = H - 190, x0 = 50, x1 = W - 50; // legenda da nota fica logo acima do campo
  const rowsY: Record<string, number> = { ATT: top + 112, MID: top + 322, DEF: top + 532, GK: top + 742 };
  let b = '';
  // gramado com faixas e marcações
  for (let i = 0; i < 10; i++) b += `<rect x="${x0}" y="${top + ((bot - top) / 10) * i}" width="${x1 - x0}" height="${(bot - top) / 10}" fill="${i % 2 ? '#2E8B3A' : '#36A043'}"/>`;
  const L = 'stroke="#FFFFFF" stroke-opacity="0.55" stroke-width="4" fill="none"';
  b += `<rect x="${x0}" y="${top}" width="${x1 - x0}" height="${bot - top}" ${L}/>`;
  b += `<line x1="${x0}" y1="${top + (bot - top) * 0.02}" x2="${x1}" y2="${top + (bot - top) * 0.02}" stroke="none"/>`;
  b += `<path d="M${W / 2 - 110} ${top} A110 110 0 0 0 ${W / 2 + 110} ${top}" ${L}/>`;
  b += `<rect x="${W / 2 - 220}" y="${bot - 170}" width="440" height="170" ${L}/><rect x="${W / 2 - 100}" y="${bot - 70}" width="200" height="70" ${L}/>`;
  b += `<path d="M${W / 2 - 90} ${bot - 170} A100 100 0 0 1 ${W / 2 + 90} ${bot - 170}" ${L}/>`;
  b += `<rect x="${x0}" y="${top}" width="${x1 - x0}" height="${bot - top}" fill="url(#pitchShade)"/>`;
  for (const g of ['ATT', 'MID', 'DEF', 'GK'] as const) {
    const ps = s.players.filter((p) => p.group === g);
    ps.forEach((p, i) => {
      const cx = x0 + ((x1 - x0) / (ps.length + 1)) * (i + 1);
      const cy = rowsY[g]!;
      const r = 62;
      const [k1, k2] = p.craque ? ['#FFD23F', '#B8860B'] : (p.colors ?? ['#1d2633', '#FFFFFF']);
      b += playerCard(cx, cy, p, k1, k2);
    });
  }
  const kw = width(`TIME DA RODADA ${s.round} · ${s.formation}`, F.bold, 28, 0.12) + 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <filter id="cardCrest" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#000" flood-opacity="0.35"/></filter>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <linearGradient id="pitchShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070A" stop-opacity="0.35"/><stop offset="0.3" stop-color="#05070A" stop-opacity="0"/><stop offset="1" stop-color="#05070A" stop-opacity="0.25"/></linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.08 0"/></filter>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.55"/>
  ${brandLockup(W / 2, 110)}
  <rect x="${(W - kw) / 2}" y="206" width="${kw}" height="46" rx="23" fill="url(#brand)"/>
  ${text(`TIME DA RODADA ${s.round} · ${s.formation}`, W / 2, 239, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${text('NÚMERO NO CANTO = NOTA NA PARTIDA (1 A 10) · OURO 9-10 · PRATA 7-8 · BRONZE ATÉ 6', W / 2, 282, { font: F.bold, size: 20, fill: '#FFD23F', tracking: 0.08, anchor: 'middle' })}
  ${b}
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  <rect x="${PAD - 10}" y="${bot + 18}" width="${W - PAD * 2 + 20}" height="${s.coachLine ? 108 : 70}" rx="16" fill="#0A0D12" fill-opacity="0.85"/>
  ${text(`CRAQUE DA RODADA: ${up(s.craque)}`, PAD + 14, bot + 64, { font: F.black, size: 32, fill: '#FFD23F', maxWidth: W - PAD * 2 - 30 })}
  ${s.coachLine ? text(up(s.coachLine), PAD + 14, bot + 106, { font: F.bold, size: 24, fill: '#C9A7FF', maxWidth: W - PAD * 2 - 30, tracking: 0.04 }) : ''}
  ${text(up(s.footer), PAD, H - 26, { font: F.bold, size: 22, fill: '#AEB7C2', tracking: 0.1 })}
  ${text(BRAND.handle, W - PAD, H - 26, { font: F.black, size: 22, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/** Atualização dos jogadores: quem subiu e quem caiu de nota no SM, com escudo, técnico e a seta. */
const moneyLabel = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace('.', ',').replace(',0', '')}M` : `${Math.round(v / 1e3)}mil`);

function atualizacoesArt(s: Extract<ArtSpec, { kind: 'atualizacoes' }>): string {
  const valor = s.mode === 'valor';
  const lab = (v: number) => (valor ? moneyLabel(v) : String(v));
  // no máximo 8 linhas grandes (legíveis no celular); o resto vai no texto do post
  const MAXR = 8;
  const nu = Math.min(s.up.length, MAXR - Math.min(s.down.length, MAXR / 2));
  const up = s.up.slice(0, nu), down = s.down.slice(0, MAXR - nu);
  const extra = s.up.length + s.down.length - up.length - down.length;
  const rows = up.length + down.length;
  const sections = (up.length ? 1 : 0) + (down.length ? 1 : 0);
  const top = 300, avail = H - 100 - (extra > 0 ? 40 : 0) - top - sections * 74;
  // linhas grandes para ler no celular: até 150 px, mínimo 84
  const rh = Math.min(150, Math.floor(avail / Math.max(rows, 1)));
  let y = top, b = '';
  const section = (label: string, color: string, list: typeof up, sign: 1 | -1) => {
    if (!list.length) return;
    b += `<rect x="${PAD - 12}" y="${y}" width="${width(label, F.black, 40, 0.08) + 48}" height="58" rx="14" fill="${color}"/>`;
    b += text(label, PAD + 12, y + 43, { font: F.black, size: 40, fill: '#FFFFFF', tracking: 0.08 });
    y += 72;
    for (const p of list) {
      const mid = y + rh / 2;
      const h = rh - 12;
      b += `<rect x="${PAD - 12}" y="${y + 4}" width="${W - PAD * 2 + 24}" height="${h}" rx="20" fill="#0B0820" fill-opacity="0.86" stroke="${color}" stroke-opacity="0.8" stroke-width="3"/>`;
      b += `<rect x="${PAD - 12}" y="${y + 4}" width="12" height="${h}" rx="6" fill="${color}"/>`;
      const cs = Math.min(96, h - 22);
      b += p.crest ? `<image href="${p.crest}" x="${PAD + 10}" y="${mid - cs / 2}" width="${cs}" height="${cs}" preserveAspectRatio="xMidYMid meet"/>` : crest(null, p.club, PAD + 10 + cs / 2, mid, cs * 0.8);
      // bloco da direita: antes → depois (selo grande) e a diferença num selo próprio
      const rx = W - PAD - 4;
      const nl = lab(p.new), ol = lab(p.old);
      const nsz = Math.min(valor ? 50 : 64, h * 0.5);
      const bh = Math.min(96, h - 18);
      const bwid = Math.max(110, width(nl, F.black, nsz, 0) + 34);
      b += `<rect x="${rx - bwid}" y="${mid - bh / 2}" width="${bwid}" height="${bh}" rx="16" fill="${color}"/>`;
      b += text(nl, rx - bwid / 2, mid + nsz * 0.36, { font: F.black, size: nsz, anchor: 'middle', fill: '#FFFFFF' });
      const ax = rx - bwid - 30;
      b += `<path d="M${ax - 20} ${mid - 8} L${ax + 4} ${mid - 8} L${ax + 4} ${mid - 20} L${ax + 24} ${mid} L${ax + 4} ${mid + 20} L${ax + 4} ${mid + 8} L${ax - 20} ${mid + 8} Z" fill="${color}"/>`;
      const osz = Math.min(valor ? 38 : 46, h * 0.36);
      const ow = width(ol, F.black, osz, 0);
      b += text(ol, ax - 30, mid + (h >= 110 ? -2 : osz * 0.36), { font: F.black, size: osz, anchor: 'end', fill: '#C7CDD6' });
      const d = p.new - p.old;
      const dl = valor ? `${d > 0 ? '+' : '−'}${moneyLabel(Math.abs(d))}` : `${d > 0 ? '+' : '−'}${Math.abs(d)}`;
      if (h >= 110) {
        const dw = width(dl, F.black, 26, 0) + 22;
        b += `<rect x="${ax - 30 - Math.max(dw, ow) / 2 - dw / 2}" y="${mid + 12}" width="${dw}" height="36" rx="18" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="2"/>`;
        b += text(dl, ax - 30 - Math.max(dw, ow) / 2, mid + 39, { font: F.black, size: 26, anchor: 'middle', fill: '#FFFFFF' });
      }
      const blockW = bwid + 30 + 30 + Math.max(ow, width(dl, F.black, 26, 0) + 22) + 30;
      const tx = PAD + 10 + cs + 22;
      const mw = W - PAD - blockW - tx;
      const big = h >= 110;
      const nameSz = big ? Math.min(46, h * 0.36) : Math.min(38, h * 0.42);
      const subSz = big ? Math.min(28, h * 0.22) : 23;
      b += text(up_x(p.name), tx, mid + (big ? -4 : -3), { font: F.black, size: nameSz, fill: '#FFFFFF', maxWidth: mw });
      b += text(`${p.club}${p.coach ? ` · @${p.coach}` : ''}`, tx, mid + (big ? Math.min(40, h * 0.3) : 25), { font: F.bold, size: subSz, fill: '#D9C2FF', maxWidth: mw });
      y += rh;
    }
    y += 6;
  };
  const up_ = (t: string) => up_x(t);
  section(valor ? 'VALORIZARAM' : 'SUBIRAM', '#1FA855', up, 1);
  section(valor ? 'DESVALORIZARAM' : 'CAÍRAM', '#E0353D', down, -1);
  const head = valor ? 'VALOR DE MERCADO' : 'ATUALIZAÇÃO DOS JOGADORES';
  const kw = width(head, F.bold, 28, 0.12) + 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient></defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="#0B0820" fill-opacity="0.6"/>
  ${brandLockup(W / 2, 110)}
  <rect x="${(W - kw) / 2}" y="206" width="${kw}" height="46" rx="23" fill="url(#brand)"/>
  ${text(head, W / 2, 239, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12, anchor: 'middle' })}
  ${text(valor ? 'VALOR NO SOCCER MANAGER · ANTES E AGORA' : 'NOTA NO SOCCER MANAGER · ANTES E AGORA', W / 2, 284, { font: F.black, size: 24, fill: '#FFD23F', tracking: 0.08, anchor: 'middle' })}
  ${b}
  ${extra > 0 ? text(`+${extra} ${extra === 1 ? 'MUDANÇA' : 'MUDANÇAS'} NA LEGENDA DO POST`, W / 2, H - 76, { font: F.black, size: 26, anchor: 'middle', fill: '#FFD23F', tracking: 0.08 }) : ''}
  ${text(up_x(s.date), PAD, H - 30, { font: F.bold, size: 24, fill: '#AEB7C2', tracking: 0.1 })}
  ${text(BRAND.handle, W - PAD, H - 30, { font: F.black, size: 24, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}
const up_x = (t: string) => up(t);

/** Bolão da rodada no estádio: logo no topo, título provocativo e os jogos com escudos, X e o técnico de cada lado. */
function bolaoArt(s: Extract<ArtSpec, { kind: 'bolao' }>): string {
  const games = s.games.slice(0, 6);
  let b = '';
  const kw = width(up(s.kicker), F.bold, 28, 0.12) + 40;
  b += `<rect x="${(W - kw) / 2}" y="222" width="${kw}" height="46" rx="23" fill="url(#brand)"/>`;
  b += text(up(s.kicker), W / 2, 255, { font: F.bold, size: 28, fill: '#fff', tracking: 0.12, anchor: 'middle' });
  let size = 74;
  let lines = wrap(up(s.title), F.black, size, W - PAD * 2, 4);
  while (lines.length > 2 && size > 52) {
    size -= 6;
    lines = wrap(up(s.title), F.black, size, W - PAD * 2, 4);
  }
  lines = lines.slice(0, 2);
  lines.forEach((l, i) => (b += text(l, W / 2, 350 + i * size * 0.98, { font: F.black, size, fill: i === lines.length - 1 && lines.length > 1 ? '#FFD23F' : '#FFFFFF', anchor: 'middle' })));
  const top = 350 + (lines.length - 1) * size * 0.98 + 50;
  const ctaH = 70;
  const avail = H - 110 - ctaH - 30 - top;
  const rowH = Math.min(150, Math.floor(avail / Math.max(games.length, 1)));
  const cs = Math.min(96, rowH * 0.66);
  games.forEach((g, i) => {
    const y = top + i * rowH;
    const mid = y + rowH / 2;
    b += `<rect x="${PAD - 20}" y="${y + 6}" width="${W - PAD * 2 + 40}" height="${rowH - 12}" rx="20" fill="#0B0820" fill-opacity="0.72" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="2"/>`;
    const side = (c: (typeof g)['home'], left: boolean) => {
      const cx = left ? PAD + cs / 2 + 6 : W - PAD - cs / 2 - 6;
      let o = c.crest ? `<image href="${c.crest}" x="${cx - cs / 2}" y="${mid - cs / 2}" width="${cs}" height="${cs}" preserveAspectRatio="xMidYMid meet"/>` : crest(null, c.name, cx, mid, cs * 0.8);
      const tx = left ? PAD + cs + 26 : W - PAD - cs - 26;
      const anchor = left ? 'start' : 'end';
      const mw = W / 2 - PAD - cs - 90;
      o += text(up(c.name), tx, mid + (c.coach ? -4 : 14), { font: F.black, size: Math.min(40, rowH * 0.3), fill: '#FFFFFF', anchor, maxWidth: mw });
      if (c.coach) o += text(`${c.pos ? `${c.pos}º · ` : ''}@${c.coach}`, tx, mid + 32, { font: F.bold, size: 22, fill: '#C9A7FF', anchor, maxWidth: mw });
      return o;
    };
    b += side(g.home, true) + side(g.away, false);
    b += text('X', W / 2, mid + 22, { font: F.black, size: 64, anchor: 'middle', fill: '#FFD23F' });
  });
  const cy = top + games.length * rowH + 20;
  b += `<rect x="${PAD}" y="${cy}" width="${W - PAD * 2}" height="${ctaH}" rx="${ctaH / 2}" fill="#FFD23F"/>`;
  b += text(up(s.cta), W / 2, cy + 47, { font: F.black, size: 32, anchor: 'middle', fill: '#0A0D12', tracking: 0.04, maxWidth: W - PAD * 2 - 40 });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.09 0"/></filter>
    <linearGradient id="bshade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.15" stop-color="#05070A" stop-opacity="0"/><stop offset="0.4" stop-color="#05070A" stop-opacity="0.45"/><stop offset="1" stop-color="#05070A" stop-opacity="0.9"/></linearGradient>
  </defs>
  ${stadiumBg()}
  <rect width="${W}" height="${H}" fill="url(#bshade)"/>
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  ${brandLockup(W / 2, 120)}
  ${b}
  <rect x="${PAD}" y="${H - 80}" width="${W - PAD * 2}" height="2" fill="#FFFFFF" fill-opacity="0.15"/>
  ${text(up(s.footer), PAD, H - 36, { font: F.bold, size: 26, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 240 })}
  ${text(BRAND.handle, W - PAD, H - 36, { font: F.black, size: 26, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

function capaArt(s: Extract<ArtSpec, { kind: 'capa' }>): string {
  const [c1, c2] = [kitHex(s.colors[0] ?? ''), kitHex(s.colors[1] ?? s.colors[0] ?? '')];
  // sem cara de IA: foto tratada (P&B contrastado + cor do clube + granulação) ou pôster gráfico com escudo e tipografia
  const hi = (x: ClubRef) => (x as { heroCrest?: string }).heroCrest ?? x.crest ?? null;
  const bigCrest = (s.club as { heroCrest?: string } | undefined)?.heroCrest ?? s.club?.crest ?? (s.home as { heroCrest?: string } | undefined)?.heroCrest ?? s.home?.crest ?? null;
  const bigName = up(s.club?.name ?? s.home?.name ?? 'DONOS DA BOLA');
  const stad = !s.bg;
  const bg = s.bg
    ? `<image href="${s.bg}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/><rect width="${W}" height="${H}" fill="${c1}" fill-opacity="0.26" style="mix-blend-mode:multiply"/>`
    : stadiumBg() + (s.home && s.away ? crestPair(hi(s.home), hi(s.away), s.home.name, s.away.name) : bigCrest ? crestSolo(bigCrest, c1) : '');
  // manchete: até 3 linhas, encolhe se for longa
  let size = 112;
  let lines = wrap(up(s.headline), F.black, size, W - PAD * 2, 6);
  while (size > 70 && lines.length > 3) {
    size -= 6;
    lines = wrap(up(s.headline), F.black, size, W - PAD * 2, 6);
  }
  lines = wrap(up(s.headline), F.black, size, W - PAD * 2, 3);
  const lh = size * 0.9;
  const hasStrip = !!(s.home && s.away);
  const market = !hasStrip && (s.market?.length ?? 0) > 0 ? s.market!.slice(0, 10) : [];
  const plate = !hasStrip && !market.length && !!s.liga && !!s.club;
  const stripY = H - 250;
  const accent = '#FFD23F';
  const subLines = s.sub ? wrap(s.sub, F.body, 32, W - PAD * 2, 2) : [];
  const marketH = market.length > 5 ? 262 : 188;
  const bottom = (hasStrip ? stripY - 40 : market.length ? H - 90 - marketH - 30 : plate ? H - 250 : H - 140) - subLines.length * 42 - (subLines.length ? 36 : 0);
  const headTop = bottom - lines.length * lh + size * 0.78;
  let b = '';
  const mood = s.mood ?? capaMood(s.headline);
  const [emo, stick, stickC] = s.sticker ? s.sticker : s.scene === 'pre' ? ['⚔️', 'DUELO', '#FFD23F'] : s.scene === 'draw' ? ['🤝', 'EMPATE', '#C9A7FF'] : s.scene === 'win' ? ['🔥', 'PASSOU O RODO', '#FFD23F'] : MOOD_STICKER[mood];
  const kw = width(up(s.kicker), F.bold, 30, 0.12) + 40;
  const ky = headTop - size * 0.78 - 72;
  b += `<rect x="${PAD}" y="${ky}" width="${kw}" height="48" rx="24" fill="url(#brand)"/>`;
  b += text(up(s.kicker), PAD + 20, ky + 35, { font: F.bold, size: 30, fill: '#fff', tracking: 0.12 });
  // selo do clima, inclinado, ao lado do chapéu
  const eu = emojiUri(emo);
  const sw = width(stick, F.black, 30, 0.06) + (eu ? 74 : 36);
  const sx = Math.min(PAD + kw + 18, W - PAD - sw);
  b += `<g transform="rotate(-4 ${sx + sw / 2} ${ky + 24})"><rect x="${sx}" y="${ky - 2}" width="${sw}" height="52" rx="10" fill="${stickC}"/>`;
  if (eu) b += `<image href="${eu}" x="${sx + 14}" y="${ky + 8}" width="32" height="32"/>`;
  b += text(stick, sx + (eu ? 56 : 18), ky + 36, { font: F.black, size: 30, fill: '#0A0D12', tracking: 0.06 }) + '</g>';
  // manchete: a parte depois da vírgula/dois-pontos ganha a cor de destaque
  const head = up(s.headline);
  const cut = head.search(/[,:–—]\s/);
  const tail = cut > 8 ? head.slice(cut + 1).trim() : '';
  let firstTail = -1;
  if (tail) {
    // a primeira linha que começa depois da vírgula vira destaque (se a vírgula cair no meio, a próxima)
    const before = head.slice(0, cut + 1).split(/\s+/).filter(Boolean).length;
    let seen = 0;
    lines.forEach((l, i) => {
      if (firstTail < 0 && i > 0 && seen >= before) firstTail = i;
      seen += l.split(/\s+/).filter(Boolean).length;
    });
  }
  lines.forEach((l, i) => (b += text(l, PAD, headTop + i * lh, { font: F.black, size, fill: firstTail >= 0 && i >= firstTail ? accent : '#FFFFFF' })));
  // barrinha com as cores do clube embaixo da manchete
  b += `<rect x="${PAD}" y="${headTop + (lines.length - 1) * lh + 26}" width="120" height="8" rx="4" fill="${c1}"/><rect x="${PAD + 128}" y="${headTop + (lines.length - 1) * lh + 26}" width="60" height="8" rx="4" fill="${c2}"/>`;
  subLines.forEach((l, i) => (b += text(l, PAD, bottom + 44 + i * 42, { font: F.body, size: 32, fill: '#D5DBE3' })));
  if (hasStrip) {
    const hs = s.home!, as = s.away!;
    b += `<rect x="${PAD - 16}" y="${stripY}" width="${W - PAD * 2 + 32}" height="150" rx="24" fill="#0A0D12" fill-opacity="0.82" stroke="#FFFFFF" stroke-opacity="0.08"/>`;
    b += crest(hs.crest, hs.name, PAD + 62, stripY + 75, 100);
    b += crest(as.crest, as.name, W - PAD - 62, stripY + 75, 100);
    b += text(up(hs.name), PAD + 130, stripY + 68, { font: F.black, size: 40, fill: C.text, maxWidth: s.score ? 255 : 300 });
    b += text(up(as.name), W - PAD - 130, stripY + 68, { font: F.black, size: 40, anchor: 'end', fill: C.text, maxWidth: s.score ? 255 : 300 });
    const meta = (p: Side) => (p.pos ? `${p.pos}º · ${p.points ?? 0} PTS` : '');
    b += text(meta(hs), PAD + 130, stripY + 108, { font: F.bold, size: 28, fill: C.muted, tracking: 0.06 });
    b += text(meta(as), W - PAD - 130, stripY + 108, { font: F.bold, size: 28, anchor: 'end', fill: C.muted, tracking: 0.06 });
    b += s.score
      ? text(s.score, W / 2, stripY + 100, { font: F.black, size: 84, anchor: 'middle', fill: '#FFFFFF' })
      : text('VS', W / 2, stripY + 96, { font: F.black, size: 64, anchor: 'middle', fill: '#FFD23F' });
  } else if (market.length) {
    // faixa com os clubes que movimentaram o mercado (escudo + nome), até 2 linhas de 5
    const my = H - 90 - marketH;
    b += `<rect x="${PAD - 16}" y="${my}" width="${W - PAD * 2 + 32}" height="${marketH}" rx="24" fill="#0A0D12" fill-opacity="0.86" stroke="url(#brand)" stroke-width="3"/>`;
    b += text(up(s.marketLabel ?? 'Movimentando o mercado'), PAD + 8, my + 40, { font: F.bold, size: 26, fill: '#C9A7FF', tracking: 0.14 });
    b += text(`${market.length} CLUBE${market.length === 1 ? '' : 'S'}`, W - PAD - 8, my + 40, { font: F.bold, size: 26, anchor: 'end', fill: accent, tracking: 0.1 });
    const perRow = Math.min(5, market.length > 5 ? Math.ceil(market.length / 2) : market.length);
    const cellW = (W - PAD * 2) / perRow;
    market.forEach((m, i) => {
      const row = Math.floor(i / perRow), col = i % perRow;
      const inRow = Math.min(perRow, market.length - row * perRow);
      const x0 = PAD + ((W - PAD * 2) - inRow * cellW) / 2;
      const cx = x0 + col * cellW + cellW / 2, cy = my + 96 + row * 92;
      b += `<circle cx="${cx}" cy="${cy}" r="34" fill="#FFFFFF"/>` + crest(m.crest, m.name, cx, cy, 50);
      b += text(up(m.name), cx, cy + 56, { font: F.bold, size: 20, anchor: 'middle', fill: '#E6EAF0', tracking: 0.04, maxWidth: cellW - 14 });
    });
  } else if (s.club) {
    if (s.bg || !s.club.crest) b += crest(s.club.crest, s.club.name, W - PAD - 70, 170, 130);
    if (plate) {
      const L = s.liga!;
      const py = H - 220;
      b += `<rect x="${PAD - 16}" y="${py}" width="${W - PAD * 2 + 32}" height="118" rx="22" fill="#0A0D12" fill-opacity="0.86" stroke="url(#brand)" stroke-width="3"/>`;
      b += `<circle cx="${PAD + 50}" cy="${py + 59}" r="46" fill="#FFFFFF"/><circle cx="${PAD + 50}" cy="${py + 59}" r="46" fill="none" stroke="${c1}" stroke-width="6"/>`;
      b += crest(s.club.crest, s.club.name, PAD + 50, py + 59, 66);
      b += text(`NA LIGA ${up(BRAND.full)}`, PAD + 110, py + 44, { font: F.bold, size: 24, fill: '#C9A7FF', tracking: 0.14 });
      const who = L.coach ? `É DO @${up(L.coach)}` : 'SEM TÉCNICO';
      b += text(`${up(s.club.name)} ${who}`, PAD + 110, py + 88, { font: F.black, size: 36, fill: '#FFFFFF', maxWidth: W - PAD * 2 - 330 });
      if (L.pos) b += text(`${L.pos}º`, W - PAD - 10, py + 70, { font: F.black, size: 64, anchor: 'end', fill: accent });
      if (L.division) b += text(up(L.division), W - PAD - 10, py + 100, { font: F.bold, size: 20, anchor: 'end', fill: '#AEB7C2', tracking: 0.1 });
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="kit" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="0.5" stop-color="#0A0D12"/><stop offset="1" stop-color="${c2}"/></linearGradient>
    <radialGradient id="pitch" cx="0.5" cy="0.25" r="0.8"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.18"/><stop offset="1" stop-color="#000000" stop-opacity="0"/></radialGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.09 0"/></filter>
    <linearGradient id="brand" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#8E2DE2"/><stop offset="1" stop-color="#C2185B"/></linearGradient>
    <pattern id="dots" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.3" fill="#FFFFFF" fill-opacity="0.07"/></pattern>
    <linearGradient id="dotfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient>
    <mask id="dotmask"><rect width="${W}" height="${H}" fill="url(#dotfade)"/></mask>
    <linearGradient id="shadeStad" x1="0" y1="0" x2="0" y2="1"><stop offset="0.5" stop-color="#05070A" stop-opacity="0"/><stop offset="0.62" stop-color="#05070A" stop-opacity="0.35"/><stop offset="0.8" stop-color="#05070A" stop-opacity="0.78"/><stop offset="1" stop-color="#05070A" stop-opacity="0.95"/></linearGradient>
    <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05070A" stop-opacity="0.55"/><stop offset="0.22" stop-color="#05070A" stop-opacity="0"/><stop offset="0.45" stop-color="#05070A" stop-opacity="0.1"/><stop offset="0.72" stop-color="#05070A" stop-opacity="0.88"/><stop offset="1" stop-color="#05070A" stop-opacity="0.97"/></linearGradient>
  </defs>
  ${bg}
  <rect width="${W}" height="${H}" fill="url(#${stad ? 'shadeStad' : 'shade'})"/>
  <rect width="${W}" height="${H}" fill="url(#dots)" mask="url(#dotmask)"/>
  <rect width="${W}" height="${H}" filter="url(#grain)"/>
  ${stad ? '' : `<rect x="0" y="0" width="14" height="${H}" fill="${c1}"/><rect x="14" y="0" width="7" height="${H}" fill="${c2}"/>`}
  ${stad ? '' : `<path d="M${W - 260} 0 L${W} 0 L${W} 14 L${W - 246} 14 Z" fill="url(#brand)"/>`}
  ${stad ? brandLockup(W / 2, 120) : `<g>
    ${brandAvatar(PAD + 34, 86, 38)}
    ${text(BRAND.full, PAD + 88, 102, { font: F.black, size: 42, fill: '#FFFFFF', tracking: 0.02 })}
  </g>`}
  ${b}
  <rect x="${PAD}" y="${H - 80}" width="${W - PAD * 2}" height="2" fill="#FFFFFF" fill-opacity="0.15"/>
  ${text(up(s.footer), PAD, H - 36, { font: F.bold, size: 26, fill: '#AEB7C2', tracking: 0.1, maxWidth: W - PAD * 2 - 240 })}
  ${text(BRAND.handle, W - PAD, H - 36, { font: F.black, size: 26, anchor: 'end', fill: '#FFFFFF', tracking: 0.1 })}
</svg>`;
}

/** Foto do craque: jogador genérico com as cores do clube erguendo o troféu (nunca a pessoa real). */
export function craquePrompt(colors: string[]): string {
  const kit = colors.length ? `${colors.join(' and ')} kit` : 'team kit';
  const scenes = [
    `A professional football player in a ${kit} lifting a shiny golden "player of the round" trophy above his head, confetti falling, stadium floodlights, crowd cheering behind`,
    `A professional football player in a ${kit} kissing a golden trophy, golden confetti, dramatic stadium lights at night`,
    `A professional football player in a ${kit} posing proudly with arms crossed next to a golden trophy on a pedestal, smoke and spotlights, packed stadium`,
  ];
  return `${scenes[Math.floor(Math.random() * scenes.length)]}. Photorealistic sports photography, vertical 4:5, subject in the upper two thirds, lower part darker. Generic anonymous player, face partially turned or in shadow, not resembling any real person. No text, no letters, no numbers, no logos, no club crests, no sponsors.`;
}

/** Cenas de notícia por clima: sempre gente anônima, de costas ou na sombra, com as cores do clube. */
function newsScenes(mood: CapaMood, a: string[]): string[] {
  const col = a.length ? a.join(' and ') : 'team';
  const kit = `${col} kit`;
  const by: Record<CapaMood, string[]> = {
    festa: [
      `A football player in a ${kit} seen from behind, arms spread wide toward a roaring stand full of fans with ${col} flags and red flares, confetti, night`,
      `Low angle shot of a player in a ${kit} jumping in celebration, fist in the air, motion blur, stadium lights flaring, ecstatic crowd behind`,
      `Fans in ${col} scarves hugging and screaming in the stands, smoke from flares, joy, close and energetic, night match`,
    ],
    crise: [
      `A lone football player in a ${kit} sitting on the grass with his head down after the final whistle, empty blurred stands, rain, moody blue light`,
      `Silhouette of a coach in a dark coat standing alone on the touchline under heavy rain, ${col} tones in the floodlights, tense atmosphere`,
      `Empty dressing room with a ${kit} shirt hanging alone, dim light, dramatic shadows`,
    ],
    mercado: [
      `A football player seen from behind holding up a ${col} scarf over his head in front of a packed stadium, unveiling presentation, camera flashes`,
      `Close-up of a hand signing a contract on a table with a ${kit} shirt folded beside it, dramatic light, press flashes in the background`,
      `A player in a ${kit} walking out of a stadium tunnel into bright light for his presentation, fans cheering, silhouette`,
    ],
    polemica: [
      `Players in a ${kit} surrounding the referee and arguing, heated moment, hands up, dramatic floodlights, crowd booing`,
      `Close-up of a referee's hand raising a red card high, blurred players in a ${kit} protesting behind, tense night stadium`,
      `Press conference room with microphones pointed at an empty chair, ${col} backdrop, hundreds of camera flashes`,
    ],
    neutro: [
      `A football resting on the penalty spot of a floodlit stadium at night, fans in the stands waving flags in ${col} colors, cinematic`,
      `Aerial view of a packed stadium at night lit in ${col} tones, giant tifo in the stands, epic`,
      `Close-up of football boots on wet grass next to the ball, stadium lights bokeh in ${col} tones`,
    ],
  };
  return by[mood];
}

/** Cena para o GPT desenhar o fundo da capa (sem texto, sem escudo, sem pessoa real). */
export function capaPrompt(scene: CapaScene, a: string[], b: string[], mood?: CapaMood): string {
  const kit = (c: string[]) => (c.length ? `${c.join(' and ')} kit` : 'dark kit');
  // várias cenas por situação, sorteadas, para a capa não repetir
  const variants: Record<CapaScene, string[]> = {
    pre: [
      `Two professional football players face to face, foreheads almost touching, staring each other down in the stadium tunnel before a big match, one in a ${kit(a)} and the other in a ${kit(b)}, dramatic light, tension`,
      `A football player in a ${kit(a)} smirking and pointing at the camera while a rival in a ${kit(b)} walks past him annoyed, stadium tunnel, packed crowd glow behind`,
      `Two rival football captains in a ${kit(a)} and a ${kit(b)} shaking hands too hard, squeezing, fake smiles, referee between them, floodlights, packed stadium`,
      `Split stadium at night: one half of the stands full of fans with ${a.length ? a.join(' and ') : 'team'} flags and flares, the other half with ${b.length ? b.join(' and ') : 'rival'} flags, an empty ball on the center spot between them, epic and provocative`,
      `A football player in a ${kit(a)} tying his boots calmly with a confident grin while in the background a rival in a ${kit(b)} looks nervous, locker room before kickoff`,
    ],
    win: [
      `A professional football player in a ${kit(a)} celebrating a goal by cupping his ear toward the silent rival fans, a dejected opponent in a ${kit(b)} kneeling in the background, night stadium`,
      `A football player in a ${kit(a)} doing a shushing gesture with a finger to his lips in front of the rival stand, opponents in a ${kit(b)} with hands on their heads, floodlights`,
      `Players in a ${kit(a)} piling on each other in celebration by the corner flag while a goalkeeper in a ${kit(b)} sits on the grass staring at the ball in the net`,
      `A football player in a ${kit(a)} sliding on his knees in celebration toward the corner flag, arms wide, while players in a ${kit(b)} argue with each other in the background, night stadium`,
    ],
    draw: [
      `Two exhausted professional football players after a tense match, one in a ${kit(a)} and one in a ${kit(b)}, hands on hips under the floodlights, rain, packed stadium`,
      `Two rival coaches in tracksuits on the touchline both shrugging with frustrated faces, one with ${a.length ? a.join(' and ') : 'team'} colors and one with ${b.length ? b.join(' and ') : 'rival'} colors, rain`,
      `A football sitting exactly on the halfway line, players in a ${kit(a)} and a ${kit(b)} walking away in opposite directions, empty-handed feeling, dusk`,
    ],
    news: newsScenes(mood ?? 'neutro', a),
    generic: [`Packed football stadium at night, fans with flags and scarves in ${a.length ? a.join(' and ') : 'team'} colors, flares, cinematic floodlights`],
  };
  const list = variants[scene];
  const base = list[Math.floor(Math.random() * list.length)]!;
  return `${base}. Photorealistic sports photography, vertical 4:5 framing, main subject in the upper half, lower half darker and less detailed. No text, no letters, no numbers, no logos, no club crests, no sponsors, faces turned away or not recognizable, not any real person.`;
}

export function artworkSvg(spec: ArtSpec): string {
  if (spec.kind === 'capa' && spec.mood === 'mercado' && (spec as { split?: boolean }).split) {
    return mercadoSplitArt(spec);
  }
  if (spec.kind === 'painel') return painelArt(spec);
  if (spec.kind === 'chaveamento') return chaveamentoV2Art(spec);
  // pré-jogo da rodada nas ligas Champions/Europa: arte unificada (chamada de TV + arte do app)
  if (spec.kind === 'partida' && spec.mode === 'pre') {
    const br = (spec as { brand?: Brand }).brand;
    if (br?.theme === 'ucl' || br?.theme === 'uel') {
      const uel = br.theme === 'uel' || /2|europa/i.test(spec.division);
      return preJogoUnificadoArt({
        uel,
        kicker: `${uel ? 'Europa League' : 'Champions League'} · Pré-jogo · Rodada ${spec.round}`,
        headline: preCallLong(spec.home.name, spec.away.name, String(spec.round), uel, spec.round),
        sub: spec.headline && !/×/.test(spec.headline) ? spec.headline : spec.round === 1 ? 'Pressão, intensidade e um duelo que promete testar forças logo na primeira rodada.' : `Pressão, intensidade e três pontos que valem muito na rodada ${spec.round}.`,
        home: { name: spec.home.name, crest: spec.home.crest, coach: spec.home.coach },
        away: { name: spec.away.name, crest: spec.away.crest, coach: spec.away.coach },
        chips: [{ text: `Pré-jogo · Rodada ${spec.round}` }, { text: 'Duelo', gold: true }],
        date: [...dateSegs(spec.date), `Rodada ${spec.round}`],
        footerL: `${spec.division} · Temporada ${spec.season}`,
        footerR: br.handle ?? '', footerC: br.title ?? null,
        venue: spec.venue,
      });
    }
  }
  // pós-jogo da rodada nas ligas Champions/Europa: mesmo layout, com placar, posse, público e gols
  if (spec.kind === 'partida' && spec.mode === 'pos' && spec.score) {
    const br = (spec as { brand?: Brand }).brand;
    if (br?.theme === 'ucl' || br?.theme === 'uel') {
      const uel = br.theme === 'uel' || /2|europa/i.test(spec.division);
      const [hs, as] = spec.score;
      const [hl, sub] = postCall(spec.home.name, spec.away.name, hs, as);
      return preJogoUnificadoArt({
        uel,
        kicker: `${uel ? 'Europa League' : 'Champions League'} · Pós-jogo · Rodada ${spec.round}`,
        headline: `${hl}!`, sub,
        home: { name: spec.home.name, crest: spec.home.crest, coach: spec.home.coach },
        away: { name: spec.away.name, crest: spec.away.crest, coach: spec.away.coach },
        chips: [{ text: `Pós-jogo · Rodada ${spec.round}` }, { text: verdictChip(hs, as), gold: true }],
        date: [...dateSegs(spec.date), `Rodada ${spec.round}`],
        footerL: `${spec.division} · Temporada ${spec.season}`,
        footerR: br.handle ?? '', footerC: br.title ?? null,
        venue: spec.venue,
        post: { hs, as, goals: [spec.home.goals, spec.away.goals], poss: spec.poss ?? null, crowd: spec.crowd },
      });
    }
  }
  if (spec.kind === 'capa' && spec.scene === 'pre' && spec.preUni && spec.home && spec.away) {
    const br = (spec as { brand?: Brand }).brand;
    if (br?.theme === 'ucl' || br?.theme === 'uel') {
      const u = spec.preUni, sticker = spec.sticker?.[1];
      return preJogoUnificadoArt({
        uel: u.uel,
        kicker: `${u.uel ? 'Europa League' : 'Champions League'} · Pré-jogo · Rodada ${u.round}`,
        headline: preCallLong(spec.home.name, spec.away.name, String(u.round), u.uel, u.round),
        sub: spec.headline,
        home: { name: spec.home.name, crest: spec.home.crest ?? null, coach: spec.home.coach ?? null },
        away: { name: spec.away.name, crest: spec.away.crest ?? null, coach: spec.away.coach ?? null },
        chips: [{ text: `Pré-jogo · Rodada ${u.round}` }, { text: sticker ?? 'Duelo', gold: true }],
        date: [...dateSegs(u.date), `Rodada ${u.round}`],
        footerL: spec.footer,
        footerR: br.handle ?? '', footerC: br.title ?? null,
      });
    }
  }
  if (spec.kind === 'timeRodada' || spec.kind === 'destaque') {
    const br = (spec as { brand?: Brand }).brand;
    const th = br?.theme ?? '';
    if (th === 'ucl' || th === 'uel') {
      const dv = spec.division ?? null;
      const uel = dv === '2' || (!dv && th === 'uel');
      const comp = dv ? (uel ? 'Europa League' : 'Champions League') : br?.title ?? 'Champions League';
      if (spec.kind === 'timeRodada') return timeRodadaV4Art(spec, uel, comp);
      if (/^craque da rodada/i.test(spec.kicker)) return craqueCardCenterArt(spec, uel);
      return destaqueUefaArt(spec, uel, comp);
    }
  }
  if (spec.kind === 'reforcos_clube') return reforcosClubeArt(spec);
  if (spec.kind === 'power_pre') return powerPreArt(spec);
  if (spec.kind === 'gastos_rank') return gastosRankArt(spec);
  if (spec.kind === 'brilhar') return brilharArt(spec);
  if (spec.kind === 'genio_unlock') return genioUnlockArt(spec);
  if (spec.kind === 'genio_mural') return genioMuralArt(spec);
  if (spec.kind === 'confronto') return confrontoArt(spec);
  const b = (spec as { brand?: Brand }).brand;
  const svg = withBrand(b, () => artworkSvgInner(spec));
  return b?.theme ? recolor(svg, b.theme) : svg;
}

function artworkSvgInner(spec: ArtSpec): string {
  switch (spec.kind) {
    case 'capa':
      return capaArt(spec);
    case 'bolao':
      return bolaoArt(spec);
    case 'atualizacoes':
      return atualizacoesArt(spec);
    case 'timeRodada':
      return timeRodadaArt(spec);
    case 'scout':
      return scoutArt(spec);
    case 'destaque':
      return destaqueArt(spec);
    case 'tecnicos':
      return tecnicosArt(spec);
    case 'partida':
      return partidaArt(spec);
    case 'sorteio':
      return sorteioArt(spec);
    case 'sorteio_cta':
      return sorteioCtaArt(spec);
    case 'clubes_confirmados':
      return confirmadosArt(spec);
    case 'clubes_parcial':
      return parcialArt(spec);
    case 'clubes':
      return spec.style === 'lista' ? clubesArt(spec) : clubesBanner(spec);
    case 'enquete':
      return enqueteArt(spec);
    case 'mercadoBola':
      return mercadoBolaArt(spec);
    case 'tabloid':
      return tabloidArt(spec);
    case 'craque':
      return craqueArt(spec);
    case 'stat':
      return svgDoc(H, '');
    case 'ranking':
      return ranking(spec);
    case 'match':
      return match(spec);
    case 'fixtures':
      return fixtures(spec);
    case 'table':
      return table(spec);
    case 'player':
      return player(spec);
    case 'headline':
      return headline(spec);
    case 'quotes':
      return quotes(spec);
    case 'painel':
      return painelArt(spec);
    case 'reforcos_clube':
      return reforcosClubeArt(spec);
    case 'power_pre':
      return powerPreArt(spec);
    case 'gastos_rank':
      return gastosRankArt(spec);
    case 'brilhar':
      return brilharArt(spec);
    case 'genio_unlock':
      return genioUnlockArt(spec);
    case 'genio_mural':
      return genioMuralArt(spec);
    case 'chaveamento':
      return chaveamentoV2Art(spec);
    case 'confronto':
      return confrontoArt(spec);
    case 'scoreboard':
      return scoreboard(spec);
    case 'newspaper':
      return newspaper(spec);
    case 'classifieds':
      return classifiedsArt(spec);
    case 'classifiedMeme':
      return classifiedMemeArt(spec);
    case 'rumor':
      return rumorArt(spec);
    case 'headlines':
      return headlinesArt(spec);
    case 'meme':
      return meme(spec);
    case 'players':
      return playersArt(spec);
    case 'reforcos':
      return reforcos(spec);
    case 'facada':
      return facadaArt(spec);
    case 'coletiva':
      return coletivaArt(spec);
  }
}

export async function renderArtwork(spec: ArtSpec): Promise<Buffer> {
  if (spec.kind === 'stat') return statCard(spec);
  return sharp(Buffer.from(artworkSvg(spec)), { density: 72 }).png({ compressionLevel: 9 }).toBuffer();
}

export { esc };

/* ---------------- imagens de dados reais para a Fábrica de Memes ---------------- */
export interface PlacarCard {
  kind: 'placar';
  round: number;
  date: string | null;
  division: string;
  home: ClubRef;
  away: ClubRef;
  homeGoals: number;
  awayGoals: number;
  homeScorers: string[];
  awayScorers: string[];
}
export interface FalaCard {
  kind: 'fala';
  group: string;
  coach: string;
  club: string;
  text: string;
  /** "06/12 21:14" */
  when: string;
}
export interface TabelaCard {
  kind: 'tabela';
  division: string;
  /** Rodada da tabela (quando não é a atual). */
  round?: number;
  highlight: string;
  rows: Array<{ position: number; name: string; smId: string; crest: string | null; points: number; played: number; gd: number }>;
}

/** Card de placar no estilo dos apps de resultado (fundo escuro, escudos, placar grande, autores dos gols). */
export async function renderMemeCard(c: PlacarCard | TabelaCard | FalaCard): Promise<Buffer> {
  const S = 1080;
  let b = `<rect width="${S}" height="${S}" fill="#101215"/>`;
  if (c.kind === 'fala') {
    // print de conversa no estilo do WhatsApp (modo escuro)
    b = `<rect width="${S}" height="${S}" fill="#0B141A"/><rect width="${S}" height="150" fill="#202C33"/>`;
    b += `<circle cx="100" cy="75" r="44" fill="#6A7175"/><path d="M78 92c4-14 13-20 22-20s18 6 22 20" fill="#AEBAC1"/><circle cx="100" cy="62" r="13" fill="#AEBAC1"/>`;
    b += text(c.group, 168, 70, { font: F.popMed, size: 38, fill: '#E9EDEF', maxWidth: 800 });
    b += text('toque para dados do grupo', 168, 112, { font: F.pop, size: 26, fill: '#8696A0' });
    let size = 46;
    let lines = wrap(noEmoji(c.text), F.pop, size, 760, 7);
    if (lines.length > 5) {
      size = 40;
      lines = wrap(noEmoji(c.text), F.pop, size, 760, 8);
    }
    const lh = size * 1.36;
    const bw = Math.min(880, Math.max(...lines.map((l) => width(l, F.pop, size)), width(`${c.coach} · ${c.club}`, F.popMed, 32)) + 80);
    const bh = 70 + lines.length * lh + 60;
    const by = Math.max(230, (S - bh) / 2 + 40);
    b += `<path d="M84 ${by}h${bw - 18}a18 18 0 0 1 18 18v${bh - 36}a18 18 0 0 1 -18 18h${-(bw - 36)}a18 18 0 0 1 -18 -18v${-(bh - 28)}l-24 -10z" fill="#202C33"/>`;
    b += text(`${c.coach} · ${c.club}`, 124, by + 52, { font: F.popMed, size: 32, fill: '#53BDEB', maxWidth: bw - 80 });
    lines.forEach((l, i) => (b += text(l, 124, by + 70 + size * 0.95 + i * lh, { font: F.pop, size, fill: '#E9EDEF' })));
    b += text(c.when, 84 + bw - 30, by + bh - 24, { font: F.pop, size: 26, anchor: 'end', fill: '#8696A0' });
    const svg0 = `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${b}</svg>`;
    return sharp(Buffer.from(svg0)).jpeg({ quality: 92 }).toBuffer();
  }
  if (c.kind === 'placar') {
    b += `<rect x="40" y="40" width="${S - 80}" height="${S - 80}" rx="44" fill="#1C1F24"/>`;
    const head = `Rodada ${c.round}${c.date ? ` · ${c.date.split('-').reverse().join('/')}` : ''}`;
    const hw = width(head, F.popMed, 34) + 64;
    b += `<rect x="${S / 2 - hw / 2}" y="96" width="${hw}" height="64" rx="32" fill="#2A2E35"/>`;
    b += text(head, S / 2, 140, { font: F.popMed, size: 34, anchor: 'middle', fill: '#C9CED6' });
    const cy = 400;
    b += crest(c.home.crest, c.home.name, 230, cy, 230) + crest(c.away.crest, c.away.name, S - 230, cy, 230);
    b += text(c.home.name, 230, cy + 175, { font: F.popMed, size: 38, anchor: 'middle', fill: '#E6E9EE', maxWidth: 360 });
    b += text(c.away.name, S - 230, cy + 175, { font: F.popMed, size: 38, anchor: 'middle', fill: '#E6E9EE', maxWidth: 360 });
    b += text(`${c.homeGoals} - ${c.awayGoals}`, S / 2, cy + 50, { font: F.popMed, size: 150, anchor: 'middle', fill: '#FFFFFF' });
    b += text('Encerrado', S / 2, cy + 120, { font: F.pop, size: 36, anchor: 'middle', fill: '#9AA1AB' });
    const list = (arr: string[], x: number, anchor: 'end' | 'start') =>
      arr.slice(0, 5).map((g, i) => text(g, x, 720 + i * 56, { font: F.pop, size: 34, anchor, fill: '#AEB4BD', maxWidth: 400 })).join('');
    b += list(c.homeScorers, S / 2 - 50, 'end') + list(c.awayScorers, S / 2 + 50, 'start');
    if (c.homeScorers.length || c.awayScorers.length) b += `<circle cx="${S / 2}" cy="708" r="15" fill="none" stroke="#2FD07F" stroke-width="4"/><circle cx="${S / 2}" cy="708" r="5" fill="#2FD07F"/>`;
    b += text(c.division, S / 2, S - 92, { font: F.pop, size: 28, anchor: 'middle', fill: '#6F7680' });
  } else {
    b += `<rect x="40" y="40" width="${S - 80}" height="${S - 80}" rx="44" fill="#1C1F24"/>`;
    b += text(c.division, 96, 150, { font: F.popBold, size: 48, fill: '#FFFFFF', maxWidth: 640 });
    b += text(c.round ? `Classificação na rodada ${c.round}` : 'Classificação', 96, 200, { font: F.pop, size: 30, fill: '#9AA1AB' });
    b += text('J', 760, 290, { font: F.popMed, size: 28, anchor: 'middle', fill: '#6F7680' });
    b += text('SG', 860, 290, { font: F.popMed, size: 28, anchor: 'middle', fill: '#6F7680' });
    b += text('PTS', 960, 290, { font: F.popMed, size: 28, anchor: 'middle', fill: '#6F7680' });
    const rh = 132;
    c.rows.slice(0, 5).forEach((r, i) => {
      const y = 320 + i * rh;
      const me = r.smId === c.highlight;
      if (me) b += `<rect x="64" y="${y}" width="${S - 128}" height="${rh - 12}" rx="22" fill="#3A1A16"/><rect x="64" y="${y + 14}" width="8" height="${rh - 40}" rx="4" fill="${C.red}"/>`;
      const my = y + (rh - 12) / 2;
      b += text(String(r.position), 126, my + 14, { font: F.popBold, size: 40, anchor: 'middle', fill: me ? '#FFFFFF' : '#C9CED6' });
      b += crest(r.crest, r.name, 216, my, 76);
      b += text(r.name, 280, my + 14, { font: me ? F.popBold : F.popMed, size: 40, fill: me ? '#FFFFFF' : '#E6E9EE', maxWidth: 420 });
      b += text(String(r.played), 760, my + 14, { font: F.pop, size: 36, anchor: 'middle', fill: '#AEB4BD' });
      b += text(`${r.gd > 0 ? '+' : ''}${r.gd}`, 860, my + 14, { font: F.pop, size: 36, anchor: 'middle', fill: '#AEB4BD' });
      b += text(String(r.points), 960, my + 14, { font: F.popBold, size: 40, anchor: 'middle', fill: '#FFFFFF' });
    });
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">${b}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toBuffer();
}

/** Cores dominantes do escudo, em inglês, para descrever o uniforme na cena da IA. */
const kitCache = new Map<string, string[]>();
export async function crestColors(smClubId: string | null | undefined): Promise<string[]> {
  if (!smClubId || !/^\d+$/.test(smClubId)) return [];
  if (kitCache.has(smClubId)) return kitCache.get(smClubId)!;
  let out: string[] = [];
  try {
    const buf = await readFile(new URL(`../../web/public/crests/${smClubId}.png`, import.meta.url));
    const { data, info } = await sharp(buf).resize(40, 40, { fit: 'inside' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const count = new Map<string, number>();
    let total = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      if (data[i + 3]! < 160) continue;
      const r = data[i]! / 255, g = data[i + 1]! / 255, bl = data[i + 2]! / 255;
      const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl), l = (mx + mn) / 2, d = mx - mn;
      const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
      let h = 0;
      if (d) h = mx === r ? 60 * (((g - bl) / d) % 6) : mx === g ? 60 * ((bl - r) / d + 2) : 60 * ((r - g) / d + 4);
      if (h < 0) h += 360;
      const name = l < 0.16 ? 'black' : l > 0.86 && s < 0.35 ? 'white' : s < 0.18 ? null
        : h < 14 || h >= 340 ? (l < 0.32 ? 'maroon' : 'red') : h < 40 ? 'orange' : h < 68 ? 'yellow' : h < 165 ? 'green' : h < 200 ? 'sky blue' : h < 255 ? (l < 0.3 ? 'navy blue' : 'blue') : h < 300 ? 'purple' : 'pink';
      if (!name) continue;
      total++;
      count.set(name, (count.get(name) ?? 0) + 1);
    }
    out = [...count.entries()].filter(([, n]) => n / Math.max(1, total) > 0.12).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([n]) => n);
  } catch {
    out = [];
  }
  kitCache.set(smClubId, out);
  return out;
}
