import type { Repo } from './repo';

/** Репозиторий в памяти для `npm run dev` и тестов. */
export class MemoryRepo implements Repo {}
