import { useRef, useState } from 'react';

import { useList } from '../hooks';
import { formatDate, humanise } from '../lib/format';
import type { Tree, Verification } from '../lib/types';
import { ErrorBox, Photo, Pill, Spinner } from '../ui';

/**
 * Read-only history of one tree: where it is, when it was planted, and every
 * check-in photo in date order. There are deliberately no actions here.
 */
export function TreeHistory({ tree }: { tree: Tree }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  const name = tree.nickname || tree.speciesName;

  return (
    <>
      <button
        type="button"
        className="link"
        onClick={() => {
          setShown(true);
          ref.current?.showModal();
        }}
      >
        History
      </button>
      <dialog ref={ref} className="dialog dialog-wide" aria-label={`History of ${name}`} onClose={() => setShown(false)}>
        {shown && <HistoryBody tree={tree} name={name} />}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
      </dialog>
    </>
  );
}

function HistoryBody({ tree, name }: { tree: Tree; name: string }) {
  const { data, error, loading, reload } = useList<Verification>({ list: 'verifications', filters: { treeId: tree.$id } });
  const checkins = [...(data?.items ?? [])].sort((a, b) => a.verifiedAt.localeCompare(b.verifiedAt));
  const map = `https://www.google.com/maps?q=${tree.lat},${tree.lng}`;

  return (
    <div>
      <h2>{name} · history</h2>

      <section aria-label="Planting">
        <h3>Planted</h3>
        <Photo fileId={tree.plantPhotoFileId} alt={`Planting photo of ${name}`} className="photo-large" />
        <dl className="small">
          <dt>Date and time</dt>
          <dd>{formatDate(tree.plantedAt)}</dd>
          <dt>Location</dt>
          <dd>
            {tree.addressLabel ? `${tree.addressLabel} · ` : ''}
            <a href={map} target="_blank" rel="noreferrer noopener">
              {tree.lat.toFixed(6)}, {tree.lng.toFixed(6)}
            </a>
            {tree.accuracyM ? ` (±${tree.accuracyM} m)` : ''}
          </dd>
          <dt>Species / status</dt>
          <dd>
            {tree.speciesName} <Pill value={tree.status} />
          </dd>
          {tree.heightCm ? (
            <>
              <dt>Height</dt>
              <dd>{tree.heightCm} cm</dd>
            </>
          ) : null}
        </dl>
      </section>

      <section aria-label="Check-ins">
        <h3>Check-ins ({checkins.length})</h3>
        {error && <ErrorBox message={error} onRetry={reload} />}
        {loading && !data && <Spinner label="Loading check-ins" />}
        {data && checkins.length === 0 && <p className="muted">No check-ins yet.</p>}
        {checkins.map((v) => (
          <article key={v.$id} aria-label={`Check-in ${v.monthKey}`}>
            <h4>{v.monthKey}</h4>
            <Photo fileId={v.photoFileId} alt={`Check-in photo ${v.monthKey}`} className="photo-large" />
            <p className="small">
              {formatDate(v.verifiedAt)} · <Pill value={v.status} /> · {Math.round(v.distanceM)} m from tree
              {v.heightCm ? ` · ${v.heightCm} cm` : ''} · +{v.creditsAwarded} credits
              {v.rejectReason ? ` · ${humanise(v.rejectReason)}` : ''}
            </p>
          </article>
        ))}
      </section>
    </div>
  );
}
