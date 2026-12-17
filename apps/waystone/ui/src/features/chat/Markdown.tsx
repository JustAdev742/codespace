// Rendering of model and document text. Everything here treats the text as untrusted:
// Markdown only, raw HTML is never interpreted, images are never fetched, links leave the
// app explicitly, and code is highlighted without injecting markup.

import { Children, createContext, isValidElement, memo, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ExternalLink, ImageOff } from 'lucide-react';
import { CopyButton } from '../../components/ui';
import { highlight, languageLabel } from './highlight';
import { hasMath, prepareMath } from './math';

// ---- a small remark transform: citations and line breaks ----

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

const CITE_PREFIX = '#wsrc-';
const SKIP = new Set(['link', 'linkReference', 'code', 'inlineCode', 'definition', 'math', 'inlineMath', 'html']);

function splitCitations(text: string, max: number): MdNode[] | null {
  const pattern = /\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\]/g;
  const out: MdNode[] = [];
  let last = 0;
  let found = false;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const numbers = match[1]!.split(/[,;]/).map((part) => Number(part.trim()));
    if (!numbers.every((n) => n >= 1 && n <= max)) continue;
    found = true;
    if (match.index > last) out.push({ type: 'text', value: text.slice(last, match.index) });
    numbers.forEach((n) => out.push({ type: 'link', url: `${CITE_PREFIX}${n}`, children: [{ type: 'text', value: String(n) }] }));
    last = match.index + match[0].length;
  }
  if (!found) return null;
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}

function transform(node: MdNode, max: number): void {
  if (!node.children) return;
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === 'html' && /^<br\s*\/?>$/i.test((child.value ?? '').trim())) {
      // Models write <br> inside table cells; a line break is all it means.
      next.push({ type: 'break' });
      continue;
    }
    if (child.type === 'text' && max > 0 && child.value) {
      const parts = splitCitations(child.value, max);
      if (parts) {
        next.push(...parts);
        continue;
      }
    }
    if (!SKIP.has(child.type)) transform(child, max);
    next.push(child);
  }
  node.children = next;
}

/** `[2]` becomes a reference to source 2 when the answer has that many sources. */
function remarkWaystone(options: { citations: number }) {
  return (tree: MdNode) => transform(tree, options.citations);
}

// ---- maths: loaded only when an answer contains some ----

type Plugin = NonNullable<React.ComponentProps<typeof ReactMarkdown>['remarkPlugins']>[number];
let mathPlugins: { remark: Plugin; rehype: Plugin } | null = null;
let mathLoading: Promise<void> | null = null;

function loadMath(): Promise<void> {
  mathLoading ??= Promise.all([import('remark-math'), import('rehype-katex'), import('katex/dist/katex.min.css')]).then(([remark, rehype]) => {
    mathPlugins = { remark: remark.default as Plugin, rehype: [rehype.default, { throwOnError: false, strict: 'ignore', trust: false }] as Plugin };
  });
  return mathLoading;
}

// ---- elements ----

const CiteContext = createContext<((n: number) => void) | null>(null);

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

export const CodeBlock = memo(function CodeBlock({ code, lang, label }: { code: string; lang: string | null; label?: string }) {
  const body = useMemo(() => highlight(code, lang), [code, lang]);
  const name = label ?? languageLabel(lang);
  return (
    <figure className="codeblock">
      <figcaption className="codeblock__head">
        <span className="codeblock__lang">{name}</span>
        <CopyButton text={code} label="Copy code" withText />
      </figcaption>
      <pre className="codeblock__pre" tabIndex={0} aria-label={`${name} code`}>
        <code className="hljs">{body}</code>
      </pre>
    </figure>
  );
});

function Cite({ n }: { n: number }) {
  const onCite = useContext(CiteContext);
  if (!onCite) return <sup className="cite cite--static">{n}</sup>;
  return (
    <button type="button" className="cite" onClick={() => onCite(n)} aria-label={`Source ${n}: show it`} title={`Source ${n}`}>
      {n}
    </button>
  );
}

const COMPONENTS: Components = {
  a({ href, children }) {
    if (href?.startsWith(CITE_PREFIX)) {
      const n = Number(href.slice(CITE_PREFIX.length));
      if (Number.isInteger(n) && n > 0) return <Cite n={n} />;
    }
    if (href && /^(https?:|mailto:)/i.test(href)) {
      return (
        <a className="md-ext" href={href} target="_blank" rel="noopener noreferrer" title={`${href}\nOpens in your browser, outside Waystone.`}>
          {children}
          <ExternalLink className="md-ext__icon" aria-hidden />
          <span className="sr-only"> (external link)</span>
        </a>
      );
    }
    if (href?.startsWith('#')) return <a href={href}>{children}</a>;
    // Relative links and unknown schemes mean nothing here; show the text without a link.
    return <span>{children}</span>;
  },
  img({ alt, src }) {
    return (
      <span className="md-noimg" title={typeof src === 'string' ? src : undefined}>
        <ImageOff className="icon icon--sm" aria-hidden />
        Image not shown{alt ? `: ${alt}` : ''}. Waystone does not load pictures from the network.
      </span>
    );
  },
  pre({ children }) {
    const child = Children.toArray(children)[0];
    if (isValidElement<{ className?: string; children?: ReactNode }>(child)) {
      const lang = /language-([^\s]+)/.exec(child.props.className ?? '')?.[1] ?? null;
      return <CodeBlock code={textOf(child.props.children).replace(/\n$/, '')} lang={lang} />;
    }
    return <pre>{children}</pre>;
  },
  table({ children }) {
    return (
      <div className="md-table" role="region" aria-label="Table" tabIndex={0}>
        <table>{children}</table>
      </div>
    );
  },
  // An answer sits under the page's own headings, so its headings start two levels down.
  h1: ({ children }) => <h3>{children}</h3>,
  h2: ({ children }) => <h4>{children}</h4>,
  h3: ({ children }) => <h5>{children}</h5>,
  h4: ({ children }) => <h6>{children}</h6>,
  h5: ({ children }) => <h6>{children}</h6>,
  input({ checked, type }) {
    if (type !== 'checkbox') return null;
    return <input type="checkbox" checked={!!checked} disabled readOnly aria-label={checked ? 'Done' : 'Not done'} />;
  },
};

export interface MarkdownProps {
  text: string;
  /** How many numbered sources this answer was given: `[n]` up to this number is a citation. */
  citations?: number;
  onCite?: (n: number) => void;
  className?: string;
}

export const Markdown = memo(function Markdown({ text, citations = 0, onCite, className }: MarkdownProps) {
  const needsMath = hasMath(text);
  const [mathReady, setMathReady] = useState(mathPlugins !== null);
  useEffect(() => {
    if (!needsMath || mathReady) return;
    let alive = true;
    void loadMath().then(
      () => alive && setMathReady(true),
      () => undefined, // the formula stays as written
    );
    return () => {
      alive = false;
    };
  }, [needsMath, mathReady]);

  const useMath = needsMath && mathReady && mathPlugins !== null;
  const source = useMemo(() => (needsMath ? prepareMath(text) : text), [text, needsMath]);
  const remarkPlugins = useMemo(() => {
    const list: Plugin[] = [remarkGfm, [remarkWaystone, { citations }] as Plugin];
    if (useMath) list.push(mathPlugins!.remark);
    return list;
  }, [citations, useMath]);
  const rehypePlugins = useMemo(() => (useMath ? [mathPlugins!.rehype] : []), [useMath]);

  return (
    <div className={`md${className ? ` ${className}` : ''}`}>
      <CiteContext.Provider value={onCite ?? null}>
        <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={COMPONENTS}>
          {source}
        </ReactMarkdown>
      </CiteContext.Provider>
    </div>
  );
});
