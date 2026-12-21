import vedikaChart from './__fixtures__/vedikaChart.json';
import {
  NAKSHATRAS,
  RASHIS,
  buildLlmChartContext,
  chartContextForPrompt,
  chartJsonForPrompt,
} from './chartEngine';

test('rashi and nakshatra reference tables are complete', () => {
  expect(RASHIS).toHaveLength(12);
  expect(RASHIS[0]).toBe('Aries');
  expect(RASHIS[11]).toBe('Pisces');
  expect(NAKSHATRAS).toHaveLength(27);
  expect(NAKSHATRAS[0]).toBe('Ashwini');
});

test('chartContextForPrompt includes birth stamp for Jyotish', () => {
  const ctx = chartContextForPrompt(vedikaChart);
  expect(ctx).toMatch(/Lagna:/);
  expect(ctx).toMatch(/Pisces/);
});

test('buildLlmChartContext always includes querent JSON and optional family', () => {
  const json = chartJsonForPrompt(vedikaChart);
  expect(json.grahas.length).toBe(9);

  const alone = buildLlmChartContext({ querentChart: vedikaChart });
  expect(alone).toMatch(/Querent kundali \(JSON\)/);
  expect(alone).not.toMatch(/Family kundali/);

  const withFamily = buildLlmChartContext({
    querentChart: vedikaChart,
    familyCharts: [{ label: 'Father', chart: vedikaChart }],
  });
  expect(withFamily).toMatch(/Querent kundali \(JSON\)/);
  expect(withFamily).toMatch(/Family kundali — Father \(JSON\)/);
});
