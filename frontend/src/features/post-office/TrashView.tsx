import { formatDateTime, type PostLetter } from '../../services/post-office.ts';

export function TrashView({
  letters,
  loading,
  busy,
  onRestore,
  onRequestPurge,
}: {
  letters: PostLetter[];
  loading: boolean;
  busy: boolean;
  onRestore: (id: number) => void;
  onRequestPurge: (letter: PostLetter) => void;
}) {
  return (
    <section className="post-trash">
      <header className="post-section-head">
        <div>
          <p className="post-section-eyebrow">TRASH / 回收站</p>
          <h3>可恢复的信</h3>
          <small>删除的来信会在这里保留 30 天；超过 30 天后将无法恢复。</small>
        </div>
      </header>
      <ul className="post-trash-list">
        {letters.map((letter) => (
          <li key={letter.id}>
            <div className="post-trash-copy">
              <strong>{letter.note || '（无短笺）'}</strong>
              <small>
                {letter.direction === 'in'
                  ? `来自 ${letter.sender.nickname}`
                  : `寄给 ${letter.recipient.nickname}`}{' '}
                · 删除于 {formatDateTime(letter.deletedAt)}
              </small>
            </div>
            <div className="post-trash-actions">
              <button
                type="button"
                className="post-ghost-button"
                data-post-restore={letter.id}
                disabled={busy}
                onClick={() => onRestore(letter.id)}
              >
                恢复
              </button>
              <button
                type="button"
                className="post-danger-button"
                data-post-purge={letter.id}
                disabled={busy}
                onClick={() => onRequestPurge(letter)}
              >
                彻底删除
              </button>
            </div>
          </li>
        ))}
        {!letters.length && !loading && <li className="post-empty">回收站是空的。</li>}
      </ul>
    </section>
  );
}
