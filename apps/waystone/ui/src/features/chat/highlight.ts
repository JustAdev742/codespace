// Syntax highlighting for a fixed set of languages. highlight.js grammars run through
// lowlight, which returns a tree instead of an HTML string: the tree becomes React elements,
// so no markup produced from model output is ever injected as HTML.

import { createElement, type ReactNode } from 'react';
import { createLowlight } from 'lowlight';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dart from 'highlight.js/lib/languages/dart';
import diff from 'highlight.js/lib/languages/diff';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const lowlight = createLowlight({ bash, c, cpp, csharp, css, dart, diff, go, java, javascript, json, kotlin, markdown, python, rust, sql, swift, typescript, xml, yaml });
lowlight.registerAlias({ bash: ['shell', 'console', 'terminal'], json: ['jsonc', 'json5'], xml: ['htm', 'vue'], cpp: ['c++'], csharp: ['c#'] });

/** Names people and models write after the fence, mapped to the grammar that handles them. */
const CANONICAL: Record<string, string> = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', node: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  py: 'python', python3: 'python',
  sh: 'bash', zsh: 'bash', shell: 'bash', console: 'bash', terminal: 'bash',
  'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp',
  h: 'c',
  cs: 'csharp', 'c#': 'csharp',
  rs: 'rust',
  kt: 'kotlin', kts: 'kotlin',
  golang: 'go',
  html: 'xml', htm: 'xml', xhtml: 'xml', svg: 'xml', vue: 'xml',
  yml: 'yaml',
  md: 'markdown', mkd: 'markdown',
  patch: 'diff',
  jsonc: 'json', json5: 'json',
};

const LABEL: Record<string, string> = {
  bash: 'Shell', c: 'C', cpp: 'C++', csharp: 'C#', css: 'CSS', dart: 'Dart', diff: 'Diff', go: 'Go', java: 'Java', javascript: 'JavaScript', json: 'JSON', kotlin: 'Kotlin',
  markdown: 'Markdown', python: 'Python', rust: 'Rust', sql: 'SQL', swift: 'Swift', typescript: 'TypeScript', xml: 'HTML / XML', yaml: 'YAML',
};

/** The grammar for a fence label or file language, or null when there is none for it. */
export function resolveLanguage(name: string | null | undefined): string | null {
  if (!name) return null;
  const lower = name.trim().toLowerCase();
  const canonical = CANONICAL[lower] ?? lower;
  return lowlight.registered(canonical) ? canonical : null;
}

const EXTENSION: Record<string, string> = {
  py: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp',
  cs: 'csharp', rs: 'rust', java: 'java', kt: 'kotlin', swift: 'swift', html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', css: 'css', json: 'json', sh: 'bash', bash: 'bash',
  sql: 'sql', go: 'go', dart: 'dart', yml: 'yaml', yaml: 'yaml', md: 'markdown', diff: 'diff', patch: 'diff', toml: 'ini',
};

export function languageForPath(path: string): string | null {
  const dot = path.lastIndexOf('.');
  if (dot === -1) return null;
  return resolveLanguage(EXTENSION[path.slice(dot + 1).toLowerCase()]);
}

/** What to call the language in the code block's header. Unknown labels are shown as written. */
export function languageLabel(name: string | null | undefined): string {
  if (!name) return 'Text';
  const resolved = resolveLanguage(name);
  if (resolved) return LABEL[resolved] ?? resolved;
  return name.length > 24 ? 'Text' : name;
}

interface HastText {
  type: 'text';
  value: string;
}
interface HastElement {
  type: 'element';
  tagName: string;
  properties?: { className?: unknown };
  children: HastNode[];
}
type HastNode = HastText | HastElement | { type: string; children?: HastNode[]; value?: string };

function toReact(nodes: HastNode[], prefix: string): ReactNode[] {
  return nodes.map((node, i) => {
    if (node.type === 'text') return (node as HastText).value;
    if (node.type === 'element') {
      const element = node as HastElement;
      const classes = Array.isArray(element.properties?.className) ? (element.properties.className as unknown[]).filter((name): name is string => typeof name === 'string').join(' ') : undefined;
      return createElement('span', { key: `${prefix}${i}`, className: classes }, ...toReact(element.children, `${prefix}${i}-`));
    }
    return null;
  });
}

const MAX_HIGHLIGHT = 120_000;

/** Highlighted code as React nodes; plain text when the language is unknown or the code is very long. */
export function highlight(code: string, language: string | null | undefined): ReactNode {
  const resolved = resolveLanguage(language);
  if (!resolved || code.length > MAX_HIGHLIGHT) return code;
  try {
    const tree = lowlight.highlight(resolved, code) as { children: HastNode[] };
    return toReact(tree.children, 'h');
  } catch {
    return code;
  }
}
