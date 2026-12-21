import { askOracle } from './api';
import { setAnswerProvider, resetAnswerProvider } from './providers';
import { saveBirthDetails, clearBetaSession } from './betaSession';

const BIRTH = {
  date: '1990-05-15',
  time: '10:30',
  place: 'Mumbai, India',
  lat: 19.07,
  lon: 72.87,
  tzOffsetHours: 5.5,
};

afterEach(() => {
  resetAnswerProvider();
  clearBetaSession();
});

test('askOracle sends the stored birth, conversation id and beta session to the provider', async () => {
  saveBirthDetails(BIRTH);
  const { saveSession } = require('./betaSession');
  saveSession({ email: 'abhishek@example.com', inviteCode: 'KUNDALI-BETA' });
  const seen = [];
  setAnswerProvider({
    id: 'spy',
    ask: async (request) => {
      seen.push(request);
      return {
        answer: 'Grounded answer.',
        provider: 'vedika',
        usage: { costUsd: 0.02 },
        conversationId: 'conv_42',
        followUps: ['What about my dasha?'],
        sources: [{ text: 'BPHK 2.5' }],
      };
    },
  });

  const result = await askOracle({
    question: 'How is my career?',
    locale: 'en',
    conversationId: 'conv_41',
    people: { selfName: '', family: [] },
  });

  expect(seen).toHaveLength(1);
  expect(seen[0].birth).toEqual(BIRTH);
  expect(seen[0].email).toBe('abhishek@example.com');
  expect(seen[0].inviteCode).toBe('KUNDALI-BETA');
  expect(seen[0].conversationId).toBe('conv_41');
  expect(seen[0].question).toBe('How is my career?');

  expect(result).toEqual({
    text: 'Grounded answer.',
    provider: 'vedika',
    used_llm: true,
    usage: { costUsd: 0.02 },
    conversationId: 'conv_42',
    followUps: ['What about my dasha?'],
    sources: [{ text: 'BPHK 2.5' }],
  });
});

test('askOracle propagates provider failure (no fake answer)', async () => {
  saveBirthDetails(BIRTH);
  setAnswerProvider({
    id: 'failing',
    ask: async () => {
      throw new Error('vedika unreachable');
    },
  });
  await expect(
    askOracle({ question: 'Q', locale: 'en', conversationId: null, people: { selfName: '', family: [] } })
  ).rejects.toThrow(/vedika unreachable/);
});
