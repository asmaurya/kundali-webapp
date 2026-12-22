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
