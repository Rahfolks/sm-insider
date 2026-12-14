import { isIP } from 'node:net';
import sharp from 'sharp';

/** Teto do download (a capa de notícia raramente passa de 1 MB). */
const MAX_BYTES = 8 * 1024 * 1024;

/** Só https e nunca endereços locais/internos: a URL vem do editor e da fonte da notícia. */
export function safeImageUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (isIP(host)) return null;
  return u;
}

/**
 * Baixa a imagem da notícia (capa do YouTube, foto da matéria) e devolve um JPEG pronto para o WhatsApp.
 * Qualquer falha devolve null: o envio segue só com texto, como antes.
 */
export async function fetchRemoteImage(raw: string, timeoutMs = 10_000): Promise<Buffer | null> {
  const url = safeImageUrl(raw);
  if (!url) return null;
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'image/*' } });
    if (!res.ok) return null;
    if (!safeImageUrl(res.url || url.href)) return null;
    const type = res.headers.get('content-type') ?? '';
    if (type && !type.startsWith('image/')) return null;
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > MAX_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_BYTES) return null;
    return await sharp(buf).rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer();
  } catch {
    return null;
  }
}
