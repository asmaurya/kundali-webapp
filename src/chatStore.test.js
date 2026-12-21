import React from 'react';
import { render, act } from '@testing-library/react';

import { ChatProvider, useChat, ASSISTANT, ASTROLOGERS } from './chatStore';
import { askOracle } from './api';
import { clearBetaSession, saveConversations, loadConversations } from './betaSession';

jest.mock('./api', () => ({ askOracle: jest.fn() }));

function probeChat() {
  let value;
  function Probe() {
    value = useChat();
    return null;
  }
  render(
    <ChatProvider>
      <Probe />
    </ChatProvider>
  );
  return () => value;
}

beforeEach(() => {
  clearBetaSession();
  askOracle.mockReset();
});

afterEach(() => {
  clearBetaSession();
});

test('fresh boot: one greeting conversation with the single Vedika assistant', () => {
  const getChat = probeChat();
  const chat = getChat();
  expect(ASTROLOGERS.vedika).toBe(ASSISTANT);
  expect(Object.keys(ASTROLOGERS)).toEqual(['vedika']);
  expect(chat.conversations).toHaveLength(1);
  expect(chat.conversations[0].astrologerId).toBe('vedika');
  expect(chat.conversations[0].messages[0].role).toBe('bot');
  expect(chat.conversations[0].conversationId).toBeNull();
});

test('sendMessage streams sentences into the bot message and stores the answer envelope', async () => {
  askOracle.mockImplementation(async ({ onSentence }) => {
    onSentence('Hello ');
    onSentence('world.');
    return {
      text: 'Hello world.',
      provider: 'vedika',
      used_llm: true,
      usage: { costUsd: 0.02 },
      conversationId: 'conv_9',
      followUps: ['What about my dasha?'],
      sources: [{ text: 'BPHK 10.1' }],
    };
  });
  const getChat = probeChat();
  const chat = getChat();

  await act(async () => {
    await chat.sendMessage('How is my career?');
  });

  const next = getChat();
  const conversation = next.conversations[0];
  expect(conversation.messages.map((m) => m.role)).toEqual(['bot', 'user', 'bot']);
  const botMessage = conversation.messages[2];
  expect(botMessage.text).toBe('Hello world.');
  expect(conversation.conversationId).toBe('conv_9');
  expect(botMessage.followUps).toEqual(['What about my dasha?']);
  expect(botMessage.sources).toEqual([{ text: 'BPHK 10.1' }]);
  expect(next.streamingId).toBeNull();
  expect(conversation.title).toBe('How is my career?');
  expect(askOracle).toHaveBeenCalledTimes(1);
  const call = askOracle.mock.calls[0][0];
  expect(call.question).toBe('How is my career?');
  expect(typeof call.onSentence).toBe('function');
  expect(call.conversationId).toBeUndefined();
});

test('sendMessage failure leaves a calm error message, never a fake answer', async () => {
  askOracle.mockRejectedValue(new Error('vedika unreachable'));
  const getChat = probeChat();

  await act(async () => {
    await getChat().sendMessage('Tell me something');
  });

  const next = getChat();
  const botMessage = next.conversations[0].messages[2];
  expect(botMessage.text).toMatch(/could not be reached/i);
  expect(next.streamingId).toBeNull();
});

test('a bad-birth-details answer maps to a fix-your-details note', async () => {
  const error = new Error('Answer provider HTTP 400');
  error.code = 'bad_request';
  error.detail = 'latitude is required';
  askOracle.mockRejectedValue(error);
  const getChat = probeChat();

  await act(async () => {
    await getChat().sendMessage('Tell me something');
  });

  const botMessage = getChat().conversations[0].messages[2];
  expect(botMessage.text).toMatch(/birth details/i);
  expect(botMessage.text).not.toMatch(/could not be reached/i);
});

test('a rate-limited answer maps to a wait-a-moment note', async () => {
  const error = new Error('Answer provider HTTP 429');
  error.code = 'rate_limited';
  error.retryAfter = 30;
  askOracle.mockRejectedValue(error);
  const getChat = probeChat();

  await act(async () => {
    await getChat().sendMessage('Tell me something');
  });

  const botMessage = getChat().conversations[0].messages[2];
  expect(botMessage.text).toMatch(/busy|wait/i);
});

test('a mid-stream failure keeps the partial answer and adds the calm note', async () => {
  askOracle.mockImplementation(async ({ onSentence }) => {
    onSentence('Partial answer so far');
    const error = new Error('connection dropped');
    error.partial = 'Partial answer so far';
    throw error;
  });
  const getChat = probeChat();

  await act(async () => {
    await getChat().sendMessage('How is my career?');
  });

  const botMessage = getChat().conversations[0].messages[2];
  expect(botMessage.text).toMatch(/Partial answer so far/);
  expect(botMessage.text).toMatch(/try again/i);
});

test('legacy stored conversations with removed persona ids migrate to the assistant', () => {
  saveConversations([
    {
      id: 'c1',
      astrologerId: 'rajiv',
      title: 'Old live chat',
      messages: [{ role: 'user', text: 'hi' }],
    },
    {
      id: 'c2',
      astrologerId: 'astro-chat',
      title: 'Old ai chat',
      messages: [
        { role: 'bot', text: 'greeting' },
        { role: 'user', text: 'old question' },
      ],
    },
  ]);
  const getChat = probeChat();
  const conversations = getChat().conversations;
  expect(conversations.map((c) => c.astrologerId)).toEqual(['vedika', 'vedika']);
  // and the migration is persisted back
  const stored = loadConversations();
  expect(stored.map((c) => c.astrologerId)).toEqual(['vedika', 'vedika']);
});

test('requestExecutiveSummary is local-only: no provider call', async () => {
  const getChat = probeChat();
  let summary;
  await act(async () => {
    summary = await getChat().requestExecutiveSummary(getChat().conversations[0].id);
  });
  expect(askOracle).not.toHaveBeenCalled();
  expect(String(summary).length).toBeGreaterThan(0);
});

test('followUpsFor returns the latest answer suggestions for the conversation', async () => {
  askOracle.mockResolvedValue({
    text: 'Answer.',
    provider: 'vedika',
    used_llm: true,
    usage: null,
    conversationId: 'c_x',
    followUps: ['Ask about Saturn?', 'Ask about the Moon?'],
    sources: [],
  });
  const getChat = probeChat();
  await act(async () => {
    await getChat().sendMessage('Question');
  });
  const next = getChat();
  expect(next.followUpsFor(next.conversations[0].id)).toEqual([
    'Ask about Saturn?',
    'Ask about the Moon?',
  ]);
});

test('the second question continues the same Vedika conversation', async () => {
  askOracle.mockResolvedValue({
    text: 'Answer.',
    provider: 'vedika',
    used_llm: true,
    usage: null,
    conversationId: 'conv_next',
    followUps: [],
    sources: [],
  });
  const getChat = probeChat();
  await act(async () => {
    await getChat().sendMessage('First question');
  });
  await act(async () => {
    await getChat().sendMessage('Second question');
  });
  expect(askOracle).toHaveBeenCalledTimes(2);
  const secondCall = askOracle.mock.calls[1][0];
  expect(secondCall.conversationId).toBe('conv_next');
  expect(getChat().conversations[0].messages).toHaveLength(5);
});

test('resetChats drops every conversation and Vedika conversation id', async () => {
  askOracle.mockResolvedValue({
    text: 'Answer.',
    provider: 'vedika',
    used_llm: true,
    usage: null,
    conversationId: 'conv_reset',
    followUps: [],
    sources: [],
  });
  const getChat = probeChat();
  await act(async () => {
    await getChat().sendMessage('Question');
  });
  await act(async () => {
    getChat().resetChats();
  });
  const next = getChat();
  expect(next.conversations).toHaveLength(1);
  expect(next.conversations[0].conversationId).toBeNull();
  expect(next.conversations[0].messages).toHaveLength(1);
});

