import { likeArg } from '../../server/repo.supabase';

test('likeArg: спецсимволы LIKE и кавычки экранируются буквально', () => {
  expect(likeArg('abc')).toBe('"%abc%"');
  expect(likeArg('100%')).toBe('"%100\\\\%%"');
  expect(likeArg('a_b')).toBe('"%a\\\\_b%"');
  expect(likeArg('a\\b')).toBe('"%a\\\\\\\\b%"');
  expect(likeArg('say "hi"')).toBe('"%say \\"hi\\"%"');
});
