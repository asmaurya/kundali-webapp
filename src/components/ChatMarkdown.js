import React from 'react';

const SAFE_HREF = /^https?:\/\//i;

function safeHref(url) {
  const href = String(url || '').trim();
  return SAFE_HREF.test(href) ? href : null;
}

function pushText(nodes, text) {
  if (!text) return;
  const last = nodes[nodes.length - 1];
  if (typeof last === 'string') nodes[nodes.length - 1] = last + text;
  else nodes.push(text);
}

function isWordChar(ch) {
  return Boolean(ch) && /[A-Za-z0-9]/.test(ch);
}

/** Underscore emphasis only when the marker is not inside a word. */
function underscoreCanOpen(text, index, length) {
  const before = text[index - 1];
  const after = text[index + length];
  return !isWordChar(before) && Boolean(after) && !/\s/.test(after);
}

function underscoreCanClose(text, index, length) {
  const before = text[index - 1];
  const after = text[index + length];
  return Boolean(before) && !/\s/.test(before) && !isWordChar(after);
}

function findLinkEnd(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findLabelClose(text, openIndex) {
  let depth = 0;
  for (let i = openIndex + 1; i < text.length; i += 1) {
    if (text[i] === '[') depth += 1;
    else if (text[i] === ']') {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return -1;
}

function linkDestination(raw) {
  const value = String(raw || '').trim();
  const match = /^(https?:\/\/[^\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?$/i.exec(value);
  return match ? match[1] : value;
}

function findCloser(text, mark, from, canClose) {
  let end = text.indexOf(mark, from);
  while (end !== -1) {
    if (!canClose || canClose(end)) return end;
    end = text.indexOf(mark, end + 1);
  }
  return -1;
}

/**
 * Inline markdown: `code`, [links](https://…), **bold**, *italic*.
 * Unclosed markers and raw HTML stay literal text.
 */
export function parseInline(source, keyPrefix = '') {
  const text = String(source || '');
  const nodes = [];
  let i = 0;

  while (i < text.length) {
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        nodes.push(<code key={`${keyPrefix}c-${i}`}>{text.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }

    if (text[i] === '[') {
      const close = findLabelClose(text, i);
      if (close !== -1 && text[close + 1] === '(') {
        const end = findLinkEnd(text, close + 1);
        if (end !== -1) {
          const label = text.slice(i + 1, close);
          const href = safeHref(linkDestination(text.slice(close + 2, end)));
          if (href) {
            nodes.push(
              <a key={`${keyPrefix}a-${i}`} href={href} target="_blank" rel="noreferrer noopener">
                {parseInline(label, `${keyPrefix}a-${i}-`)}
              </a>
            );
          } else {
            pushText(nodes, text.slice(i, end + 1));
          }
          i = end + 1;
          continue;
        }
      }
    }

    if (text.startsWith('***', i) || (text.startsWith('___', i) && underscoreCanOpen(text, i, 3))) {
      const mark = text.slice(i, i + 3);
      const end = findCloser(
        text,
        mark,
        i + 3,
        mark === '___' ? (index) => underscoreCanClose(text, index, 3) : null
      );
      if (end !== -1) {
        nodes.push(
          <strong key={`${keyPrefix}b-${i}`}>
            <em>{parseInline(text.slice(i + 3, end), `${keyPrefix}b-${i}-`)}</em>
          </strong>
        );
        i = end + 3;
        continue;
      }
    }

    if (text.startsWith('**', i) || (text.startsWith('__', i) && underscoreCanOpen(text, i, 2))) {
      const mark = text.slice(i, i + 2);
      const end = findCloser(
        text,
        mark,
        i + 2,
        mark === '__' ? (index) => underscoreCanClose(text, index, 2) : null
      );
      if (end !== -1) {
        nodes.push(
          <strong key={`${keyPrefix}b-${i}`}>{parseInline(text.slice(i + 2, end), `${keyPrefix}b-${i}-`)}</strong>
        );
        i = end + 2;
        continue;
      }
    }

    if (text[i] === '*' && text[i + 1] !== '*' && text[i + 1] && !/\s/.test(text[i + 1])) {
      const end = findCloser(
        text,
        '*',
        i + 1,
        (index) => text[index + 1] !== '*' && text[index - 1] !== '*' && !/\s/.test(text[index - 1] || '')
      );
      if (end !== -1) {
        nodes.push(
          <em key={`${keyPrefix}i-${i}`}>{parseInline(text.slice(i + 1, end), `${keyPrefix}i-${i}-`)}</em>
        );
        i = end + 1;
        continue;
      }
    }

    if (text[i] === '_' && text[i + 1] !== '_' && underscoreCanOpen(text, i, 1)) {
      const end = findCloser(
        text,
        '_',
        i + 1,
        (index) => text[index + 1] !== '_' && underscoreCanClose(text, index, 1)
      );
      if (end !== -1) {
        nodes.push(
          <em key={`${keyPrefix}i-${i}`}>{parseInline(text.slice(i + 1, end), `${keyPrefix}i-${i}-`)}</em>
        );
        i = end + 1;
        continue;
      }
    }

    pushText(nodes, text[i]);
    i += 1;
  }

  return nodes;
}

function renderParagraph(lines, key) {
  const children = [];
  lines.forEach((line, index) => {
    if (index > 0) children.push(<br key={`br-${key}-${index}`} />);
    children.push(...parseInline(line, `${key}-${index}-`));
  });
  return <p key={key}>{children}</p>;
}

function listItemText(line) {
  return line.replace(/^\s*(?:[-*]|\d+\.)\s+/, '');
}

function isBullet(line) {
  return /^\s*[-*]\s+/.test(line);
}

function isOrdered(line) {
  return /^\s*\d+\.\s+/.test(line);
}

function headingMatch(line) {
  return /^(#{1,3})\s+(.+)$/.exec(line);
}

function renderChunk(lines, keyPrefix, blocks) {
  let index = 0;
  let block = 0;
  const nextKey = () => `${keyPrefix}-${block++}`;

  while (index < lines.length) {
    const heading = headingMatch(lines[index]);
    if (heading) {
      const Tag = `h${heading[1].length}`;
      const key = nextKey();
      blocks.push(<Tag key={key}>{parseInline(heading[2], `${key}-`)}</Tag>);
      index += 1;
      continue;
    }

    if (isBullet(lines[index])) {
      const items = [];
      while (index < lines.length && isBullet(lines[index])) {
        items.push(lines[index]);
        index += 1;
      }
      const key = nextKey();
      blocks.push(
        <ul key={key}>
          {items.map((line, itemIndex) => (
            <li key={itemIndex}>{parseInline(listItemText(line), `${key}-${itemIndex}-`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (isOrdered(lines[index])) {
      const items = [];
      while (index < lines.length && isOrdered(lines[index])) {
        items.push(lines[index]);
        index += 1;
      }
      const key = nextKey();
      blocks.push(
        <ol key={key}>
          {items.map((line, itemIndex) => (
            <li key={itemIndex}>{parseInline(listItemText(line), `${key}-${itemIndex}-`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    const paragraph = [];
    while (
      index < lines.length &&
      !headingMatch(lines[index]) &&
      !isBullet(lines[index]) &&
      !isOrdered(lines[index])
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(renderParagraph(paragraph, nextKey()));
  }
}

function renderBlocks(source) {
  const text = String(source || '').replace(/\r\n/g, '\n');
  const blocks = [];
  const fence = /```[^\n]*\n([\s\S]*?)```/g;
  let cursor = 0;
  let match = fence.exec(text);
  const pieces = [];
  while (match) {
    if (match.index > cursor) pieces.push({ type: 'text', value: text.slice(cursor, match.index) });
    pieces.push({ type: 'code', value: match[1].replace(/\n$/, '') });
    cursor = match.index + match[0].length;
    match = fence.exec(text);
  }
  if (cursor < text.length) pieces.push({ type: 'text', value: text.slice(cursor) });

  pieces.forEach((piece, pieceIndex) => {
    if (piece.type === 'code') {
      blocks.push(
        <pre key={`pre-${pieceIndex}`}>
          <code>{piece.value}</code>
        </pre>
      );
      return;
    }

    const chunks = piece.value.split(/\n{2,}/);
    chunks.forEach((chunk, chunkIndex) => {
      const lines = chunk.split('\n').filter((line, index, all) => {
        if (line.trim()) return true;
        return index > 0 && index < all.length - 1;
      });
      if (!lines.length) return;
      renderChunk(lines, `${pieceIndex}-${chunkIndex}`, blocks);
    });
  });

  return blocks;
}

function ChatMarkdown({ text }) {
  return <div className="chat-md">{renderBlocks(text)}</div>;
}

export default ChatMarkdown;
