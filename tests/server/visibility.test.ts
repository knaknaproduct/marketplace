import { activeUntil, isVisible } from '../../server/visibility';
import type { AuthorProfile, Product } from '../../shared/types';

const NOW = 1_000_000;

const product = (over: Partial<Product> = {}): Product => ({
  id: 'p1', authorId: 7, sectionId: null, title: 'T', summary: '', description: '', coverUrl: null,
  previewUrls: [], price: 100, oldPrice: null, format: 'pdf', kind: 'own', buyUrl: null,
  status: 'published', createdAt: 1, ...over,
});

const author = (over: Partial<AuthorProfile> = {}): AuthorProfile => ({
  userId: 7, displayName: 'A', avatarUrl: null, contactUrl: 'https://t.me/a',
  trialUntil: null, paidUntil: null, ...over,
});

describe('activeUntil', () => {
  it('0, если оба null', () => expect(activeUntil(author())).toBe(0));
  it('максимум из двух', () => expect(activeUntil(author({ trialUntil: 5, paidUntil: 9 }))).toBe(9));
});

describe('isVisible', () => {
  it('товар владельца виден всегда', () => {
    expect(isVisible(product({ authorId: null }), null, NOW)).toBe(true);
  });
  it('триал в будущем — виден', () => {
    expect(isVisible(product(), author({ trialUntil: NOW + 1 }), NOW)).toBe(true);
  });
  it('подписка истекла — скрыт', () => {
    expect(isVisible(product(), author({ paidUntil: NOW - 1, trialUntil: null }), NOW)).toBe(false);
  });
  it('paidUntil == now — скрыт (строго больше)', () => {
    expect(isVisible(product(), author({ paidUntil: NOW }), NOW)).toBe(false);
  });
  it('триал истёк, подписка действует — виден', () => {
    expect(isVisible(product(), author({ trialUntil: NOW - 1, paidUntil: NOW + 1 }), NOW)).toBe(true);
  });
  it('подписка истекла, триал действует — виден', () => {
    expect(isVisible(product(), author({ trialUntil: NOW + 1, paidUntil: NOW - 1 }), NOW)).toBe(true);
  });
  it('автор отсутствует при authorId — скрыт', () => {
    expect(isVisible(product(), null, NOW)).toBe(false);
  });
  it('draft и blocked никогда не видны', () => {
    expect(isVisible(product({ status: 'draft', authorId: null }), null, NOW)).toBe(false);
    expect(isVisible(product({ status: 'blocked' }), author({ paidUntil: NOW + 99 }), NOW)).toBe(false);
  });
});
