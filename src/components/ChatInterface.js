import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, IconButton, Tooltip, Typography } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import SendIcon from '@mui/icons-material/Send';
import WorkIcon from '@mui/icons-material/Work';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import HealthAndSafetyIcon from '@mui/icons-material/HealthAndSafety';
import SpaIcon from '@mui/icons-material/Spa';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import DownloadIcon from '@mui/icons-material/Download';
import { ASSISTANT, useChat } from '../chatStore';
import { downloadChatJson } from '../lib/chatExport';
import { health } from '../api';
import { useLocale } from '../i18n/LocaleContext';
import { ensureFamilySeeds, listProfiles } from '../lib/profiles';

function readFamilyChips() {
  ensureFamilySeeds();
  return listProfiles().filter((p) => !p.isSelf);
}

/** Stay pinned while the reader is this close to the latest bubble. */
export const NEAR_BOTTOM_PX = 96;

export function isNearBottom(pane, threshold = NEAR_BOTTOM_PX) {
  if (!pane) return true;
  return pane.scrollHeight - pane.scrollTop - pane.clientHeight < threshold;
}

export function pinPaneToBottom(pane) {
  if (!pane) return;
  pane.scrollTop = pane.scrollHeight;
}

function messageScrollSignature(messages = []) {
  return messages
    .map((message) => `${message.role}:${(message.text || '').length}:${(message.sources || []).length}`)
    .join('|');
}

function ChatInterface() {
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useLocale();
  const {
    conversations,
    active,
    openConversation,
    startChat,
    sendMessage,
    streamingId,
    followUpsFor,
  } = useChat();
  const [draft, setDraft] = useState('');
  const [familyChips, setFamilyChips] = useState(() => readFamilyChips());
  const [sandboxMode, setSandboxMode] = useState(false);
  const inputRef = useRef(null);
  const messagesPaneRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const requested = location.state && (location.state.astrologerId || location.state.forceNew);
  const requestedHandled = useRef(false);

  // Honesty first: say so when the Worker relay runs in keyless sandbox mode.
  useEffect(() => {
    let cancelled = false;
    health()
      .then((data) => {
        if (!cancelled && data?.mode === 'sandbox') setSandboxMode(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshFamilyChips = useCallback(() => {
    setFamilyChips(readFamilyChips());
  }, []);

  useEffect(() => {
    refreshFamilyChips();
  }, [refreshFamilyChips, location.pathname, conversations.length]);

  useEffect(() => {
    const onFocus = () => refreshFamilyChips();
    const onStorage = (event) => {
      if (!event.key || event.key.includes('family')) refreshFamilyChips();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('storage', onStorage);
    };
  }, [refreshFamilyChips]);

  const SUGGESTIONS = [
    { label: t('career'), icon: WorkIcon },
    { label: t('relationships'), icon: FavoriteBorderIcon },
    { label: t('health'), icon: HealthAndSafetyIcon },
    { label: t('remedies'), icon: SpaIcon },
    { label: t('generalGuidance'), icon: StarBorderIcon },
  ];

  useEffect(() => {
    if (!requested || requestedHandled.current) return;
    requestedHandled.current = true;
    if (location.state.forceNew) {
      // Seeded question (e.g. "ask about this dasha"): fresh conversation
      // with the context prefix baked in.
      startChat(ASSISTANT.id, {
        lockedPrefix: location.state.lockedPrefix || '',
        title: location.state.title || 'New chat',
      });
    } else {
      const existing = conversations.find((item) => item.astrologerId === ASSISTANT.id);
      if (existing) {
        openConversation(existing.id);
      } else {
        startChat(ASSISTANT.id);
      }
    }
  }, [requested, conversations, openConversation, startChat, location.state]);

  const astrologer = ASSISTANT;
  const isStreamingThis = streamingId === active.id;
  const followUps = followUpsFor(active.id);
  const scrollSignature = messageScrollSignature(active.messages);

  // Opening a thread always starts at the latest message.
  useEffect(() => {
    stickToBottomRef.current = true;
  }, [active.id]);

  useEffect(() => {
    const pane = messagesPaneRef.current;
    if (!pane) return undefined;
    const onScroll = () => {
      stickToBottomRef.current = isNearBottom(pane);
    };
    pane.addEventListener('scroll', onScroll, { passive: true });
    return () => pane.removeEventListener('scroll', onScroll);
  }, [active.id]);

  // Keep the latest bubble in view as the user sends, the answer streams,
  // sources land, or follow-up chips change the composer height.
  useEffect(() => {
    if (!stickToBottomRef.current) return undefined;
    const pane = messagesPaneRef.current;
    if (!pane) return undefined;
    const frame = requestAnimationFrame(() => {
      if (stickToBottomRef.current) pinPaneToBottom(pane);
    });
    return () => cancelAnimationFrame(frame);
  }, [active.id, scrollSignature, streamingId, followUps.length, sandboxMode]);

  const submit = (event) => {
    event.preventDefault();
    if (!draft.trim()) return;
    stickToBottomRef.current = true;
    sendMessage(draft);
    setDraft('');
  };

  const insertTopic = (label) => {
    setDraft((current) => {
      const next = current.trim() ? `${current.trim()} ${label}` : label;
      return next;
    });
    inputRef.current?.focus();
  };

  const insertMember = (member) => {
    const token = `@${member.name}`;
    setDraft((current) => {
      if (current.includes(token)) return current;
      const prefix = current.trim();
      return prefix ? `${prefix} ${token}` : `${token} `;
    });
    inputRef.current?.focus();
  };

  return (
    <Box className="chat-page">
      <section className="conversation" aria-label="Conversation">
        <header className="conversation__header">
          <span className="conversation__avatar">{astrologer.initials}</span>
          <Box sx={{ minWidth: 0 }}>
            <Box className="conversation__name">{astrologer.name}</Box>
            <Box className="conversation__status">
              <span
                className="presence-dot presence-dot--online"
                style={{ display: 'inline-block', marginRight: 6, verticalAlign: '1px' }}
                aria-hidden="true"
              />
              {isStreamingThis ? 'Reading your chart…' : `Online · ${astrologer.speciality}`}
            </Box>
          </Box>
          <Box className="conversation__actions">
            <Button
              variant="outlined"
              size="small"
              startIcon={<DownloadIcon />}
              onClick={() => downloadChatJson(active, astrologer)}
            >
              {t('downloadChat')}
            </Button>
          </Box>
        </header>

        <Box className="conversation__messages" ref={messagesPaneRef}>
          <Box className="conversation__inner">
            <Box className="conversation__date">Today</Box>

            {sandboxMode && (
              <Box className="sandbox-note" role="status">
                Demo mode: charts and answers use sample data until a Vedika key is
                configured on the server.
              </Box>
            )}

            {active.messages.map((message, index) => (
              <Box
                key={`${message.role}-${index}`}
                className={`msg${message.role === 'user' ? ' msg--user' : ''}`}
              >
                {message.role === 'bot' && (
                  <span className="msg__avatar">{astrologer.initials}</span>
                )}
                <Box className={`msg__bubble msg__bubble--${message.role === 'user' ? 'user' : 'bot'}`}>
                  {message.text.split('\n').map((line, lineIndex) => (
                    <React.Fragment key={lineIndex}>
                      {lineIndex > 0 && <br />}
                      {line}
                    </React.Fragment>
                  ))}
                  {isStreamingThis && message === active.messages[active.messages.length - 1] && !message.text && (
                    <Box component="span" className="msg__typing" aria-label="Assistant is typing">
                      <span />
                      <span />
                      <span />
                    </Box>
                  )}
                  {message.role === 'bot' && Array.isArray(message.sources) && message.sources.length > 0 && (
                    <Box className="msg__sources" aria-label="Answer sources">
                      {message.sources.map((source, sourceIndex) => (
                        <Typography key={sourceIndex} className="msg__source-line">
                          Based on: {source.text || source.title || source.name}
                        </Typography>
                      ))}
                    </Box>
                  )}
                </Box>
              </Box>
            ))}
          </Box>
        </Box>

        <Box className="composer-wrap">
          <Box className="composer-context" aria-label="Add context to your question">
            {followUps.length > 0 && (
              <Box className="composer-context__row" aria-label="Suggested follow-up questions">
                <Typography className="composer-context__label">Next</Typography>
                {followUps.map((followUp) => (
                  <button
                    type="button"
                    key={followUp}
                    className="suggestion"
                    onClick={() => insertTopic(followUp)}
                  >
                    {followUp}
                  </button>
                ))}
              </Box>
            )}
            <Box className="composer-context__row">
              <Typography className="composer-context__label">Topics</Typography>
              {SUGGESTIONS.map(({ label, icon: Icon }) => (
                <button
                  type="button"
                  key={label}
                  className="suggestion"
                  onClick={() => insertTopic(label)}
                >
                  <Icon fontSize="inherit" />
                  {label}
                </button>
              ))}
            </Box>
            <Box className="composer-context__row" aria-label="Family members">
              <Typography className="composer-context__label">Family</Typography>
              {familyChips.length > 0 ? (
                familyChips.map((member) => (
                  <button
                    type="button"
                    key={member.id}
                    className={`suggestion suggestion--family${
                      draft.includes(`@${member.name}`) ? ' suggestion--on' : ''
                    }`}
                    onClick={() => insertMember(member)}
                    title={`Include ${member.name} (${member.relation}) in this question`}
                  >
                    {member.name}
                    <span className="suggestion__meta">{member.relation}</span>
                  </button>
                ))
              ) : (
                <button
                  type="button"
                  className="suggestion suggestion--family"
                  onClick={() => navigate('/family')}
                >
                  Add family members
                </button>
              )}
            </Box>
          </Box>
          <form className="composer" onSubmit={submit}>
            <Tooltip title="Attach a file">
              <IconButton
                size="small"
                aria-label="Attach a file"
                sx={{ color: '#6A6580' }}
                type="button"
              >
                <AttachFileIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            <input
              ref={inputRef}
              className="composer__input"
              placeholder={t('askPlaceholder')}
              aria-label="Message"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button
              type="submit"
              className="composer__send"
              aria-label="Send message"
              disabled={!draft.trim()}
            >
              <SendIcon sx={{ fontSize: 17 }} />
            </button>
          </form>
          <Typography className="composer-note">
            Answers are computed by Vedika from your birth chart. Tap a family name to mention
            them in your question. Astro Chat can make mistakes.
          </Typography>
        </Box>
      </section>
    </Box>
  );
}

export default ChatInterface;
