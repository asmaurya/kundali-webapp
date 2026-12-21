import { askWithPrivacy } from './index';

test('askWithPrivacy anonymises names before the provider sees the question', async () => {
  const seen = [];
  const provider = {
    id: 'spy',
    ask: async (request) => {
      seen.push(request);
      return {
        answer: 'ok',
        provider: 'vedika',
        usage: null,
        conversationId: 'c1',
        followUps: [],
        sources: [],
      };
    },
  };
  await askWithPrivacy({
    question: 'Will Riya Verma and I get married this year?',
    locale: 'en',
    birth: { date: '1990-05-15', time: '10:30', place: 'Mumbai, India', lat: 19.07, lon: 72.87, tzOffsetHours: 5.5 },
    conversationId: 'c1',
    people: {
      selfName: 'Aarav Sharma',
      family: [{ name: 'Riya Verma', relation: 'sister' }],
    },
    provider,
  });
  expect(seen).toHaveLength(1);
  expect(seen[0].question).not.toMatch(/Riya Verma/);
  expect(seen[0].question).toMatch(/sister/);
  expect(seen[0].birth).toBeTruthy();
  expect(seen[0].conversationId).toBe('c1');
});

test('askWithPrivacy forwards the beta session auth alongside the question', async () => {
  const seen = [];
  const provider = {
    id: 'spy',
    ask: async (request) => {
      seen.push(request);
      return { answer: 'ok', provider: 'vedika', usage: null, conversationId: 'c1', followUps: [], sources: [] };
    },
  };
  await askWithPrivacy({
    question: 'Q',
    locale: 'en',
    birth: { date: '1990-05-15', time: '10:30', place: 'Mumbai, India', lat: 19.07, lon: 72.87, tzOffsetHours: 5.5 },
    auth: { email: 'abhishek@example.com', inviteCode: 'KUNDALI-BETA' },
    provider,
  });
  expect(seen[0].email).toBe('abhishek@example.com');
  expect(seen[0].inviteCode).toBe('KUNDALI-BETA');
});

test('askWithPrivacy mints a fresh idempotency key for every question', async () => {
  const seen = [];
  const provider = {
    id: 'spy',
    ask: async (request) => {
      seen.push(request);
      return {
        answer: 'ok',
        provider: 'vedika',
        usage: null,
        conversationId: 'c1',
        followUps: [],
        sources: [],
      };
    },
  };
  const base = {
    question: 'Q',
    locale: 'en',
    birth: { date: '1990-05-15', time: '10:30', place: 'Mumbai, India', lat: 19.07, lon: 72.87, tzOffsetHours: 5.5 },
    provider,
  };
  await askWithPrivacy(base);
  await askWithPrivacy(base);
  expect(seen).toHaveLength(2);
  expect(typeof seen[0].idempotencyKey).toBe('string');
  expect(seen[0].idempotencyKey.length).toBeGreaterThan(10);
  expect(seen[1].idempotencyKey).not.toBe(seen[0].idempotencyKey);
});

test('askWithPrivacy has no fake fallback: provider failure rethrows', async () => {
  const provider = {
    id: 'failing',
    ask: async () => {
      throw new Error('provider down');
    },
  };
  await expect(
    askWithPrivacy({
      question: 'Any question',
      locale: 'en',
      birth: { date: '1990-05-15', time: '10:30', place: 'Mumbai, India', lat: 19.07, lon: 72.87, tzOffsetHours: 5.5 },
      provider,
    })
  ).rejects.toThrow(/provider down/);
});
