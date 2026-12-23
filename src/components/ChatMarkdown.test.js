import React from 'react';
import { render, screen } from '@testing-library/react';
import ChatMarkdown from './ChatMarkdown';

test('renders bold, italic, and a line break from chat markdown', () => {
  render(
    <ChatMarkdown text={'Saturn asks for **patient** work.\nVenus favours *honest* talk.'} />
  );
  expect(screen.getByText('patient').tagName).toBe('STRONG');
  expect(screen.getByText('honest').tagName).toBe('EM');
  expect(screen.getByText(/Saturn asks for/i).textContent).toContain('patient');
  expect(document.querySelector('.chat-md br')).toBeTruthy();
  expect(screen.queryByText(/\*\*patient\*\*/)).not.toBeInTheDocument();
});

test('renders headings and lists', () => {
  render(
    <ChatMarkdown
      text={'## Career\n\n- Tenth house\n- Saturn period\n\n1. Wait\n2. Prepare'}
    />
  );
  expect(screen.getByRole('heading', { name: /career/i })).toBeInTheDocument();
  expect(screen.getByText('Tenth house').closest('li')).toBeTruthy();
  expect(screen.getByText('Wait').closest('ol')).toBeTruthy();
});

test('keeps raw html and javascript links as plain text', () => {
  render(
    <ChatMarkdown text={'See <script>alert(1)</script> and [chart](javascript:alert(1))'} />
  );
  expect(document.querySelector('script')).toBeNull();
  expect(screen.queryByRole('link')).not.toBeInTheDocument();
  expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeInTheDocument();
  expect(screen.getByText(/javascript:alert\(1\)/)).toBeInTheDocument();
});

test('renders a safe https link and inline code', () => {
  render(
    <ChatMarkdown text={'Read [the note](https://example.com/note) about `Shani`.'} />
  );
  const link = screen.getByRole('link', { name: /the note/i });
  expect(link).toHaveAttribute('href', 'https://example.com/note');
  expect(link).toHaveAttribute('rel', 'noreferrer noopener');
  expect(screen.getByText('Shani').tagName).toBe('CODE');
});

test('leaves underscores inside words as plain text', () => {
  render(<ChatMarkdown text={'Use snake_case_name for the field, and _honest_ talk.'} />);
  expect(screen.getByText(/snake_case_name/)).toBeInTheDocument();
  expect(screen.queryByText('case')).not.toBeInTheDocument();
  expect(document.querySelector('.chat-md em')).toHaveTextContent('honest');
});

test('keeps a link whose address contains parentheses', () => {
  render(
    <ChatMarkdown text={'See [Ref](https://en.wikipedia.org/wiki/Foo_(bar)) for the note.'} />
  );
  const link = screen.getByRole('link', { name: /ref/i });
  expect(link).toHaveAttribute('href', 'https://en.wikipedia.org/wiki/Foo_(bar)');
  expect(screen.queryByText(/\[Ref\]/)).not.toBeInTheDocument();
});

test('renders a heading even when the next line is body text', () => {
  render(<ChatMarkdown text={'## Career\nPlan carefully'} />);
  expect(screen.getByRole('heading', { name: /career/i })).toBeInTheDocument();
  expect(screen.getByText('Plan carefully').closest('p')).toBeTruthy();
  expect(screen.queryByText(/## Career/)).not.toBeInTheDocument();
});

test('does not reuse inline keys across lines of one paragraph', () => {
  const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
  let warnings = '';
  try {
    render(<ChatMarkdown text={'`a` one\n`b` two'} />);
    warnings = spy.mock.calls.map((call) => call.join(' ')).join('\n');
  } finally {
    spy.mockRestore();
  }
  expect(warnings).not.toMatch(/same key/i);
  expect(screen.getByText('a').tagName).toBe('CODE');
  expect(screen.getByText('b').tagName).toBe('CODE');
});

test('renders triple-asterisk text as bold italic', () => {
  render(<ChatMarkdown text={'Keep ***patient*** work.'} />);
  const em = screen.getByText('patient');
  expect(em.tagName).toBe('EM');
  expect(em.closest('strong')).toBeTruthy();
  expect(screen.queryByText(/\*/)).not.toBeInTheDocument();
});

test('leaves spaced asterisks in arithmetic as plain text', () => {
  render(<ChatMarkdown text={'2 * 3 = 6 and 4 * 5 = 20'} />);
  expect(screen.getByText('2 * 3 = 6 and 4 * 5 = 20')).toBeInTheDocument();
  expect(document.querySelector('.chat-md em')).toBeNull();
});

test('drops a quoted link title from the address', () => {
  render(<ChatMarkdown text={'Open [site](https://example.com "Home").'} />);
  expect(screen.getByRole('link', { name: /site/i })).toHaveAttribute('href', 'https://example.com');
});

test('renders a link whose label contains brackets', () => {
  render(<ChatMarkdown text={'Read [see [docs]](https://example.com/docs).'} />);
  const link = screen.getByRole('link', { name: /see \[docs\]/i });
  expect(link).toHaveAttribute('href', 'https://example.com/docs');
});

test('closes underscore italic around an inner underscore', () => {
  render(<ChatMarkdown text={'Use _file_name_ in the note.'} />);
  expect(screen.getByText('file_name').tagName).toBe('EM');
  expect(screen.queryByText(/_file_name_/)).not.toBeInTheDocument();
});

test('closes asterisk italic after an earlier asterisk that cannot close', () => {
  render(<ChatMarkdown text={'Keep *a * b* in the note.'} />);
  expect(screen.getByText('a * b').tagName).toBe('EM');
  expect(screen.queryByText(/\*a \* b\*/)).not.toBeInTheDocument();
});
