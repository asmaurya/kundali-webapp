import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  getSettings,
  loadActiveId,
  loadConversations,
  saveActiveId,
  saveConversations,
} from './betaSession';
import { askOracle } from './api';
import { getSelfProfile, listProfiles } from './lib/profiles';
import {
  markAstrologerUsed,
  maybeCaptureRemedyFromReply,
  maybeCaptureReportFromChat,
} from './lib/libraryStore';

/** The one and only responder on this branch: Vedika via the Worker relay. */
export const ASSISTANT = {
  id: 'vedika',
  name: 'Astro Chat',
  initials: 'AI',
  type: 'ai',
  online: true,
  accent: '#5B3FA0',
  tint: '#F1EBFA',
  speciality: 'Chart-based guidance',
  oneLiner: 'Calm, chart-grounded answers from your Kundali — available anytime.',
  description:
    'Your Vedika Jyotish assistant. Answers are computed from your birth chart, dashas and transits.',
};

/** Kept name for older imports: every conversation belongs to the assistant. */
export const ASTROLOGERS = { vedika: ASSISTANT };

const GREETING =
  'Namaste. Your birth chart is ready. Ask about your career, relationships, health or remedies, and I will answer from your chart.';

const UNREACHABLE_NOTE =
  'The oracle could not be reached just now. Please try again in a moment.';

const BAD_DETAILS_NOTE =
  'Your birth details could not be used for this reading. Please check them in Birth Details and try again.';

const RATE_LIMIT_NOTE =
  'The oracle is busy just now. Please wait a moment and try again.';

/** Map provider failures onto calm, honest, actionable notes. */
function calmErrorNote(error) {
  if (error?.code === 'bad_request') return BAD_DETAILS_NOTE;
  if (error?.code === 'rate_limited') return RATE_LIMIT_NOTE;
  return UNREACHABLE_NOTE;
}

let sequence = 100;
const nextId = () => {
  sequence += 1;
  return `c${sequence}`;
};

/** People map for the anonymiser (names -> relationship labels). */
function peopleForAnonymize() {
  const self = getSelfProfile();
  const family = listProfiles()
    .filter((p) => !p.isSelf)
    .map((p) => ({ name: p.name, relation: p.relation }));
  return { selfName: self?.name || '', family };
}

function makeGreetingConversation() {
  return {
    id: nextId(),
    astrologerId: ASSISTANT.id,
    title: 'New chat',
    updated: 'Just now',
    conversationId: null,
    lockedPrefix: '',
    messages: [{ role: 'bot', text: GREETING }],
  };
}

/** Stored conversations from older builds may carry removed persona ids. */
function migrateConversation(conversation) {
  return {
    ...conversation,
    astrologerId: ASSISTANT.id,
    conversationId: conversation.conversationId || null,
    lockedPrefix: conversation.lockedPrefix || '',
  };
}

function initialState() {
  const stored = loadConversations();
  if (Array.isArray(stored) && stored.length > 0) {
    const migrated = stored.map(migrateConversation);
    const storedActive = loadActiveId();
    const activeId =
      storedActive && migrated.some((item) => item.id === storedActive)
        ? storedActive
        : migrated[0].id;
    return { conversations: migrated, activeId };
  }
  const fresh = makeGreetingConversation();
  return { conversations: [fresh], activeId: fresh.id };
}

const ChatContext = createContext(null);

function isEmptyUserChat(conversation) {
  if (!conversation) return false;
  return !conversation.messages?.some((m) => m.role === 'user');
}

function buildLocalSummary(messages = []) {
  const userTurns = messages.filter((m) => m.role === 'user').map((m) => m.text);
  const botTurns = messages.filter((m) => m.role === 'bot').map((m) => m.text);
  if (!userTurns.length) return 'No user messages in this chat yet.';
  const topics = [];
  [
    [/career|job|work|promotion|business/i, 'career'],
    [/marriage|relationship|partner|love|compatibility/i, 'relationships'],
    [/health|sleep|stress|anxiety/i, 'health'],
    [/remedy|remedies|donation|mantra|dasha/i, 'remedies / dasha'],
  ].forEach(([re, label]) => {
    if (userTurns.some((t) => re.test(t)) && !topics.includes(label)) topics.push(label);
  });
  return [
    topics.length ? `Topics: ${topics.join(', ')}.` : null,
    `Questions asked: ${userTurns.length}.`,
    `Latest question: ${userTurns[userTurns.length - 1]}`,
    botTurns.length ? `Latest guidance: ${botTurns[botTurns.length - 1].slice(0, 220)}` : null,
  ]
    .filter(Boolean)
    .join(' ');
}

export function ChatProvider({ children }) {
  const boot = initialState();
  const [conversations, setConversations] = useState(() =>
    boot.conversations.filter((c) => !isEmptyUserChat(c) || c.id === boot.activeId)
  );
  const [activeId, setActiveId] = useState(boot.activeId);
  const [pendingUndo, setPendingUndo] = useState(null);
  const [streamingId, setStreamingId] = useState(null);

  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    saveActiveId(activeId);
  }, [activeId]);

  // Drop unused empty shells when leaving them.
  useEffect(() => {
    setConversations((current) => {
      const pruned = current.filter((c) => c.id === activeId || !isEmptyUserChat(c));
      return pruned.length === current.length ? current : pruned;
    });
  }, [activeId]);

  const value = useMemo(() => {
    const active = conversations.find((item) => item.id === activeId) || conversations[0];

    const openConversation = (id) => setActiveId(id);

    const startChat = (astrologerId = ASSISTANT.id, options = {}) => {
      markAstrologerUsed(ASSISTANT.id);
      const id = nextId();
      const conversation = {
        id,
        astrologerId: ASSISTANT.id,
        title: options.title || 'New chat',
        updated: 'Just now',
        conversationId: null,
        lockedPrefix: options.lockedPrefix || '',
        messages: options.messages || [
          { role: 'bot', text: options.seedBotText || GREETING },
        ],
      };
      setConversations((current) => {
        const pruned = current.filter((c) => !isEmptyUserChat(c));
        return [conversation, ...pruned];
      });
      setActiveId(id);
      return id;
    };

    const deleteConversation = (id) => {
      const target = conversations.find((c) => c.id === id);
      if (!target) return null;
      const remaining = conversations.filter((c) => c.id !== id);
      setPendingUndo({ conversation: target, index: conversations.findIndex((c) => c.id === id) });
      let next = remaining;
      if (!remaining.length) {
        next = [makeGreetingConversation()];
      } else if (id === activeId) {
        setActiveId(remaining[0].id);
      }
      setConversations(next);
      if (id === activeId) {
        setActiveId(next[0].id);
      }
      return target;
    };

    const undoDelete = () => {
      if (!pendingUndo?.conversation) return false;
      const { conversation, index } = pendingUndo;
      setConversations((current) => {
        const next = [...current];
        next.splice(Math.min(index, next.length), 0, conversation);
        return next;
      });
      setActiveId(conversation.id);
      setPendingUndo(null);
      return true;
    };

    const dismissUndo = () => setPendingUndo(null);

    const renameConversation = (id, title) => {
      setConversations((current) =>
        current.map((c) => (c.id === id ? { ...c, title, updated: 'Just now' } : c))
      );
    };

    const attachExecutiveSummary = (id, summary) => {
      setConversations((current) =>
        current.map((c) =>
          c.id === id
            ? {
                ...c,
                executiveSummary: summary,
                summaryUpdatedAt: new Date().toISOString(),
                updated: 'Just now',
              }
            : c
        )
      );
    };

    const clearLockedPrefix = (id) => {
      setConversations((current) =>
        current.map((c) => (c.id === id ? { ...c, lockedPrefix: '' } : c))
      );
    };

    const sendMessage = async (text, { skipLockedPrefix } = {}) => {
      if (!active || streamingId === active.id) return;
      const prefix = skipLockedPrefix ? '' : active.lockedPrefix || '';
      const userPart = String(text || '').trim();
      const trimmed = `${prefix}${userPart}`.trim();
      if (!trimmed) return;
      const targetId = active.id;
      markAstrologerUsed(ASSISTANT.id);
      const priorMessages = active.messages;
      const wasUntitled = active.title === 'New chat' || !priorMessages.some((m) => m.role === 'user');

      setConversations((current) =>
        current.map((conversation) => {
          if (conversation.id !== targetId) return conversation;
          return {
            ...conversation,
            title: wasUntitled
              ? userPart.length > 42
                ? `${userPart.slice(0, 42)}…`
                : userPart || conversation.title
              : conversation.title,
            updated: 'Just now',
            messages: [...conversation.messages, { role: 'user', text: trimmed }],
          };
        })
      );

      // Stream the Vedika answer into the bot message as it arrives.
      const botMessage = { role: 'bot', text: '', followUps: null, sources: null };
      let botIndex = -1;
      const appendToBot = (updater) => {
        setConversations((current) =>
          current.map((conversation) => {
            if (conversation.id !== targetId) return conversation;
            if (botIndex === -1 || !conversation.messages[botIndex]) return conversation;
            const messages = [...conversation.messages];
            messages[botIndex] = updater(messages[botIndex]);
            return { ...conversation, messages, updated: 'Just now' };
          })
        );
      };

      setConversations((current) =>
        current.map((conversation) => {
          if (conversation.id !== targetId) return conversation;
          botIndex = conversation.messages.length;
          return { ...conversation, messages: [...conversation.messages, botMessage] };
        })
      );
      setStreamingId(targetId);

      let replyText = '';
      try {
        const locale = getSettings()?.locale === 'hi' ? 'hi' : 'en';
        const result = await askOracle({
          question: trimmed,
          locale,
          conversationId: active.conversationId || undefined,
          people: peopleForAnonymize(),
          onSentence: (sentence) => {
            appendToBot((message) => ({ ...message, text: message.text + sentence }));
          },
        });
        replyText = result.text;
        appendToBot((message) => ({
          ...message,
          text: result.text || message.text,
          followUps: result.followUps || [],
          sources: result.sources || [],
        }));
        if (result.conversationId) {
          setConversations((current) =>
            current.map((c) =>
              c.id === targetId ? { ...c, conversationId: result.conversationId } : c
            )
          );
        }
      } catch (error) {
        const partial = error?.partial ? `${error.partial}\n\n` : '';
        replyText = `${partial}${calmErrorNote(error)}`;
        appendToBot((message) => ({
          ...message,
          text: partial ? replyText : message.text + calmErrorNote(error),
        }));
      } finally {
        setStreamingId(null);
      }

      maybeCaptureRemedyFromReply({ text: replyText, astrologer: ASSISTANT });
      maybeCaptureReportFromChat({
        question: trimmed,
        reply: replyText,
        astrologer: ASSISTANT,
        conversationId: targetId,
      });
    };

    const requestExecutiveSummary = async (id) => {
      const conversation = conversations.find((c) => c.id === id) || active;
      if (!conversation) return '';
      const local = buildLocalSummary(conversation.messages);
      attachExecutiveSummary(conversation.id, local);
      return local;
    };

    const followUpsFor = (id) => {
      const conversation = conversations.find((c) => c.id === id) || active;
      if (!conversation) return [];
      const withFollowUps = [...conversation.messages]
        .reverse()
        .find((m) => Array.isArray(m.followUps) && m.followUps.length);
      return withFollowUps ? withFollowUps.followUps : [];
    };

    const resetChats = () => {
      const fresh = makeGreetingConversation();
      setConversations([fresh]);
      setActiveId(fresh.id);
      setPendingUndo(null);
      setStreamingId(null);
    };

    return {
      conversations,
      active,
      activeId,
      isStreaming: streamingId != null,
      streamingId,
      pendingUndo,
      openConversation,
      startChat,
      sendMessage,
      deleteConversation,
      undoDelete,
      dismissUndo,
      renameConversation,
      requestExecutiveSummary,
      clearLockedPrefix,
      followUpsFor,
      resetChats,
    };
  }, [conversations, activeId, pendingUndo, streamingId]);

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat() {
  const context = useContext(ChatContext);
  if (!context) throw new Error('useChat must be used inside ChatProvider');
  return context;
}
