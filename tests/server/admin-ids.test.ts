import { parseAdminIds } from '../../server/deps';

test('parseAdminIds', () => {
  expect(parseAdminIds('')).toEqual([]);
  expect(parseAdminIds(undefined)).toEqual([]);
  expect(parseAdminIds(' 1, 2 ,x,-3,0,4.5')).toEqual([1, 2]);
});
