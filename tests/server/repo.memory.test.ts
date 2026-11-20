import { MemoryRepo } from '../../server/repo.memory';

test('ensureUser не меняет source существующего пользователя', async () => {
  const repo = new MemoryRepo(() => 10);
  await repo.ensureUser({ id: 1, name: 'A', username: null, source: 'ads' });
  const u = await repo.ensureUser({ id: 1, name: 'B', username: 'b', source: 'other' });
  expect(u).toMatchObject({ name: 'B', username: 'b', source: 'ads', createdAt: 10, botBlocked: false });
});

test('setBotBlocked и автор', async () => {
  const repo = new MemoryRepo();
  await repo.ensureUser({ id: 2, name: 'A', username: null, source: null });
  await repo.setBotBlocked(2, true);
  expect((await repo.getUser(2))?.botBlocked).toBe(true);
  expect(await repo.getAuthor(2)).toBeNull();
  const a = { userId: 2, displayName: 'X', avatarUrl: null, contactUrl: 'u', trialUntil: 5, paidUntil: null, remindedFor: null, expiredNotifiedFor: null };
  await repo.upsertAuthor(a);
  expect(await repo.getAuthor(2)).toEqual(a);
});
