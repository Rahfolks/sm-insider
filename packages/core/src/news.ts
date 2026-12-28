/*
 * Futebol real × liga: leitura de manchetes de fontes externas (RSS/Atom ou a página de manchetes)
 * e cruzamento com os jogadores dos elencos da liga. Só título, link e data da fonte; o texto do
 * Insider é próprio e sempre identifica a fonte. Nada de rating "confirmado" sem fonte.
 */

export interface Headline {
  url: string;
  title: string;
  published: string | null;
  /** Miniatura da matéria (link da própria fonte; só exibida, nunca copiada). */
  image?: string | null;
  /** Palavras-chave da fonte (sitemap de notícias), usadas só no cruzamento com a liga. */
  keywords?: string | null;
}

/** Primeira imagem de um trecho de HTML (src, data-src ou srcset). */
function firstImage(html: string, base: URL): string | null {
  const tag = html.match(/<img\b[^>]*>/i)?.[0] ?? html.match(/<source\b[^>]*srcset="[^"]+"[^>]*>/i)?.[0];
  if (!tag) return null;
  const raw = tag.match(/\b(?:data-src|data-default-src|src)="([^"]+)"/i)?.[1] ?? tag.match(/\bsrcset="([^"\s,]+)/i)?.[1];
  if (!raw || raw.startsWith('data:')) return null;
  try {
    const u = new URL(raw.replace(/&amp;/g, '&'), base);
    return /^https?:$/.test(u.protocol) ? u.toString() : null;
  } catch {
    return null;
  }
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();

/** RSS 2.0 ou Atom. */
export function parseFeed(xml: string): Headline[] {
  const out: Headline[] = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/g) ?? [];
  for (const b of blocks) {
    const title = decode(b.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? '');
    const link = b.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? decode(b.match(/<link[^>]*>([\s\S]*?)<\/link>/)?.[1] ?? '');
    const date = decode(b.match(/<(pubDate|published|updated|dc:date)[^>]*>([\s\S]*?)<\/\1>/)?.[2] ?? '');
    const d = date ? new Date(date) : null;
    const img = b.match(/<(?:media:content|media:thumbnail|enclosure)[^>]*url="([^"]+)"/i)?.[1] ?? null;
    if (title && /^https?:\/\//.test(link)) out.push({ url: link, title, published: d && !Number.isNaN(d.getTime()) ? d.toISOString() : null, image: img && /^https?:\/\//.test(img) ? img.replace(/&amp;/g, '&') : null });
  }
  return out;
}

export const isFeed = (body: string, contentType = '') => /xml|rss|atom/i.test(contentType) || /^\s*(<\?xml[^>]*>\s*)?<(rss|feed)[\s>]/i.test(body);

/**
 * Manchetes de uma página HTML: links do mesmo site com cara de matéria (caminho longo, texto de
 * manchete). Ignora menus, rodapés e links curtos.
 */
export function extractHeadlines(html: string, baseUrl: string, max = 40): Headline[] {
  const base = new URL(baseUrl);
  const seen = new Set<string>();
  const out: Headline[] = [];
  // a foto e o título costumam ser dois links para a mesma matéria: junta pela URL
  const images = new Map<string, string>();
  for (const m of html.matchAll(/<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const u = new URL(m[1]!, base);
      const img = firstImage(m[2]!, base);
      if (img && !images.has(u.origin + u.pathname)) images.set(u.origin + u.pathname, img);
    } catch {
      /* link quebrado */
    }
  }
  for (const m of html.matchAll(/<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    let url: URL;
    try {
      url = new URL(m[1]!, base);
    } catch {
      continue;
    }
    if (url.hostname.replace(/^www\./, '') !== base.hostname.replace(/^www\./, '')) continue;
    const path = url.pathname.split('/').filter(Boolean);
    if (path.length < 2 || path.join('/').length < 25) continue;
    const title = decode(m[2]!);
    if (title.length < 25 || title.length > 220 || title.split(' ').length < 5) continue;
    const key = url.origin + url.pathname;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url: key, title, published: null, image: images.get(key) ?? null });
    if (out.length >= max) break;
  }
  return out;
}

/** robots.txt: o caminho é permitido para o nosso robô (ou para todos)? */
export function robotsAllows(robots: string, path: string, agent = 'sminsiderbot'): boolean {
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const k = m[1]!.toLowerCase();
    const v = m[2]!.trim();
    if (k === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(v.toLowerCase());
      lastWasAgent = true;
    } else if ((k === 'allow' || k === 'disallow') && cur) {
      if (v) cur.rules.push({ allow: k === 'allow', path: v });
      lastWasAgent = false;
    } else lastWasAgent = false;
  }
  const g = groups.find((x) => x.agents.includes(agent)) ?? groups.find((x) => x.agents.includes('*'));
  if (!g) return true;
  const matches = (rule: string) => {
    const re = new RegExp('^' + rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    return re.test(path);
  };
  const hit = g.rules.filter((r) => matches(r.path)).sort((a, b) => b.path.length - a.path.length)[0];
  return !hit || hit.allow;
}

/* ---------------- cruzamento com os elencos ---------------- */

export interface RosterPlayer {
  name: string;
  smClubId: string | null;
  clubName: string;
}

export interface NewsMatch {
  player: string;
  smClubId: string;
  club: string;
  /** "nome" = nome completo na manchete; "sobrenome" = sobrenome único na liga. */
  by: 'nome' | 'sobrenome';
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Palavras que aparecem em manchete e também são sobrenome comum: não servem sozinhas. */
const STOP = new Set(['silva', 'santos', 'souza', 'sousa', 'costa', 'pereira', 'oliveira', 'lima', 'alves', 'ferreira', 'rodrigues', 'gomes', 'martins', 'junior', 'júnior', 'neto', 'filho', 'real', 'city', 'united', 'brasil', 'madrid', 'santos', 'campos', 'rocha', 'ramos', 'nunes', 'moreira', 'garcia', 'gonzalez', 'fernandez', 'lopez', 'martinez', 'rodriguez', 'sanchez', 'perez', 'diaz', 'hernandez', 'smith', 'jones', 'williams', 'brown', 'king', 'young', 'walker', 'white', 'james', 'grande', 'novo', 'nova', 'time', 'gol', 'golpe', 'final', 'copa', 'liga', 'ronaldo', 'ronaldinho', 'danilo', 'fred', 'paulinho', 'marcelo', 'gabriel', 'bruno', 'pedro', 'thiago', 'lucas', 'felipe', 'joao', 'jesus', 'diego', 'rafael', 'carlos', 'andre', 'matheus', 'vitor', 'victor']);

/** Encontra jogadores da liga citados no título (nome completo ou sobrenome distintivo e único). */
export function matchPlayers(title: string, roster: RosterPlayer[]): NewsMatch[] {
  const t = ` ${norm(title).replace(/[^a-z0-9]+/g, ' ')} `;
  const out = new Map<string, NewsMatch>();
  const surnames = new Map<string, RosterPlayer[]>();
  for (const p of roster) {
    if (!p.smClubId) continue;
    const parts = norm(p.name).split(/[^a-z0-9]+/).filter(Boolean);
    const last = parts.at(-1);
    if (last) surnames.set(last, [...(surnames.get(last) ?? []), p]);
  }
  for (const p of roster) {
    if (!p.smClubId) continue;
    const full = norm(p.name).replace(/[^a-z0-9]+/g, ' ').trim();
    if (full.split(' ').length >= 2 && full.length >= 8 && t.includes(` ${full} `)) out.set(p.name, { player: p.name, smClubId: p.smClubId, club: p.clubName, by: 'nome' });
  }
  for (const [last, ps] of surnames) {
    if (ps.length !== 1 || last.length < 5 || STOP.has(last)) continue;
    const p = ps[0]!;
    if (out.has(p.name)) continue;
    // o sobrenome precisa aparecer com inicial maiúscula no título original (nome próprio)
    const re = new RegExp(`(^|[^\\p{L}])${last.charAt(0).toUpperCase()}${last.slice(1)}([^\\p{L}]|$)`, 'u');
    if (t.includes(` ${last} `) && re.test(title.normalize('NFD').replace(/[̀-ͯ]/g, ''))) out.set(p.name, { player: p.name, smClubId: p.smClubId!, club: p.clubName, by: 'sobrenome' });
  }
  return [...out.values()];
}

/** Limpa títulos de feed: tira "3h ESPN.com.br", "há 2 horas", "- ESPN" e afins do fim. */
export function cleanHeadline(t: string): string {
  return t
    .replace(/\s+(há\s+)?\d+\s*(h|min|d|horas?|minutos?|dias?)\b.*$/i, '')
    .replace(/\s+[-|·–]\s*(ESPN|TNT|OneFootball|365Scores|ge|UOL|Lance)\b.*$/i, '')
    .replace(/\s+(ESPN\.com\.br|ESPN Brasil)$/i, '')
    .trim();
}


/** Sitemap de notícias (Google News): <url><loc>…<news:title>…<news:publication_date>…<news:keywords>. `path` filtra o endereço (ex.: "/uefachampionsleague/"). */
export function parseNewsSitemap(xml: string, path?: string | null): Headline[] {
  const seen = new Set<string>();
  const out: Headline[] = [];
  for (const b of xml.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
    const url = decode(b.match(/<loc>([\s\S]*?)<\/loc>/)?.[1] ?? '');
    if (!url || seen.has(url) || (path && !url.includes(path))) continue;
    const title = decode(b.match(/<news:title>([\s\S]*?)<\/news:title>/)?.[1] ?? '');
    if (!title) continue;
    seen.add(url);
    out.push({
      url,
      title,
      published: decode(b.match(/<news:publication_date>([\s\S]*?)<\/news:publication_date>/)?.[1] ?? '') || null,
      image: decode(b.match(/<image:loc>([\s\S]*?)<\/image:loc>/)?.[1] ?? '') || null,
      keywords: decode(b.match(/<news:keywords>([\s\S]*?)<\/news:keywords>/)?.[1] ?? '') || null,
    });
  }
  return out;
}
export const isNewsSitemap = (body: string) => /<urlset[\s\S]{0,400}sitemap-news|<news:news>/.test(body.slice(0, 4000));

export interface ClubMatch {
  smClubId: string;
  club: string;
}
/** Nomes pelos quais a imprensa chama o clube (em português e no original). */
export function clubAliases(name: string): string[] {
  const n = norm(name).replace(/[^a-z0-9]+/g, ' ').trim();
  const out = new Set<string>([n]);
  const A: Array<[RegExp, string[]]> = [
    [/manchester united|man united/, ['manchester united', 'man united', 'man utd', 'man. united']],
    [/manchester city|man city/, ['manchester city', 'man city', 'man. city']],
    [/inter(nazionale| de milao| milan)?\b/, ['inter', 'internazionale', 'inter de milao']],
    [/atletico( de)? madrid/, ['atletico de madrid', 'atletico madrid', 'atletico', 'atleti']],
    [/paris saint germain|psg/, ['paris saint germain', 'psg', 'paris']],
    [/bayern/, ['bayern', 'bayern de munique', 'bayern munique']],
    [/dortmund/, ['dortmund', 'borussia dortmund', 'bvb']],
    [/napoli|napoles/, ['napoli', 'napoles']],
    [/tottenham/, ['tottenham', 'spurs']],
    [/brighton/, ['brighton']],
    [/aston villa/, ['aston villa', 'villa']],
    [/\bmilan\b/, ['milan']],
    [/juventus/, ['juventus', 'juve']],
    [/\broma\b/, ['roma']],
    [/\bcomo\b/, ['como']],
    [/real madrid/, ['real madrid']],
    [/barcelona/, ['barcelona', 'barca', 'barça']],
    [/liverpool/, ['liverpool']],
    [/arsenal/, ['arsenal']],
    [/chelsea/, ['chelsea']],
  ];
  for (const [re, al] of A) if (re.test(n)) al.forEach((a) => out.add(norm(a).replace(/[^a-z0-9]+/g, ' ').trim()));
  // "AC Milan" não pode casar com "Inter de Milão"
  if (/inter/.test(n)) out.delete('milan');
  return [...out].filter((a) => a.length >= 3);
}
/** Clubes da liga citados no título (e nas palavras-chave). "Como" só conta com inicial maiúscula (é palavra comum). */
export function matchClubs(title: string, keywords: string | null | undefined, clubs: Array<{ smClubId: string; name: string }>): ClubMatch[] {
  const raw = `${title} ${keywords ?? ''}`;
  const t = ` ${norm(raw).replace(/[^a-z0-9]+/g, ' ')} `;
  const out = new Map<string, ClubMatch>();
  for (const c of clubs) {
    for (const a of clubAliases(c.name)) {
      if (!t.includes(` ${a} `)) continue;
      if (a === 'como' && !/(^|[^\p{L}])Como([^\p{L}]|$)/u.test(raw.replace(/^Como\b/, ''))) continue;
      if (a === 'paris' && /saint germain/.test(t) === false && !/\bPSG\b|Paris(?! Saint)/.test(raw)) continue;
      if (a === 'inter' && /inter de|internacional/.test(t) && !/inter de milao/.test(t)) continue;
      if (a === 'villa' && !/aston villa/.test(t)) continue;
      out.set(c.smClubId, { smClubId: c.smClubId, club: c.name });
      break;
    }
  }
  return [...out.values()];
}
