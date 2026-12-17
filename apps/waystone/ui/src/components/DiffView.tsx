// A unified diff, line by line. Added and removed lines carry a sign as well as a colour,
// so the meaning does not depend on colour alone.

import { memo } from 'react';

type LineKind = 'add' | 'del' | 'hunk' | 'meta' | 'ctx';

function kindOf(line: string): LineKind {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file') || line.startsWith('rename ') || line.startsWith('similarity ')) return 'meta';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return 'ctx';
}

export function diffStats(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    const kind = kindOf(line);
    if (kind === 'add') added++;
    else if (kind === 'del') removed++;
  }
  return { added, removed };
}

export const DiffView = memo(function DiffView({ diff, label }: { diff: string; label: string }) {
  const lines = diff.replace(/\n$/, '').split('\n');
  return (
    <div className="diff" role="region" aria-label={label} tabIndex={0}>
      <pre className="diff__pre">
        {lines.map((line, i) => {
          const kind = kindOf(line);
          return (
            <span key={i} className={`diff__line diff__line--${kind}`}>
              {line === '' ? ' ' : line}
              {'\n'}
            </span>
          );
        })}
      </pre>
    </div>
  );
});
