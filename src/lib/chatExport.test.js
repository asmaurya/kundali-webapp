import { buildChatExport, chatExportFilename } from './chatExport';

const conversation = {
  id: 'c1',
  astrologerId: 'astro-chat',
  title: 'Career transition guidance',
  updated: 'Just now',
  messages: [
    { role: 'user', text: 'I am feeling stuck in my career.' },
    {
      role: 'bot',
      text: 'Your chart shows a transition phase.',
      sources: [{ text: 'Saturn aspects the 10th house' }],
      followUps: ['What should I do next?'],
    },
  ],
};

test('exports the complete open chat, including every message field', () => {
  const exported = buildChatExport(conversation, { name: 'Astro Chat' });
  expect(exported.chat).toEqual(conversation);
  expect(exported.chat.messages).toHaveLength(2);
  expect(exported.chat.messages[1].sources[0].text).toMatch(/10th house/);
  expect(exported.chat.messages[1].followUps).toEqual(['What should I do next?']);
  expect(exported.astrologerName).toBe('Astro Chat');
  expect(exported.exportedAt).toEqual(expect.any(String));
});

test('names the download from the chat title', () => {
  expect(chatExportFilename('Career transition guidance')).toBe('career-transition-guidance.json');
  expect(chatExportFilename('')).toBe('chat.json');
  expect(chatExportFilename(`${'a'.repeat(47)} career`)).toBe(`${'a'.repeat(47)}.json`);
});
