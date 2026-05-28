// Tiny inline markdown renderer for ousia.sh.
// Handles the subset Agent 1 produces: # / ## / ### headings, **bold**, `code`,
// bullet lists, ordered lists, and paragraphs. No deps so we don't have to
// rebuild node_modules mid-hackathon.

import { Fragment, type ReactNode } from "react";

export function MD({ children }: { children: string }) {
  return <div className="md">{renderBlocks(children || "")}</div>;
}

function renderBlocks(text: string): ReactNode {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines.
    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings.
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1].length;
      const Tag = (`h${Math.min(level + 1, 6)}` as unknown) as keyof JSX.IntrinsicElements;
      blocks.push(<Tag key={key++}>{renderInline(h[2])}</Tag>);
      i++;
      continue;
    }

    // Unordered list — consume contiguous bullet lines.
    if (/^\s*[-•*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*[-•*]\s+/.test(lines[i])) {
        items.push(
          <li key={key++}>{renderInline(lines[i].replace(/^\s*[-•*]\s+/, ""))}</li>,
        );
        i++;
      }
      blocks.push(<ul key={key++}>{items}</ul>);
      continue;
    }

    // Ordered list.
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(
          <li key={key++}>{renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>,
        );
        i++;
      }
      blocks.push(<ol key={key++}>{items}</ol>);
      continue;
    }

    // Paragraph — consume non-blank, non-special lines.
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*[-•*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      para.push(lines[i]);
      i++;
    }
    blocks.push(<p key={key++}>{renderInline(para.join(" "))}</p>);
  }

  return blocks;
}

function renderInline(text: string): ReactNode {
  // Tokenize: **bold**, *italic*, `code`. Order matters — code first so its
  // contents are not re-processed.
  const parts: ReactNode[] = [];
  let rest = text;
  let key = 0;

  const patterns: { re: RegExp; render: (m: RegExpExecArray) => ReactNode }[] = [
    { re: /`([^`]+)`/, render: (m) => <code key={key++}>{m[1]}</code> },
    { re: /\*\*([^*]+)\*\*/, render: (m) => <strong key={key++}>{m[1]}</strong> },
    { re: /(?<!\*)\*([^*]+)\*(?!\*)/, render: (m) => <em key={key++}>{m[1]}</em> },
  ];

  while (rest) {
    let earliest: { idx: number; match: RegExpExecArray; render: (m: RegExpExecArray) => ReactNode } | null = null;
    for (const p of patterns) {
      const m = p.re.exec(rest);
      if (m && (!earliest || m.index < earliest.idx)) {
        earliest = { idx: m.index, match: m, render: p.render };
      }
    }
    if (!earliest) {
      parts.push(<Fragment key={key++}>{rest}</Fragment>);
      break;
    }
    if (earliest.idx > 0) {
      parts.push(<Fragment key={key++}>{rest.slice(0, earliest.idx)}</Fragment>);
    }
    parts.push(earliest.render(earliest.match));
    rest = rest.slice(earliest.idx + earliest.match[0].length);
  }
  return parts;
}
