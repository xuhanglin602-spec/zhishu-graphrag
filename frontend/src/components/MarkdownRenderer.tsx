import React from 'react';

interface MarkdownRendererProps {
  content: string;
  inverted?: boolean;
  className?: string;
}

/**
 * Zero-dependency, XSS-safe Markdown renderer for grounded GraphRAG responses.
 * Renders headings, blockquotes, lists, bold/italic, inline code, and [n] citation chips.
 */
function renderInline(text: string, inverted: boolean): React.ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[\d+\])/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      parts.push(
        <strong key={key++} className={inverted ? 'font-bold text-white' : 'font-semibold text-slate-900'}>
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      const inner = raw.slice(1, -1);
      if (/^\[\d+\]$/.test(inner)) {
        parts.push(
          <span
            key={key++}
            className={
              inverted
                ? 'mx-0.5 inline-flex items-center rounded bg-white/20 px-1.5 py-0.2 font-mono text-[11px] font-semibold text-white'
                : 'mx-0.5 inline-flex items-center rounded bg-blue-50 px-1.5 py-0.2 font-mono text-[11px] font-semibold text-blue-700 ring-1 ring-blue-200/80'
            }
          >
            {inner}
          </span>
        );
      } else {
        parts.push(
          <code
            key={key++}
            className={
              inverted
                ? 'rounded bg-white/15 px-1.5 py-0.5 font-mono text-[12px] text-white'
                : 'rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] text-slate-800'
            }
          >
            {inner}
          </code>
        );
      }
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      parts.push(
        <em key={key++} className={inverted ? 'italic text-white/95' : 'italic text-blue-700'}>
          {raw.slice(1, -1)}
        </em>
      );
    } else if (/^\[\d+\]$/.test(raw)) {
      parts.push(
        <span
          key={key++}
          className={
            inverted
              ? 'mx-0.5 inline-flex items-center rounded bg-white/20 px-1.5 py-0.2 font-mono text-[11px] font-semibold text-white'
              : 'mx-0.5 inline-flex items-center rounded bg-blue-50 px-1.5 py-0.2 font-mono text-[11px] font-semibold text-blue-700 ring-1 ring-blue-200/80'
          }
        >
          {raw}
        </span>
      );
    } else {
      parts.push(raw);
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  inverted = false,
  className = '',
}) => {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];
  let orderedItems: React.ReactNode[] = [];
  let blockKey = 0;

  const flushLists = () => {
    if (listItems.length > 0) {
      blocks.push(
        <ul key={blockKey++} className="my-1.5 list-disc space-y-1 pl-5">
          {listItems}
        </ul>
      );
      listItems = [];
    }
    if (orderedItems.length > 0) {
      blocks.push(
        <ol key={blockKey++} className="my-1.5 list-decimal space-y-1 pl-5">
          {orderedItems}
        </ol>
      );
      orderedItems = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushLists();
      continue;
    }

    if (line.startsWith('### ')) {
      flushLists();
      blocks.push(
        <h3
          key={blockKey++}
          className={`mt-2 mb-1.5 text-sm font-bold ${inverted ? 'text-white' : 'text-slate-900'}`}
        >
          {renderInline(line.slice(4), inverted)}
        </h3>
      );
    } else if (line.startsWith('## ')) {
      flushLists();
      blocks.push(
        <h2
          key={blockKey++}
          className={`mt-2.5 mb-1.5 text-base font-bold ${inverted ? 'text-white' : 'text-slate-900'}`}
        >
          {renderInline(line.slice(3), inverted)}
        </h2>
      );
    } else if (line.startsWith('> ')) {
      flushLists();
      blocks.push(
        <blockquote
          key={blockKey++}
          className={
            inverted
              ? 'my-1.5 border-l-2 border-white/50 bg-white/10 px-3 py-1.5 text-xs text-white/95'
              : 'my-1.5 rounded-r-lg border-l-3 border-blue-400 bg-blue-50/60 px-3 py-1.5 text-xs text-slate-700'
          }
        >
          {renderInline(line.slice(2), inverted)}
        </blockquote>
      );
    } else if (/^[-*]\s+/.test(line)) {
      if (orderedItems.length > 0) flushLists();
      listItems.push(<li key={listItems.length}>{renderInline(line.replace(/^[-*]\s+/, ''), inverted)}</li>);
    } else if (/^\d+\.\s+/.test(line)) {
      if (listItems.length > 0) flushLists();
      orderedItems.push(
        <li key={orderedItems.length}>{renderInline(line.replace(/^\d+\.\s+/, ''), inverted)}</li>
      );
    } else {
      flushLists();
      blocks.push(
        <p key={blockKey++} className="my-1 leading-relaxed">
          {renderInline(line, inverted)}
        </p>
      );
    }
  }
  flushLists();

  return <div className={`space-y-0.5 text-sm ${inverted ? 'text-white' : 'text-slate-800'} ${className}`}>{blocks}</div>;
};
