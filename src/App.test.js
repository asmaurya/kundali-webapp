import React from 'react';
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import App from './App';
import theme from './theme';
import {
  BETA_INVITE_CODE,
  STORAGE_KEYS,
  clearBetaSession,
  getChart,
  saveChart,
  seedCompletedBetaSession,
} from './betaSession';

function renderApp(path = '/') {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </ThemeProvider>
  );
}

function openSidePanel() {
  fireEvent.click(screen.getByLabelText(/open navigation/i));
  return screen.getByRole('navigation', { name: /main navigation/i });
}

const conversation = () => screen.getByRole('region', { name: /conversation/i });

beforeEach(() => {
  clearBetaSession();
  seedCompletedBetaSession({ email: 'abhishek@example.com' });
  const { saveFamilyMembers } = require('./betaSession');
  saveFamilyMembers([
    {
      id: 1,
      name: 'Ramesh Sharma',
      relation: 'Father',
      date: '1962-03-12',
      time: '06:15',
      place: 'Jaipur, Rajasthan, India',
      chartReady: true,
    },
  ]);
  try {
    require('./providers').getUsageMeter().resetDemo();
  } catch {
    /* ignore */
  }
  const jsonResponse = (data, ok = true) => {
    const body = JSON.stringify(data);
    return {
      ok,
      async json() {
        return data;
      },
      async text() {
        return body;
      },
    };
  };

  global.fetch = jest.fn(async (input, init) => {
    const url = String(input);
    if (url.includes('/api/places/autocomplete')) {
      return jsonResponse({ predictions: [], provider: 'none' });
    }
    if (url.includes('/api/places/details')) {
      return jsonResponse({ place: null });
    }
    if (url.includes('/api/chat')) {
      const body = JSON.parse(init.body);
      return jsonResponse({
        text: `From the chart: gradual progress rather than a sudden breakthrough for “${body.question}”.`,
        provider: 'vedika',
        used_llm: true,
        conversationId: 'test_conv_1',
        followUps: [],
        sources: [],
        usage: { costUsd: 0.01 },
        mode: 'production',
      });
    }
    if (url.includes('/api/health')) {
      return {
        ok: true,
        async json() { return { ok: true, provider: 'vedika', mode: 'production' }; },
        async text() { return JSON.stringify({ ok: true, provider: 'vedika', mode: 'production' }); },
      };
    }
    if (url.includes('/api/settings') || url.includes('/api/account')) {
      return {
        ok: true,
        async json() {
          return { settings: { locale: 'en' }, account: null };
        },
      };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  });
});

afterEach(() => {
  clearBetaSession();
  jest.resetAllMocks();
});

test('homepage renders the chat workspace with a composer and no duplicate chat list', () => {
  renderApp('/');
  expect(screen.getByPlaceholderText(/ask about your chart/i)).toBeInTheDocument();
  expect(screen.getByRole('region', { name: /conversation/i })).toBeInTheDocument();
  expect(screen.queryByRole('complementary', { name: /chat history/i })).not.toBeInTheDocument();
});

test('side panel lists recent chats with no persona marketplace', () => {
  const { saveConversations } = require('./betaSession');
  saveConversations([
    {
      id: 't1',
      astrologerId: 'rajiv',
      title: 'Career transition guidance',
      updated: 'Just now',
      messages: [
        { role: 'user', text: 'I am feeling stuck in my career.' },
        { role: 'bot', text: 'Steady progress phase.' },
      ],
    },
    {
      id: 't2',
      astrologerId: 'astro-chat',
      title: 'Marriage compatibility',
      updated: 'Yesterday',
      messages: [
        { role: 'user', text: 'How compatible am I with a Capricorn moon sign?' },
        { role: 'bot', text: 'Opposite-sign pairing.' },
      ],
    },
  ]);
  renderApp('/chat');
  const nav = openSidePanel();
  expect(within(nav).getByText('Career transition guidance')).toBeInTheDocument();
  expect(within(nav).getByText('Marriage compatibility')).toBeInTheDocument();
  // Legacy persona ids migrated to the single assistant; no Acharya remains.
  expect(within(nav).queryByText(/acharya/i)).not.toBeInTheDocument();
});

test('picking a recent chat in the side panel opens it in the workspace', () => {
  const { saveConversations } = require('./betaSession');
  saveConversations([
    {
      id: 't2',
      astrologerId: 'astro-chat',
      title: 'Marriage compatibility',
      updated: 'Yesterday',
      messages: [
        { role: 'bot', text: 'Namaste. Your chart is ready.' },
        { role: 'user', text: 'How compatible am I with a Capricorn moon sign?' },
        { role: 'bot', text: 'Opposite-sign pairing.' },
      ],
    },
  ]);
  renderApp('/chat');
  const nav = openSidePanel();
  fireEvent.click(within(nav).getByText('Marriage compatibility'));
  expect(within(conversation()).getByText('Astro Chat')).toBeInTheDocument();
  expect(
    within(conversation()).getByText(/how compatible am i with a capricorn moon sign/i)
  ).toBeInTheDocument();
});

test('a new chat defaults to the AI astrologer', () => {
  renderApp('/chat');
  const buttons = screen.getAllByRole('button', { name: /^new chat$/i });
  fireEvent.click(buttons[0]);
  expect(within(conversation()).getByText('Astro Chat')).toBeInTheDocument();
  expect(within(conversation()).queryByText(/book live session/i)).not.toBeInTheDocument();
});

test('subscription page shows the $5.00 USD wallet, not legacy unit counts', () => {
  renderApp('/subscription');
  expect(screen.getByText(/\$5\.00 \/ \$5\.00/)).toBeInTheDocument();
  expect(screen.queryByText(/~100/)).not.toBeInTheDocument();
});

test('side panel lists every destination and puts Services above Subscription', () => {
  renderApp('/');
  const nav = openSidePanel();
  const labels = [
    'Chat',
    'Memory',
    'Services',
    'Family Members',
    'Kundali Chart',
    'Subscription',
    'Support',
    'Settings',
  ];
  labels.forEach((label) => {
    expect(within(nav).getAllByRole('button', { name: label }).length).toBeGreaterThan(0);
  });
  // Dedicated Memory shortcut sits above Menu, plus Memory in Menu itself.
  expect(within(nav).getAllByRole('button', { name: /^memory$/i }).length).toBeGreaterThanOrEqual(2);

  const services = within(nav).getByRole('button', { name: 'Services' });
  const subscription = within(nav).getByRole('button', { name: 'Subscription' });
  const position = services.compareDocumentPosition(subscription);
  expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('the account block with a logout option sits at the bottom of the side panel', () => {
  renderApp('/');
  const nav = openSidePanel();
  expect(within(nav).getByText('Abhishek')).toBeInTheDocument();
  expect(within(nav).getByRole('button', { name: /log out/i })).toBeInTheDocument();
});

test('side panel is available on every page', () => {
  ['/services', '/family', '/kundali', '/subscription', '/support', '/reports', '/remedies', '/settings'].forEach((path) => {
    const { unmount } = renderApp(path);
    expect(screen.getByLabelText(/open navigation/i)).toBeInTheDocument();
    unmount();
  });
});

test('memory page is reachable from header spark and lists remembered details', () => {
  renderApp('/chat');
  fireEvent.click(screen.getByRole('button', { name: /open memory, \d+ remembered details/i }));
  expect(screen.getByRole('heading', { name: /^memory$/i })).toBeInTheDocument();
  expect(
    screen.getByText(/considering a steady skill-building path/i)
  ).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /what i shared/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /delete all memory/i })).toBeInTheDocument();
});

test('settings also links to Memory', () => {
  renderApp('/settings');
  fireEvent.click(screen.getByRole('button', { name: /^open memory$/i }));
  expect(screen.getByRole('heading', { name: /^memory$/i })).toBeInTheDocument();
});

test('side panel navigation moves to the services screen', () => {
  renderApp('/');
  const nav = openSidePanel();
  fireEvent.click(within(nav).getByRole('button', { name: 'Services' }));
  expect(screen.getByRole('heading', { name: /our services/i })).toBeInTheDocument();
});

test('kundali page back link returns to the chat home page', () => {
  renderApp('/kundali');
  fireEvent.click(screen.getByRole('button', { name: /back to home/i }));
  expect(screen.getByPlaceholderText(/ask about your chart/i)).toBeInTheDocument();
});

test('family page can start adding a member with a relation', () => {
  renderApp('/family');
  expect(screen.getByText(/\(You\)/i)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /add family member/i }));
  expect(screen.getByLabelText(/relation/i)).toBeInTheDocument();
  expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
});

test('family wizard keeps date/time pickers, place field, and Create chart enable', async () => {
  renderApp('/family');
  fireEvent.click(screen.getByRole('button', { name: /add family member/i }));
  fireEvent.change(screen.getByLabelText(/full name/i), {
    target: { value: 'Priya Sharma' },
  });
  fireEvent.click(screen.getByRole('button', { name: /^continue$/i }));

  const dateInput = screen.getByLabelText(/^date of birth$/i);
  const timeInput = screen.getByLabelText(/^time of birth$/i);
  const placeInput = screen.getByLabelText(/place of birth/i);
  expect(dateInput).toHaveAttribute('type', 'date');
  expect(timeInput).toHaveAttribute('type', 'time');
  // Leading icons still present (calendar + clock + place).
  expect(screen.getByTestId('CalendarMonthIcon')).toBeInTheDocument();
  expect(screen.getByTestId('ScheduleIcon')).toBeInTheDocument();
  expect(screen.getByTestId('PlaceIcon')).toBeInTheDocument();
  // Placeholder visible under a shrunk label (no overlap of unshrunk label).
  expect(placeInput.getAttribute('placeholder') || '').toMatch(/start typing a city/i);

  expect(screen.getByRole('button', { name: /create chart/i })).toBeDisabled();

  fireEvent.change(dateInput, { target: { value: '2026-11-25' } });
  fireEvent.change(timeInput, { target: { value: '12:30' } });
  fireEvent.change(placeInput, { target: { value: 'Delhi, India' } });

  await waitFor(
    () => {
      expect(screen.getByRole('button', { name: /create chart/i })).not.toBeDisabled();
    },
    { timeout: 10000 }
  );
}, 15000);

test('services open dedicated reports and remedies pages', () => {
  renderApp('/services');
  fireEvent.click(screen.getByText(/detailed reports/i));
  expect(screen.getByRole('heading', { name: /detailed reports/i })).toBeInTheDocument();
  expect(screen.getAllByRole('columnheader', { name: /prepared by/i }).length).toBeGreaterThan(0);
});

test('chat shows the honest demo-mode notice when the relay runs sandboxed', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ ok: true, provider: 'vedika', mode: 'sandbox' }),
    text: async () =>
      JSON.stringify({ ok: true, provider: 'vedika', mode: 'sandbox' }),
  }));
  try {
    renderApp('/chat');
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/demo mode/i);
    });
  } finally {
    global.fetch = originalFetch;
  }
});

test('chat composer exposes family context chips', () => {
  renderApp('/chat');
  // Seeded family names appear on a dedicated Family row near the composer.
  const familyRow = screen.getByLabelText(/family members/i);
  expect(within(familyRow).getByRole('button', { name: /ramesh sharma/i })).toBeInTheDocument();
});

test('chat seeds demo family chips when none are stored yet', () => {
  // Simulate a fresh device where the family key was never written.
  window.localStorage.removeItem(STORAGE_KEYS.family);
  renderApp('/chat');
  const familyRow = screen.getByLabelText(/family members/i);
  expect(within(familyRow).getByRole('button', { name: /ramesh sharma/i })).toBeInTheDocument();
  expect(within(familyRow).getByRole('button', { name: /sunita sharma/i })).toBeInTheDocument();
  expect(JSON.parse(window.localStorage.getItem(STORAGE_KEYS.family)).length).toBeGreaterThan(0);
});

test('unguarded routes redirect to splash when there is no invite', () => {
  clearBetaSession();
  renderApp('/chat');
  expect(screen.getByRole('button', { name: /get started/i })).toBeInTheDocument();
});

test('a valid invite code unlocks birth details', async () => {
  clearBetaSession();
  renderApp('/invite');
  fireEvent.change(screen.getByLabelText(/invite code/i), {
    target: { value: BETA_INVITE_CODE },
  });
  fireEvent.change(screen.getByLabelText(/email/i), {
    target: { value: 'tester@example.com' },
  });
  fireEvent.click(screen.getByRole('button', { name: /enter beta/i }));
  await waitFor(() => {
    expect(screen.getByRole('heading', { name: /your birth details/i })).toBeInTheDocument();
  });
});

test('returning users with a completed session land on chat from splash', () => {
  renderApp('/splash');
  expect(screen.getByPlaceholderText(/ask about your chart/i)).toBeInTheDocument();
});

test('chats persist across remounts', async () => {
  const { unmount } = renderApp('/chat');
  fireEvent.click(screen.getAllByRole('button', { name: /^new chat$/i })[0]);
  const input = screen.getByPlaceholderText(/ask about your chart/i);
  fireEvent.change(input, {
    target: { value: 'Career advice for a switch' },
  });
  fireEvent.submit(input.closest('form'));
  await waitFor(
    () => {
      expect(
        within(conversation()).getByText(/gradual progress rather than a sudden breakthrough/i)
      ).toBeInTheDocument();
    },
    { timeout: 10000 }
  );
  unmount();

  renderApp('/chat');
  // Active conversation persists in the workspace (no middle chat rail).
  expect(
    within(conversation()).getByText(/gradual progress rather than a sudden breakthrough/i)
  ).toBeInTheDocument();
  expect(
    within(conversation()).getAllByText(/career advice for a switch/i).length
  ).toBeGreaterThan(0);
}, 15000);

test('logout clears the invite and returns to splash', () => {
  const first = renderApp('/');
  const nav = openSidePanel();
  fireEvent.click(within(nav).getByRole('button', { name: /log out/i }));
  expect(screen.getByRole('button', { name: /get started/i })).toBeInTheDocument();
  expect(window.localStorage.getItem(STORAGE_KEYS.session)).toBeNull();
  first.unmount();

  renderApp('/chat');
  expect(screen.getByRole('button', { name: /get started/i })).toBeInTheDocument();
});

test('first-run onboarding reaches chat after creating a chart', async () => {
  const { setChartProvider, resetChartProvider } = require('./providers/chart');
  const vedikaChart = require('./lib/__fixtures__/vedikaChart.json');
  clearBetaSession();
  // Vedika-only: charts come from the Worker relay. Stub the provider with
  // the canonical fixture chart so the onboarding flow runs offline.
  setChartProvider({ id: 'test-stub', computeNatal: async () => vedikaChart });
  try {
    renderApp('/invite');

    fireEvent.change(screen.getByLabelText(/invite code/i), {
      target: { value: BETA_INVITE_CODE },
    });
    fireEvent.change(screen.getByLabelText(/email/i), {
      target: { value: 'first@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /enter beta/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/date of birth/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/date of birth/i), {
      target: { value: '1988-08-14' },
    });
    fireEvent.change(screen.getByLabelText(/time of birth/i), {
      target: { value: '12:45' },
    });
    fireEvent.change(screen.getByLabelText(/place of birth/i), {
      target: { value: 'Jaipur, Rajasthan, India' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create my chart/i }));

    expect(screen.getByText(/creating your/i)).toBeInTheDocument();

    await waitFor(
      () => {
        expect(screen.getByPlaceholderText(/ask about your chart/i)).toBeInTheDocument();
      },
      { timeout: 8000 }
    );
  } finally {
    resetChartProvider();
  }
});

test('settings page can switch language to Hindi', async () => {
  renderApp('/settings');
  expect(screen.getByRole('heading', { name: /settings/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'हिन्दी' }));
  await waitFor(() => {
    expect(screen.getByRole('heading', { name: 'सेटिंग्स' })).toBeInTheDocument();
  });
});

test(
  'removed admin routes fall through instead of rendering a page',
  () => {
    renderApp('/settings/llm');
    // Onboarded session: the catch-all redirect lands on the chat workspace.
    expect(screen.getByPlaceholderText(/ask about your chart/i)).toBeInTheDocument();
    cleanup();
    renderApp('/astrologers');
    expect(screen.getByPlaceholderText(/ask about your chart/i)).toBeInTheDocument();
  }
);

test('kundali page shows the North Indian diamond chart when a chart exists', () => {
  const vedikaChart = require('./lib/__fixtures__/vedikaChart.json');
  const { saveChart } = require('./betaSession');
  saveChart(vedikaChart);
  renderApp('/kundali');
  expect(screen.getByLabelText(/lagna kundali north indian chart/i)).toBeInTheDocument();
  expect(screen.getByText(/north indian whole-sign chart/i)).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /abhishek \(you\)/i })).toBeInTheDocument();
});

function inheritedMetric(proto, name, original) {
  if (original?.get) return (node) => original.get.call(node);
  const parent = Object.getPrototypeOf(proto);
  return (node) => {
    const value = parent ? Reflect.get(parent, name, node) : 0;
    return typeof value === 'number' ? value : 0;
  };
}

function installConversationPaneMetrics({ clientHeight = 240, scrollHeight = 960 } = {}) {
  const proto = HTMLElement.prototype;
  const originalClientHeight = Object.getOwnPropertyDescriptor(proto, 'clientHeight');
  const originalScrollHeight = Object.getOwnPropertyDescriptor(proto, 'scrollHeight');
  const readClientHeight = inheritedMetric(proto, 'clientHeight', originalClientHeight);
  const readScrollHeight = inheritedMetric(proto, 'scrollHeight', originalScrollHeight);
  const isPane = (node) => node?.classList?.contains('conversation__messages');

  Object.defineProperty(proto, 'clientHeight', {
    configurable: true,
    get() {
      if (isPane(this)) return clientHeight;
      return readClientHeight(this);
    },
  });
  Object.defineProperty(proto, 'scrollHeight', {
    configurable: true,
    get() {
      if (isPane(this)) return scrollHeight;
      return readScrollHeight(this);
    },
  });

  return () => {
    if (originalClientHeight) Object.defineProperty(proto, 'clientHeight', originalClientHeight);
    else delete proto.clientHeight;
    if (originalScrollHeight) Object.defineProperty(proto, 'scrollHeight', originalScrollHeight);
    else delete proto.scrollHeight;
  };
}

function seedScrollConversation(id, title, extraMessages) {
  const { saveConversations, saveActiveId } = require('./betaSession');
  saveConversations([
    {
      id,
      astrologerId: 'vedika',
      title,
      updated: 'Just now',
      messages: [
        { role: 'bot', text: 'Namaste. Your birth chart is ready.' },
        ...extraMessages,
      ],
    },
  ]);
  saveActiveId(id);
}

test('chat pins the conversation pane to the latest message after a send', async () => {
  seedScrollConversation('scroll-1', 'Long career thread', [
    { role: 'user', text: 'How is my career looking this year?' },
    { role: 'bot', text: 'Saturn asks for patient, structured work rather than a sudden leap.' },
  ]);
  const restoreMetrics = installConversationPaneMetrics();
  try {
    renderApp('/chat');
    const pane = conversation().querySelector('.conversation__messages');
    pane.scrollTop = 0;

    const input = screen.getByPlaceholderText(/ask about your chart/i);
    fireEvent.change(input, { target: { value: 'Should I change jobs in March?' } });
    fireEvent.submit(input.closest('form'));

    await waitFor(() => {
      expect(
        within(conversation()).getByText(/gradual progress rather than a sudden breakthrough/i)
      ).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(pane.scrollTop).toBe(pane.scrollHeight);
    });
  } finally {
    restoreMetrics();
  }
});

test('conversation pane metric stub keeps inherited sizes for other elements', () => {
  const elementProto = Element.prototype;
  const originalClientHeight = Object.getOwnPropertyDescriptor(elementProto, 'clientHeight');
  const originalScrollHeight = Object.getOwnPropertyDescriptor(elementProto, 'scrollHeight');
  Object.defineProperty(elementProto, 'clientHeight', {
    configurable: true,
    get() {
      return 48;
    },
  });
  Object.defineProperty(elementProto, 'scrollHeight', {
    configurable: true,
    get() {
      return 96;
    },
  });
  const restoreMetrics = installConversationPaneMetrics();
  try {
    const input = document.createElement('input');
    const pane = document.createElement('div');
    pane.className = 'conversation__messages';
    expect(input.clientHeight).toBe(48);
    expect(input.scrollHeight).toBe(96);
    expect(pane.clientHeight).toBe(240);
    expect(pane.scrollHeight).toBe(960);
  } finally {
    restoreMetrics();
    if (originalClientHeight) Object.defineProperty(elementProto, 'clientHeight', originalClientHeight);
    if (originalScrollHeight) Object.defineProperty(elementProto, 'scrollHeight', originalScrollHeight);
  }
});

test('chat does not yank the reader if they scroll up while an answer is arriving', async () => {
  seedScrollConversation('scroll-2', 'Relationship thread', [
    { role: 'user', text: 'What does my chart say about partnership?' },
    { role: 'bot', text: 'Venus in the seventh house favours honest conversation.' },
  ]);

  let releaseChat;
  const chatGate = new Promise((resolve) => {
    releaseChat = resolve;
  });
  const previousFetch = global.fetch;
  global.fetch = jest.fn(async (input, init) => {
    if (String(input).includes('/api/chat')) {
      await chatGate;
    }
    return previousFetch(input, init);
  });

  const restoreMetrics = installConversationPaneMetrics();
  try {
    renderApp('/chat');
    const pane = conversation().querySelector('.conversation__messages');
    await waitFor(() => {
      expect(pane.scrollTop).toBe(pane.scrollHeight);
    });

    const input = screen.getByPlaceholderText(/ask about your chart/i);
    fireEvent.change(input, { target: { value: 'Should I wait before deciding?' } });
    fireEvent.submit(input.closest('form'));

    await waitFor(() => {
      expect(within(conversation()).getByText(/should i wait before deciding/i)).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(pane.scrollTop).toBe(pane.scrollHeight);
    });

    pane.scrollTop = 0;
    fireEvent.scroll(pane);
    releaseChat();

    await waitFor(() => {
      expect(
        within(conversation()).getByText(/gradual progress rather than a sudden breakthrough/i)
      ).toBeInTheDocument();
    });
    expect(pane.scrollTop).toBe(0);
  } finally {
    releaseChat();
    global.fetch = previousFetch;
    restoreMetrics();
  }
});
test('settings asks before clearing all local data and then returns to onboarding', async () => {
  saveChart({ lagna: 'Mesha', source: 'test' });
  window.localStorage.setItem('kundali.beta.memoryFacts', JSON.stringify([{ id: 'm1', text: 'Prefers gradual career moves' }]));
  renderApp('/settings');

  fireEvent.click(screen.getByRole('button', { name: /clear all data/i }));
  expect(screen.getByRole('dialog', { name: /clear all data/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
  expect(screen.queryByRole('dialog', { name: /clear all data/i })).not.toBeInTheDocument();
  expect(getChart()).toEqual({ lagna: 'Mesha', source: 'test' });

  fireEvent.click(screen.getByRole('button', { name: /clear all data/i }));
  fireEvent.click(within(screen.getByRole('dialog', { name: /clear all data/i })).getByRole('button', { name: /clear all data/i }));
  await waitFor(
    () => {
      expect(screen.getByRole('button', { name: /get started/i })).toBeInTheDocument();
    },
    { timeout: 8000 }
  );
  await waitFor(() => {
    expect(window.localStorage.getItem(STORAGE_KEYS.chart)).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.session)).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.conversations)).toBeNull();
    expect(window.localStorage.getItem('kundali.beta.memoryFacts')).toBeNull();
  });
}, 30000);
test('chat header can download the open conversation as json', async () => {
  const { saveConversations, saveActiveId } = require('./betaSession');
  saveConversations([
    {
      id: 'export-1',
      astrologerId: 'astro-chat',
      title: 'Career thread',
      updated: 'Just now',
      messages: [
        { role: 'user', text: 'Should I change jobs this year?' },
        { role: 'bot', text: 'Saturn asks for patient work in the tenth house.' },
      ],
    },
  ]);
  saveActiveId('export-1');
  const blobs = [];
  const createObjectURL = jest.fn((blob) => {
    blobs.push(blob);
    return 'blob:chat-export';
  });
  const revokeObjectURL = jest.fn();
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    renderApp('/chat');
    fireEvent.click(screen.getByRole('button', { name: /download chat/i }));
    expect(click).toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalled();
    const payload = JSON.parse(await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsText(blobs[0]);
    }));
    expect(payload.chat.id).toBe('export-1');
    expect(payload.chat.title).toBe('Career thread');
    expect(payload.chat.messages).toEqual([
      { role: 'user', text: 'Should I change jobs this year?' },
      { role: 'bot', text: 'Saturn asks for patient work in the tenth house.' },
    ]);
    expect(click.mock.instances[0].download).toBe('career-thread.json');
  } finally {
    click.mockRestore();
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
}, 15000);
