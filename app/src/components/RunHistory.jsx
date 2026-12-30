export default function RunHistory({ history = [], activeRunId = null, onSelectRun }) {
  return (
    <section className="panel">
      <h2 className="panel__title">Run History ({history.length})</h2>
      {history.length === 0 ? (
        <p className="note">No runs recorded this session.</p>
      ) : (
        <ul className="history-list">
          {history.map((entry) => {
            const snap = entry.snapshot;
            const isActive = snap?.runId === activeRunId;
            return (
              <li
                key={snap.runId}
                className={`history-item${isActive ? ' history-item--active' : ''}`}
              >
                <div className="history-item__meta">
                  <strong>
                    {entry.label} · {snap.mode === 'wargame' ? 'War-Game' : 'Peaceful'}
                  </strong>
                  <small>
                    Seed <code>{snap.seed}</code> · {snap.bases?.length || 0} bases ·{' '}
                    {snap.unitConfigs?.length || 0} units
                  </small>
                  <small className="history-item__summary">{entry.summary}</small>
                </div>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => onSelectRun?.(snap)}
                >
                  Replay
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
