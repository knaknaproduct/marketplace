import { maskEmail, maskPhone } from '../../server/routes/webhooks';

describe('maskEmail: ничего лишнего в алерты и логи', () => {
  test.each([
    ['anna@mail.ru', 'a***@mail.ru'],
    ['  anna@mail.ru  ', 'a***@mail.ru'],
    ['', ''],
    ['   ', ''],
  ])('%j → %j', (input, out) => expect(maskEmail(input)).toBe(out));

  test.each(['anna@mail.ru\n', 'annamail.ru', 'a\nnna@mail.ru', 'an na@mail.ru', 'anna@', '@mail.ru', 'a@@b.ru'])(
    'неправильный адрес %j не просвечивает',
    (input) => {
      const m = maskEmail(input);
      // Хвост-перевод строки обрезается, остальное — не адрес: ни одной буквы из имени.
      if (input.trim() === 'anna@mail.ru') expect(m).toBe('a***@mail.ru');
      else expect(m).toBe('***');
    },
  );
});

describe('maskPhone', () => {
  test.each([
    ['+79991234567', '***4567'],
    ['+7 (999) 123-45-67', '***4567'],
    ['', ''],
    ['123', '***'],
    ['anna@mail.ru', '***'],
    ['+7999\nBcc: x', '***'],
  ])('%j → %j', (input, out) => expect(maskPhone(input)).toBe(out));
});
