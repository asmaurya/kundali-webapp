import { NAKSHATRAS, RASHIS } from './chartEngine';

test('rashi and nakshatra reference tables are complete', () => {
  expect(RASHIS).toHaveLength(12);
  expect(RASHIS[0]).toBe('Aries');
  expect(RASHIS[11]).toBe('Pisces');
  expect(NAKSHATRAS).toHaveLength(27);
  expect(NAKSHATRAS[0]).toBe('Ashwini');
});
