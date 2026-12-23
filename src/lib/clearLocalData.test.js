import { clearAllLocalData } from '../betaSession';

test('removes chart data and the other kundali keys stored on this device', () => {
  window.localStorage.setItem('kundali.beta.chart', JSON.stringify({ lagna: 'Mesha' }));
  window.localStorage.setItem('kundali.beta.birth', JSON.stringify({ place: 'Jaipur' }));
  window.localStorage.setItem('kundali.beta.memoryFacts', JSON.stringify([{ id: 'm1' }]));
  window.localStorage.setItem('kundali.usage.v1', JSON.stringify({ units: 4 }));
  window.localStorage.setItem('unrelated', 'keep');
  window.sessionStorage.setItem('kundali.adminToken', 'secret');

  clearAllLocalData();

  expect(window.localStorage.getItem('kundali.beta.chart')).toBeNull();
  expect(window.localStorage.getItem('kundali.beta.birth')).toBeNull();
  expect(window.localStorage.getItem('kundali.beta.memoryFacts')).toBeNull();
  expect(window.localStorage.getItem('kundali.usage.v1')).toBeNull();
  expect(window.sessionStorage.getItem('kundali.adminToken')).toBeNull();
  expect(window.localStorage.getItem('unrelated')).toBe('keep');
});
