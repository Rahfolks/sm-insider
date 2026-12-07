import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import pino from 'pino';
import sharp from 'sharp';
import { decrypt, encrypt, phoneToJid } from './crypto.js';
import { introducesNewNumbers } from './ai.js';
import { artworkSvg, renderArtwork } from './art.js';
import { loadEnv } from './env.js';
import { buildApp } from './server.js';
import { createDb } from './context.js';
import { SimulatedDriver } from './whatsapp/simulated.js';
import { tagMentions } from './mentions.js';

const key = randomBytes(32).toString('base64');
const env = loadEnv({ SUPABASE_URL: 'https://exemplo.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40), APP_ENCRYPTION_KEY: key, JOBS_ENABLED: 'false' } as NodeJS.ProcessEnv);

describe('criptografia', () => {
  it('ida e volta, com IV aleatório', () => {
    const a = encrypt('5511999990000@s.whatsapp.net', key);
    expect(a).not.toBe(encrypt('5511999990000@s.whatsapp.net', key));
    expect(decrypt(a, key)).toBe('5511999990000@s.whatsapp.net');
  });
  it('falha com chave errada', () => {
    expect(() => decrypt(encrypt('x', key), randomBytes(32).toString('base64'))).toThrow();
  });
  it('normaliza telefone em JID', () => {
    expect(phoneToJid('+55 (11) 99999-0000')).toBe('5511999990000@s.whatsapp.net');
    expect(phoneToJid('123')).toBeNull();
  });
});

describe('env', () => {
  it('padrões seguros: simulado e grupos oficiais travados', () => {
    expect(env.WHATSAPP_DRIVER).toBe('simulated');
    expect(env.ALLOW_OFFICIAL_SEND).toBe(false);
  });
  it('recusa chave de criptografia curta', () => {
    expect(() => loadEnv({ SUPABASE_URL: 'https://a.co', SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40), APP_ENCRYPTION_KEY: 'curta' } as NodeJS.ProcessEnv)).toThrow(/32 bytes/);
  });
});

describe('IA', () => {
  it('descarta reescrita que inventa número', () => {
    expect(introducesNewNumbers('Arsenal tem 21 pontos.', 'O Arsenal soma 21 pontos e 7 vitórias!')).toEqual(['7']);
    expect(introducesNewNumbers('Média 8,71.', 'Média de 8.71, absurda.')).toEqual([]);
  });
});

describe('arte', () => {
  it('gera PNG 1080×1350 com texto em curvas (sem depender de fontes do sistema)', async () => {
    const spec = { kind: 'headline' as const, kicker: 'Sem Filtro', title: 'A & B <x>', footer: 'Temporada 3' };
    const svg = artworkSvg(spec);
    expect(svg).not.toContain('<text');
    expect(svg).not.toContain('<x>');
    const meta = await sharp(await renderArtwork(spec)).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([1080, 1350, 'png']);
  });
});

describe('arte placar', () => {
  it('renderiza resultados e bolão sem texto solto', async () => {
    const t = { name: 'A', smId: '1' };
    const spec = { kind: 'scoreboard' as const, kicker: 'Resultados', title: 'Rodada 9', footer: 'T3', comp: 'Divisão 2', games: [{ home: t, away: { name: 'B', smId: '2' }, hg: 2, ag: 1, status: 'Fim', homeGoals: ["Kane 31'"] }, { home: t, away: t, hg: null, ag: null, status: '', bolao: { h: 50, d: 25, a: 25, n: 4 } }], cta: 'Crave' };
    expect(artworkSvg(spec)).not.toContain('<text');
    const meta = await sharp(await renderArtwork(spec)).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1350]);
  });
});

describe('marcações', () => {
  it('troca @Nome pelo número e não confunde nomes parecidos', () => {
    const r = tagMentions('@Rafael (Deschamps) × @Rafael, quem ganha? @Pep Carioca', [
      { name: 'Rafael', jid: '111@lid' },
      { name: 'Rafael (Deschamps)', jid: '5511999990000@s.whatsapp.net' },
    ]);
    expect(r.text).toBe('@5511999990000 × @111, quem ganha? @Pep Carioca');
    expect(r.mentions.sort()).toEqual(['111@lid', '5511999990000@s.whatsapp.net']);
  });
});

describe('HTTP', () => {
  const app = buildApp({ env, db: createDb(env), wa: new SimulatedDriver(), log: pino({ level: 'silent' }) });
  it('/health responde sem login', async () => {
    const r = await (await app).inject({ method: 'GET', url: '/health' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, whatsapp: { driver: 'simulated' }, officialSend: false });
  });
  it('rotas protegidas exigem login', async () => {
    const r = await (await app).inject({ method: 'GET', url: '/me' });
    expect(r.statusCode).toBe(401);
    expect(r.json().error).toMatch(/login/);
  });
  it('CORS só para a origem do PWA', async () => {
    const r = await (await app).inject({ method: 'OPTIONS', url: '/health', headers: { origin: 'https://malicioso.example', 'access-control-request-method': 'GET' } });
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});
