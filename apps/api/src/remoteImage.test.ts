import { describe, expect, it } from 'vitest';
import { safeImageUrl } from './remoteImage.js';

describe('safeImageUrl', () => {
  it('aceita imagem https pública (capa do YouTube)', () => {
    expect(safeImageUrl('https://i.ytimg.com/vi/0VK72y2BJZ0/hqdefault.jpg')?.hostname).toBe('i.ytimg.com');
  });
  it('recusa http, endereço local e IP', () => {
    expect(safeImageUrl('http://i.ytimg.com/a.jpg')).toBeNull();
    expect(safeImageUrl('https://localhost/a.jpg')).toBeNull();
    expect(safeImageUrl('https://127.0.0.1/a.jpg')).toBeNull();
    expect(safeImageUrl('https://[::1]/a.jpg')).toBeNull();
    expect(safeImageUrl('https://10.0.0.5/a.jpg')).toBeNull();
    expect(safeImageUrl('não é url')).toBeNull();
  });
});
