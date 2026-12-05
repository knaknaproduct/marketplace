import { parseAdminIds, parseSiteUrl } from '../../server/deps';

test('parseAdminIds', () => {
  expect(parseAdminIds('')).toEqual([]);
  expect(parseAdminIds(undefined)).toEqual([]);
  expect(parseAdminIds(' 1, 2 ,x,-3,0,4.5')).toEqual([1, 2]);
});

describe('parseSiteUrl', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  test('пусто — сайта нет, без ошибки', () => {
    expect(parseSiteUrl(undefined)).toBeNull();
    expect(parseSiteUrl('  ')).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });
  test('«/» на конце снимается', () => {
    expect(parseSiteUrl('https://shop.example.com/')).toBe('https://shop.example.com');
    expect(parseSiteUrl(' https://shop.example.com ')).toBe('https://shop.example.com');
    expect(parseSiteUrl('http://localhost:8787')).toBe('http://localhost:8787');
  });
  test('запрос и фрагмент отбрасываются, схема без «//» нормализуется', () => {
    expect(parseSiteUrl('https://x.com/?a=1')).toBe('https://x.com');
    expect(parseSiteUrl('https://x.com/?a=1#f')).toBe('https://x.com');
    expect(parseSiteUrl('https:shop.example.com')).toBe('https://shop.example.com');
  });
  test('не адрес, не http(s) или с путём — null и ошибка в лог', () => {
    expect(parseSiteUrl('shop.example.com')).toBeNull();
    expect(parseSiteUrl('https://shop.example.com/a')).toBeNull(); // ссылки сайта идут от корня
    expect(parseSiteUrl('ftp://shop.example.com')).toBeNull();
    expect(parseSiteUrl('javascript:alert(1)')).toBeNull();
    expect(console.error).toHaveBeenCalledTimes(4);
  });
});
