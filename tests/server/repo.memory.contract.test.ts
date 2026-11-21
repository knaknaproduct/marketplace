import { MemoryRepo } from '../../server/repo.memory';
import { runRepoContract } from './repo.contract';

// Паузы по 1.1 с внутри контракта (секундные created_at в живой базе) + 205 платежей — отсюда запас по времени.
test('MemoryRepo проходит контракт Repo', () => runRepoContract(async () => new MemoryRepo(), { prefix: 'a1b2c3d4' }), 60_000);
