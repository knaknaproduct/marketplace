import type { ProductRow } from './repo';

/** Свой товар, который можно продать: есть цена и файлы. Видимость в каталоге проверяется отдельно (visibility.ts). */
export const isSellable = (p: ProductRow): boolean => p.kind === 'own' && p.price > 0 && p.fileIds.length > 0;
