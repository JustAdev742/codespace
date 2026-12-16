// Read a stored document: the text Waystone extracted, passage by passage.

import * as ep from '../../api/endpoints';
import { Dialog } from '../../components/overlay';
import { ErrorNote, Spinner } from '../../components/ui';
import { formatBytes, formatCount, formatDateTime, plural } from '../../lib/format';
import { useLoad } from '../../lib/hooks';

function Body({ id }: { id: string }) {
  const doc = useLoad(() => ep.getDocument(id), [id]);
  if (doc.loading && !doc.data) return <Spinner label="Reading the document" />;
  if (doc.error) return <ErrorNote onRetry={doc.reload}>{doc.error}</ErrorNote>;
  if (!doc.data) return null;
  const { document, chunks } = doc.data;
  return (
    <div className="stack">
      <dl className="facts">
        <dt>Kind</dt>
        <dd>{document.kind}</dd>
        <dt>Size</dt>
        <dd className="num">
          {formatBytes(document.bytes)} · {formatCount(document.chars)} characters of text
        </dd>
        <dt>Added</dt>
        <dd>{formatDateTime(document.created_at)}</dd>
        <dt>SHA-256</dt>
        <dd className="mono">{document.sha256}</dd>
      </dl>
      <p className="muted">
        Waystone keeps the extracted text, split into {plural(chunks.length, 'passage')}. The original file is not stored. These are the passages a model can be given.
      </p>
      {chunks.length === 0 ? (
        <p>No text could be extracted from this file.</p>
      ) : (
        <ol className="passages">
          {chunks.map((chunk, i) => (
            <li key={chunk.id} className="passage">
              <span className="passage__n num">{i + 1}</span>
              <p className="passage__text">{chunk.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function DocumentPreview({ id, onClose, name }: { id: string | null; onClose: () => void; name?: string }) {
  return (
    <Dialog open={id !== null} onClose={onClose} title={name ?? 'Document'} wide>
      {id && <Body id={id} />}
    </Dialog>
  );
}
