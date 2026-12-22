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

/**
 * Inline markdown: `code`, [links](https://…), **bold**, *italic*.
 * Unclosed markers and raw HTML stay literal text.
 */
export function parseInline(source) {
  const text = String(source || '');
  const nodes = [];
  let i = 0;

  while (i < text.length) {
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end !== -1) {
        nodes.push(<code key={`c-${i}`}>{text.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }

    if (text[i] === '[') {
      const close = text.indexOf(']', i + 1);
      if (close !== -1 && text[close + 1] === '(') {
        const end = text.indexOf(')', close + 2);
        if (end !== -1) {
          const label = text.slice(i + 1, close);
          const href = safeHref(text.slice(close + 2, end));
          if (href) {
            nodes.push(
              <a key={`a-${i}`} href={href} target="_blank" rel="noreferrer noopener">
                {parseInline(label)}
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

    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const mark = text.slice(i, i + 2);
      const end = text.indexOf(mark, i + 2);
      if (end !== -1) {
        nodes.push(<strong key={`b-${i}`}>{parseInline(text.slice(i + 2, end))}</strong>);
        i = end + 2;
        continue;
      }
    }

    if ((text[i] === '*' || text[i] === '_') && text[i + 1] !== text[i]) {
      const mark = text[i];
      const end = text.indexOf(mark, i + 1);
      if (end !== -1 && text[end + 1] !== mark) {
        nodes.push(<em key={`i-${i}`}>{parseInline(text.slice(i + 1, end))}</em>);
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
    children.push(...parseInline(line));
  });
  return <p key={key}>{children}</p>;
}

function listItemText(line) {
  return line.replace(/^\s*(?:[-*]|\d+\.)\s+/, '');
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
      const key = `${pieceIndex}-${chunkIndex}`;

      const heading = /^(#{1,3})\s+(.+)$/.exec(lines[0]);
      if (heading && lines.length === 1) {
        const Tag = `h${heading[1].length}`;
        blocks.push(<Tag key={key}>{parseInline(heading[2])}</Tag>);
        return;
      }

      if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
        blocks.push(
          <ul key={key}>
            {lines.map((line, index) => (
              <li key={index}>{parseInline(listItemText(line))}</li>
            ))}
          </ul>
        );
        return;
      }

      if (lines.every((line) => /^\s*\d+\.\s+/.test(line))) {
        blocks.push(
          <ol key={key}>
            {lines.map((line, index) => (
              <li key={index}>{parseInline(listItemText(line))}</li>
            ))}
          </ol>
        );
        return;
      }

      blocks.push(renderParagraph(lines, key));
    });
  });

  return blocks;
}

function ChatMarkdown({ text }) {
  return <div className="chat-md">{renderBlocks(text)}</div>;
}

export default ChatMarkdown;
