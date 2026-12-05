import { Fragment, type ReactNode } from "react";

/** Minimal renderer for SRD spell markdown (paragraphs, bullets, **bold**, *italic*). The heading/meta lines are skipped. */
export function SpellText({ markdown, renderPlain }: { markdown: string; renderPlain?: (s: string) => ReactNode }) {
  const lines = markdown.split("\n");
  // drop "### Name", "*Level…" and "**Casting Time:**…" meta lines (shown separately)
  const body: string[] = [];
  let pastMeta = false;
  for (const l of lines) {
    if (!pastMeta && (l.startsWith("#") || /^\*[^*].*\*$/.test(l.trim()) || /^\*\*(Casting Time|Range|Components|Duration):\*\*/.test(l) || !l.trim())) continue;
    pastMeta = true;
    body.push(l);
  }
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={`u${blocks.length}`}>{list.map((x, i) => <li key={i}>{inline(x, renderPlain)}</li>)}</ul>);
    list = [];
  };
  for (const l of body) {
    if (/^\s*[-•]\s+/.test(l)) {
      list.push(l.replace(/^\s*[-•]\s+/, ""));
      continue;
    }
    flush();
    if (l.trim()) blocks.push(<p key={`p${blocks.length}`}>{inline(l, renderPlain)}</p>);
  }
  flush();
  return <div className="sb-text">{blocks}</div>;
}

function inline(s: string, renderPlain?: (s: string) => ReactNode): ReactNode {
  const parts = s.split(/(\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*)/g);
  const wrap = (text: string, key: number) => (renderPlain && text ? <Fragment key={key}>{renderPlain(text)}</Fragment> : <Fragment key={key}>{text}</Fragment>);
  return parts.map((p, i) => {
    if (/^\*\*\*.+\*\*\*$/.test(p)) return <strong key={i}><em>{renderPlain ? renderPlain(p.slice(3, -3)) : p.slice(3, -3)}</em></strong>;
    if (/^\*\*.+\*\*$/.test(p)) return <strong key={i}>{renderPlain ? renderPlain(p.slice(2, -2)) : p.slice(2, -2)}</strong>;
    if (/^\*.+\*$/.test(p)) return <em key={i}>{renderPlain ? renderPlain(p.slice(1, -1)) : p.slice(1, -1)}</em>;
    return wrap(p, i);
  });
}
