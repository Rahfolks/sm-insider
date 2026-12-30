export type WaState = 'disabled' | 'starting' | 'qr' | 'connected' | 'reconnecting' | 'logged_out' | 'error';

export interface WaStatus {
  driver: 'simulated' | 'baileys';
  state: WaState;
  /** QR code em data URL (PNG), quando state = 'qr'. */
  qr?: string;
  /** Número conectado. */
  me?: string;
  lastError?: string;
  since: string;
}

export interface WaGroupInfo {
  jid: string;
  name: string;
  size: number;
}

export interface WaParticipant {
  /** JID usado no grupo (pode ser @lid) — é o que a menção usa. */
  jid: string;
  /** JID de telefone (@s.whatsapp.net), quando o WhatsApp informa. */
  phoneJid: string | null;
  admin: boolean;
}

export interface IncomingMessage {
  groupJid: string;
  senderJid: string;
  /** Nome que a pessoa usa no WhatsApp (pushName), quando vem. */
  senderName?: string | null;
  text: string;
  /** id da mensagem citada (resposta), quando houver. */
  quotedId: string | null;
  messageId: string;
  at: Date;
  /** Mensagem com foto: baixa a imagem sob demanda (só quem precisa paga o download). */
  image?: { mime: string; size: number; download: () => Promise<Buffer | null> } | null;
}

export interface RawPollVote {
  groupJid: string;
  pollMsgId: string;
  /** Possíveis JIDs de quem criou a enquete (número e LID do app). */
  creatorJids: string[];
  /** Possíveis JIDs de quem votou (LID e número). */
  voterJids: string[];
  encPayload: Uint8Array;
  encIv: Uint8Array;
  at: Date;
  /** Nome que a pessoa usa no WhatsApp (pushName), quando vem. */
  voterName?: string | null;
}

/**
 * Contrato do serviço de WhatsApp. O serviço anterior (sm-insider-whatsapp) pode
 * implementar esta mesma interface via HTTP no lugar do driver Baileys embutido.
 */
export interface WhatsAppDriver {
  readonly kind: 'simulated' | 'baileys';
  status(): WaStatus;
  start(): Promise<void>;
  stop(): Promise<void>;
  listGroups(): Promise<WaGroupInfo[]>;
  groupParticipants(jid: string): Promise<WaParticipant[]>;
  /** Consulta se os números (só dígitos, com DDI) têm WhatsApp. Devolve o JID que o WhatsApp confirmou. */
  checkNumbers(digits: string[]): Promise<Array<{ digits: string; exists: boolean; jid: string | null }>>;
  sendText(jid: string, text: string, mentions?: string[]): Promise<{ messageId: string }>;
  sendImage(jid: string, image: Buffer, caption: string, mentions?: string[]): Promise<{ messageId: string }>;
  /** Envia enquete. `secret` (base64) é a chave que permite ler os votos depois. */
  sendPoll(jid: string, question: string, options: string[], selectable?: number): Promise<{ messageId: string; secret?: string }>;
  onMessage(handler: (m: IncomingMessage) => void | Promise<void>): void;
  /** Voto (criptografado) numa enquete; quem recebe decifra com a chave guardada no envio. */
  onPollVote?(handler: (v: RawPollVote) => void | Promise<void>): void;
  /** Confirmação de leitura (quem tem a confirmação ligada) de uma mensagem enviada pelo app num grupo. */
  onReceipt?(handler: (r: ReadReceipt) => void | Promise<void>): void;
}

export interface ReadReceipt { groupJid: string; messageId: string; userJid: string; at: Date }
