import { withoutSeededDemoChats } from './chatStore';

test('seeded demo readings are removed from saved chats', () => {
  const cleaned = withoutSeededDemoChats([
    {
      id: 'c2',
      astrologerId: 'astro-chat',
      title: 'Marriage compatibility',
      messages: [
        { role: 'bot', text: 'Namaste. Your birth chart is ready.' },
        { role: 'user', text: 'How compatible am I with a Capricorn moon sign?' },
        {
          role: 'bot',
          text:
            'Your Moon in Cancer and a Capricorn Moon form a classic opposite-sign pairing. It brings stability through contrast, but both partners need clear emotional communication. A full compatibility reading would compare both charts.',
        },
      ],
    },
    {
      id: 'c101',
      astrologerId: 'astro-chat',
      title: 'Partnership',
      messages: [
        { role: 'bot', text: 'Namaste. Your birth chart is ready.' },
        { role: 'user', text: 'What does my chart say about partnership?' },
        { role: 'bot', text: 'Venus in the 9th house supports a thoughtful partnership.' },
      ],
    },
  ]);

  expect(cleaned).toHaveLength(1);
  expect(cleaned[0].id).toBe('c101');
  expect(cleaned[0].messages.at(-1).text).toMatch(/Venus in the 9th house/);
});
