import makeWASocket, { Browsers, DisconnectReason, downloadMediaMessage, jidNormalizedUser, type WASocket } from '@whiskeysockets/baileys';
import { randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Logger } from 'pino';
import QRCode from 'qrcode';
import { migrateLegacyToKeys, useSupabaseAuthState } from './authState.js';
import type { IncomingMessage, RawPollVote, ReadReceipt, WaGroupInfo, WaParticipant, WhatsAppDriver, WaStatus } from './types.js';

const MAX_RETRIES = 6;

/**
 * Driver Baileys (integração NÃO oficial com o WhatsApp).
 * - Sessão criptografada no Supabase (wa_auth).
 * - Reconexão controlada com backoff; desiste após MAX_RETRIES e fica em 'error'.
 * - Nunca rode este driver com a MESMA conta conectada em outro serviço (ex.: sm-insider-whatsapp):
 *   as duas sessões se derrubam mutuamente.
 */
export class BaileysDriver implements WhatsAppDriver {
  readonly kind = 'baileys' as const;
  private sock: WASocket | null = null;
  private st: WaStatus = { driver: 'baileys', state: 'disabled', since: new Date().toISOString() };
  private handlers: Array<(m: IncomingMessage) => void | Promise<void>> = [];
  private pollHandlers: Array<(v: RawPollVote) => void | Promise<void>> = [];
  private receiptHandlers: Array<(r: ReadReceipt) => void | Promise<void>> = [];
  private retries = 0;
  private stopping = false;

  constructor(
    private db: SupabaseClient,
    private session: string,
    private keyB64: string,
    private log: Logger,
    /** SESSION_ENCRYPTION_KEY do serviço anterior: quando presente, usa a sessão já conectada (whatsapp_sessions). */
    private legacySecret?: string,
  ) {}

  status() {
    return this.st;
  }

  private set(p: Partial<WaStatus>) {
    this.st = { ...this.st, ...p, since: new Date().toISOString() };
  }

  async start(): Promise<void> {
    if (this.sock) return;
    this.stopping = false;
    this.set({ state: this.retries ? 'reconnecting' : 'starting', qr: undefined, lastError: undefined });
    // a sessão antiga regravava ~1,5 MB a cada mensagem do grupo (estourou a banda do Render): migra para o formato por chave
    if (this.legacySecret) {
      const m = await migrateLegacyToKeys(this.db, this.session, this.legacySecret, this.keyB64);
      if (m === 'migrated') this.log.info('sessão do WhatsApp migrada para o formato por chave');
    }
    const keyed = await useSupabaseAuthState(this.db, this.session, this.keyB64);
    const { state, saveCreds } = keyed;
    const clear = async () => {
      await keyed.clear();
      // sessão encerrada no celular: a cópia antiga também não vale mais
      if (this.legacySecret) await this.db.from('whatsapp_sessions').delete().eq('id', this.session);
    };

    // mesma identificação de navegador do serviço anterior, para o WhatsApp reconhecer o mesmo dispositivo
    const sock = makeWASocket({
      auth: state,
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      // link de matéria no texto vira prévia com foto e título (como quando alguém compartilha a notícia)
      generateHighQualityLinkPreview: true,
      syncFullHistory: false,
      connectTimeoutMs: 60_000,
      keepAliveIntervalMs: 30_000,
      logger: this.log.child({ mod: 'baileys' }, { level: 'warn' }) as never,
    });
    this.sock = sock;

    sock.ev.on('creds.update', () => {
      saveCreds().catch((e: Error) => this.log.error({ err: e.message }, 'falha ao salvar sessão'));
    });

    sock.ev.on('connection.update', async (u) => {
      if (u.qr) {
        this.set({ state: 'qr', qr: await QRCode.toDataURL(u.qr, { margin: 1, width: 320 }) });
      }
      if (u.connection === 'open') {
        this.retries = 0;
        this.set({ state: 'connected', qr: undefined, me: sock.user?.id?.split(':')[0] });
        this.log.info('WhatsApp conectado');
      }
      if (u.connection === 'close') {
        this.sock = null;
        const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        if (this.stopping) return this.set({ state: 'disabled' });
        if (code === DisconnectReason.loggedOut) {
          await clear().catch(() => undefined);
          return this.set({ state: 'logged_out', lastError: 'Sessão encerrada no celular. Gere um novo QR code.' });
        }
        // outra instância (deploy sobreposto) assumiu a sessão: espera a antiga sair em vez de brigar pela conexão
        if (code === DisconnectReason.connectionReplaced) {
          const wait = 45_000 + Math.floor(Math.random() * 15_000);
          this.set({ state: 'reconnecting', lastError: `Sessão aberta em outro lugar (troca de versão). Nova tentativa em ${Math.round(wait / 1000)}s.` });
          setTimeout(() => this.start().catch((e: Error) => this.set({ state: 'error', lastError: e.message })), wait);
          return;
        }
        if (this.retries >= MAX_RETRIES) {
          return this.set({ state: 'error', lastError: `Sem conexão após ${MAX_RETRIES} tentativas (código ${code ?? '?'}).` });
        }
        this.retries++;
        const wait = Math.min(60_000, 2_000 * 2 ** this.retries);
        this.set({ state: 'reconnecting', lastError: `Conexão caiu (código ${code ?? '?'}). Nova tentativa em ${wait / 1000}s.` });
        setTimeout(() => this.start().catch((e: Error) => this.set({ state: 'error', lastError: e.message })), wait);
      }
    });

    // quem leu as mensagens do app nos grupos (só chega de quem deixa a confirmação de leitura ligada)
    sock.ev.on('message-receipt.update', async (updates) => {
      for (const u of updates) {
        const jid = u.key.remoteJid ?? '';
        const rc = u.receipt as { userJid?: string; readTimestamp?: number | { toNumber(): number } | null } | undefined;
        if (!jid.endsWith('@g.us') || !u.key.fromMe || !u.key.id || !rc?.userJid || !rc.readTimestamp) continue;
        const r: ReadReceipt = { groupJid: jid, messageId: u.key.id, userJid: jidNormalizedUser(rc.userJid), at: new Date(Number(rc.readTimestamp) * 1000) };
        for (const h of this.receiptHandlers) {
          try {
            await h(r);
          } catch (e) {
            this.log.warn({ err: (e as Error).message }, 'falha ao processar leitura');
          }
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;
      for (const msg of messages) {
        const jid = msg.key.remoteJid ?? '';
        if (!jid.endsWith('@g.us')) continue;
        const m = msg.message;
        // voto em enquete: vai criptografado; repassa para quem guardou a chave da enquete
        const pu = m?.pollUpdateMessage;
        if (pu?.vote?.encPayload && pu.vote.encIv && pu.pollCreationMessageKey?.id) {
          const k = msg.key as { participant?: string; participantAlt?: string };
          const me = sock.user as { id?: string; lid?: string } | undefined;
          const vote: RawPollVote = {
            groupJid: jid,
            pollMsgId: pu.pollCreationMessageKey.id,
            creatorJids: [me?.id, me?.lid].filter((x): x is string => !!x).map((x) => jidNormalizedUser(x)),
            voterJids: (msg.key.fromMe ? [me?.id, me?.lid] : [k.participant, k.participantAlt]).filter((x): x is string => !!x).map((x) => jidNormalizedUser(x)),
            encPayload: pu.vote.encPayload as Uint8Array,
            encIv: pu.vote.encIv as Uint8Array,
            at: new Date(Number(msg.messageTimestamp ?? Date.now() / 1000) * 1000),
            voterName: msg.key.fromMe ? null : (msg.pushName ?? null),
          };
          for (const h of this.pollHandlers) {
            try {
              await h(vote);
            } catch (e) {
              this.log.error({ err: (e as Error).message }, 'falha ao processar voto de enquete');
            }
          }
          continue;
        }
        if (msg.key.fromMe) continue;
        const text = m?.conversation ?? m?.extendedTextMessage?.text ?? m?.imageMessage?.caption ?? '';
        const img = m?.imageMessage;
        // foto sem legenda também entra: o Mercado do Dia lê a arte (anúncio de reforço em imagem)
        if (!text.trim() && !img) continue;
        const incoming: IncomingMessage = {
          groupJid: jid,
          // grupos em modo LID: participantAlt traz o número real (s.whatsapp.net)
          senderJid: (msg.key as { participantAlt?: string }).participantAlt ?? msg.key.participant ?? '',
          senderName: msg.pushName ?? null,
          text: text.trim(),
          quotedId: m?.extendedTextMessage?.contextInfo?.stanzaId ?? null,
          messageId: msg.key.id ?? '',
          at: new Date(Number(msg.messageTimestamp ?? Date.now() / 1000) * 1000),
          image: img
            ? {
                mime: img.mimetype ?? 'image/jpeg',
                size: Number(img.fileLength ?? 0),
                download: async () => {
                  try {
                    return (await downloadMediaMessage(msg, 'buffer', {}, { logger: this.log as never, reuploadRequest: sock.updateMediaMessage })) as Buffer;
                  } catch (e) {
                    this.log.warn({ err: (e as Error).message }, 'falha ao baixar imagem do grupo');
                    return null;
                  }
                },
              }
            : null,
        };
        for (const h of this.handlers) {
          try {
            await h(incoming);
          } catch (e) {
            this.log.error({ err: (e as Error).message }, 'falha ao processar mensagem recebida');
          }
        }
      }
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.sock?.end(undefined);
    this.sock = null;
    this.set({ state: 'disabled', qr: undefined });
  }

  private ready(): WASocket {
    if (!this.sock || this.st.state !== 'connected') throw new Error('WhatsApp não está conectado.');
    return this.sock;
  }

  async listGroups(): Promise<WaGroupInfo[]> {
    const all = await this.ready().groupFetchAllParticipating();
    return Object.values(all)
      .map((g) => ({ jid: g.id, name: g.subject, size: g.participants?.length ?? 0 }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async groupParticipants(jid: string): Promise<WaParticipant[]> {
    const meta = await this.ready().groupMetadata(jid);
    return meta.participants.map((p) => {
      const x = p as typeof p & { phoneNumber?: string; lid?: string; jid?: string };
      const phone = [x.phoneNumber, x.jid, x.id].find((v) => typeof v === 'string' && v.endsWith('@s.whatsapp.net')) ?? null;
      return { jid: x.id, phoneJid: phone, admin: Boolean(x.admin) };
    });
  }

  async checkNumbers(digits: string[]) {
    const out: Array<{ digits: string; exists: boolean; jid: string | null }> = [];
    for (const d of digits) {
      const r = (await this.ready().onWhatsApp(`${d}@s.whatsapp.net`)) ?? [];
      const hit = r.find((x) => x.exists);
      out.push({ digits: d, exists: !!hit, jid: hit ? String(hit.jid) : null });
    }
    return out;
  }

  async sendText(jid: string, text: string, mentions: string[] = []) {
    const r = await this.ready().sendMessage(jid, { text, mentions });
    return { messageId: r?.key.id ?? '' };
  }

  async sendImage(jid: string, image: Buffer, caption: string, mentions: string[] = []) {
    const r = await this.ready().sendMessage(jid, { image, caption, mentions });
    return { messageId: r?.key.id ?? '' };
  }

  async sendPoll(jid: string, question: string, options: string[], selectable = 1) {
    const secret = randomBytes(32);
    const r = await this.ready().sendMessage(jid, { poll: { name: question, values: options.slice(0, 12), selectableCount: Math.max(1, Math.min(selectable, options.length, 12)), messageSecret: secret } });
    return { messageId: r?.key.id ?? '', secret: secret.toString('base64') };
  }

  onReceipt(handler: (r: ReadReceipt) => void | Promise<void>) {
    this.receiptHandlers.push(handler);
  }

  onPollVote(handler: (v: RawPollVote) => void | Promise<void>) {
    this.pollHandlers.push(handler);
  }

  onMessage(handler: (m: IncomingMessage) => void | Promise<void>) {
    this.handlers.push(handler);
  }
}
