import { makeHandler } from '../../server/handler';
import { MemoryRepo } from '../../server/repo.memory';
import type { ProductRow } from '../../server/repo';
import { FakeBot, FakeMailer, signInitData } from '../helpers';

export const TOKEN = '123:abc';
export const NOW = 1_700_000_000;
export const DAY = 86_400;
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const author = (userId: number, trialUntil: number | null, paidUntil: number | null = null) => ({
  userId, displayName: 'Автор' + userId, avatarUrl: null, contactUrl: 'https://t.me/a' + userId,
  trialUntil, paidUntil, remindedFor: null, expiredNotifiedFor: null,
});

export const prod = (over: Partial<ProductRow> & { id: string }): ProductRow => ({
  authorId: null, sectionId: null, title: 'Товар', summary: '', description: 'd', coverUrl: null, previewUrls: [],
  price: 100, oldPrice: null, format: 'pdf', kind: 'own', buyUrl: null, status: 'published',
  createdAt: NOW - 1000, fileIds: ['f1'], discountPending: true, discountCursor: 0, ...over,
});

export function setup(adminIds: number[] = []) {
  const repo = new MemoryRepo(() => NOW);
  const bot = new FakeBot();
  const handle = makeHandler({
    repo, bot, botToken: TOKEN, now: () => NOW, adminIds,
    prodamus: { shopUrl: '', secret: '' }, appLink: 'https://t.me/b/a', botWebhookSecret: 's', siteUrl: null, linkSecret: 'ls', mailer: new FakeMailer(), salesOpen: true, sellerInfo: '',
  });
  const call = async (method: string, path: string, userId = 1, body?: unknown) =>
    handle(new Request('http://x/api' + path, {
      method,
      headers: { 'x-init-data': await signInitData(TOKEN, { id: userId, first_name: 'U' }, NOW) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
  return { repo, bot, call };
}
