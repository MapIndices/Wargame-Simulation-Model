import { useMemo, useState } from 'react';

const SPEED_OPTIONS = [1, 2, 5, 10];
const EVENT_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'diplomacy', label: 'Diplomacy' },
  { id: 'detection', label: 'Detection' },
  { id: 'combat', label: 'Combat' },
  { id: 'movement', label: 'Movement' },
];

function formatMeters(m) {
  return `${Math.round(Number(m) || 0).toLocaleString()} m`;
}

function formatStatusLabel(unit) {
  if (unit.status === 'waiting') return `WAITING t=${unit.startDelaySeconds}s`;
  if (unit.status === 'hiding') return `HIDING ${Math.round(unit.hidePercent || 0)}%`;
  if (unit.status === 'stalking') return `STALKING ${Math.round(unit.hidePercent || 0)}%`;
  return String(unit.status || 'active').toUpperCase();
}

function UnitTelemetryCard({ unit, baseColor, mode, isSelected, unitNamesById, onSelect }) {
  const pct =
    unit.routeLengthMeters > 0
      ? Math.min(100, Math.round((unit.distanceMeters / unit.routeLengthMeters) * 100))
      : 0;
  const maxHp = unit.profile?.health || 100;
  const hpPct = Math.max(0, Math.min(100, (unit.health / maxHp) * 100));

  return (
    <div
      className={`sim-unit-card${isSelected ? ' is-selected' : ''}`}
      style={{ borderLeftColor: baseColor || '#007aff' }}
      onClick={() => onSelect?.(unit.id)}
    >
      <div className="sim-unit-card__head">
        <div className="sim-unit-card__title">
          <strong>{unit.name}</strong>
          <span className={`terrain-pill terrain-pill--${unit.terrain || 'flat'}`}>
            {unit.routeName} · {unit.terrain || 'flat'}
          </span>
        </div>
        <span className={`status-pill status-pill--${unit.status}`}>
          {formatStatusLabel(unit)}
        </span>
      </div>

      <div className="progress-track" aria-label={`${unit.name} progress`}>
        <div
          className="progress-fill"
          style={{ width: `${pct}%`, backgroundColor: baseColor || '#007aff' }}
        />
      </div>

      <div className="mini-bars">
        <div className="mini-bar">
          <span>HP</span>
          <div className="mini-bar__track">
            <div
              className={`mini-bar__fill${unit.health <= 30 ? ' is-danger' : ' is-hp'}`}
              style={{ width: `${hpPct}%` }}
            />
          </div>
          <strong>{unit.health}</strong>
        </div>
        <div className="mini-bar">
          <span>STM</span>
          <div className="mini-bar__track">
            <div
              className={`mini-bar__fill${unit.stamina <= 30 ? ' is-warn' : ' is-stm'}`}
              style={{ width: `${Math.max(0, Math.min(100, unit.stamina))}%` }}
            />
          </div>
          <strong>{unit.stamina.toFixed(0)}</strong>
        </div>
        {mode === 'wargame' && (
          <div className="mini-bar">
            <span>MRL</span>
            <div className="mini-bar__track">
              <div
                className="mini-bar__fill is-mrl"
                style={{ width: `${Math.max(0, Math.min(100, unit.morale))}%` }}
              />
            </div>
            <strong>{unit.morale}</strong>
          </div>
        )}
      </div>

      <div className="stat-grid">
        <div>
          <span className="stat-label">Distance</span>
          <strong>
            {formatMeters(unit.distanceMeters)} / {formatMeters(unit.routeLengthMeters)} ({pct}%)
          </strong>
        </div>
        <div>
          <span className="stat-label">Pace</span>
          <strong>{(unit.currentPaceMps || 0).toFixed(2)} m/s</strong>
        </div>
        <div>
          <span className="stat-label">Altitude</span>
          <strong>
            {Number.isFinite(unit.elevationMeters) ? `${unit.elevationMeters.toFixed(1)} m` : 'Flat'}
          </strong>
        </div>
        {mode === 'wargame' ? (
          <>
            <div>
              <span className="stat-label">Hide %</span>
              <strong>{Math.round(unit.hidePercent || 0)}%</strong>
            </div>
            <div>
              <span className="stat-label">Detect / Atk</span>
              <strong>
                {Math.round(unit.effectiveDetectionRange)} / {Math.round(unit.effectiveAttackRange)} m
              </strong>
            </div>
            <div>
              <span className="stat-label">Hits / Shots</span>
              <strong>
                {unit.shotsHit} / {unit.shotsFired} · {unit.kills} K
              </strong>
            </div>
            <div>
              <span className="stat-label">Readiness</span>
              <strong>{unit.combatReadiness ?? '—'}</strong>
            </div>
            <div>
              <span className="stat-label">Objective</span>
              <strong>{unit.objective}</strong>
            </div>
          </>
        ) : (
          <div>
            <span className="stat-label">Objective</span>
            <strong>{unit.objective}</strong>
          </div>
        )}
      </div>

      {unit.engagingTargetId && (
        <div className="target-line">
          Engaging: <strong>{unitNamesById.get(unit.engagingTargetId) || unit.engagingTargetId}</strong>
        </div>
      )}

      {unit.stopReason && (
        <p className="stop-reason">
          Finished t={unit.finishedAtTick}s — {unit.stopReason}
        </p>
      )}
    </div>
  );
}

export default function PlaybackPanel({
  runState,
  scenarioValidation,
  isPlaying,
  playbackSpeed,
  seed,
  selectedUnitId = null,
  onSelectUnit,
  onChangeSeed,
  onRandomizeSeed,
  onPlay,
  onPause,
  onStep,
  onReset,
  onNewRun,
  onChangeSpeed,
  onOpenEditor,
}) {
  const [eventFilter, setEventFilter] = useState('all');

  const units = runState?.units || [];
  const events = runState?.events || [];
  const bases = runState?.snapshot?.bases || [];

  const unitNamesById = useMemo(
    () => new Map(units.map((u) => [u.id, u.name])),
    [units]
  );

  const groupedUnits = useMemo(() => {
    const groups = new Map();
    for (const base of bases) {
      groups.set(base.id, { base, units: [] });
    }
    for (const u of units) {
      if (!groups.has(u.homeBaseId)) {
        groups.set(u.homeBaseId, {
          base: { id: u.homeBaseId, name: u.homeBaseId, color: '#007aff' },
          units: [],
        });
      }
      groups.get(u.homeBaseId).units.push(u);
    }
    return Array.from(groups.values()).filter((g) => g.units.length > 0);
  }, [bases, units]);

  const diplomacyAlerts = useMemo(
    () => events.filter((ev) => ev.category === 'diplomacy'),
    [events]
  );

  const categoryCounts = useMemo(() => {
    const counts = { all: events.length, diplomacy: 0, detection: 0, combat: 0, movement: 0 };
    for (const ev of events) {
      const cat = ev.category || 'movement';
      if (counts[cat] !== undefined) counts[cat] += 1;
    }
    return counts;
  }, [events]);

  const filteredEvents = useMemo(() => {
    const base =
      eventFilter === 'all' ? events : events.filter((ev) => (ev.category || 'movement') === eventFilter);
    return [...base].reverse();
  }, [events, eventFilter]);

  if (!scenarioValidation?.valid) {
    return (
      <div className="playback-stack">
        <section className="panel">
          <h2 className="panel__title">Scenario Incomplete</h2>
          <p className="note">Resolve these items in Editor mode before running:</p>
          <ul className="validation-list">
            {(scenarioValidation?.errors || []).map((err) => (
              <li key={err}>{err}</li>
            ))}
          </ul>
          <button type="button" className="accent-btn" onClick={onOpenEditor}>
            Open Editor
          </button>
        </section>
      </div>
    );
  }

  const anyEngaging = units.some((u) => u.status === 'engaging');
  const controlsDisabled = !runState;

  return (
    <div className="playback-stack">
      <section className="panel">
        <div className="clock-row">
          <div>
            <h2 className="panel__title">Simulation Clock</h2>
            <div className="clock-value">t = {runState?.tick ?? 0} s</div>
          </div>
          <span
            className={`run-badge ${
              runState?.completed
                ? 'run-badge--done'
                : anyEngaging
                  ? 'run-badge--skirmish'
                  : isPlaying
                    ? 'run-badge--running'
                    : 'run-badge--idle'
            }`}
          >
            {runState?.completed
              ? 'Completed'
              : anyEngaging
                ? 'Engaging'
                : isPlaying
                  ? 'Running'
                  : runState?.tick > 0
                    ? 'Paused'
                    : 'Ready'}
          </span>
        </div>

        <div className="controls-row">
          {!isPlaying ? (
            <button
              type="button"
              className="ctrl-btn ctrl-btn--primary"
              disabled={controlsDisabled || runState?.completed}
              onClick={onPlay}
            >
              Play
            </button>
          ) : (
            <button type="button" className="ctrl-btn ctrl-btn--warn" onClick={onPause}>
              Pause
            </button>
          )}
          <button
            type="button"
            className="ctrl-btn"
            disabled={controlsDisabled || isPlaying || runState?.completed}
            onClick={onStep}
          >
            Step +1 s
          </button>
          <button type="button" className="ctrl-btn" disabled={controlsDisabled} onClick={onReset}>
            Reset
          </button>
          <button type="button" className="ctrl-btn" disabled={controlsDisabled} onClick={onNewRun}>
            New Run
          </button>
        </div>

        <div className="clock-meta-row">
          <div className="speed-row" role="group" aria-label="Playback speed">
            <span className="speed-row__label">Speed</span>
            {SPEED_OPTIONS.map((spd) => (
              <button
                key={spd}
                type="button"
                className={`pill-btn${playbackSpeed === spd ? ' pill-btn--active' : ''}`}
                onClick={() => onChangeSpeed?.(spd)}
              >
                {spd}x
              </button>
            ))}
          </div>

          <div className="seed-row">
            <label htmlFor="prng-seed-input">Seed</label>
            <input
              id="prng-seed-input"
              type="number"
              value={seed}
              onChange={(e) => onChangeSeed?.(e.target.value)}
            />
            <button type="button" className="mini-btn" onClick={onRandomizeSeed}>
              Rand
            </button>
          </div>
        </div>
      </section>

      {diplomacyAlerts.length > 0 && (
        <section className="betrayal-banner" role="alert">
          <strong>Betrayal Alert</strong>
          {diplomacyAlerts.map((ev, idx) => (
            <div key={`${ev.tick}-${idx}`}>
              <span className="event-tick">t={ev.tick}s</span> {ev.message}
            </div>
          ))}
        </section>
      )}

      {runState?.completed && (
        <section className="panel panel--results">
          <h2 className="panel__title">Final Summary (t = {runState.tick} s)</h2>
          <ul className="results-list">
            {units.map((u) => (
              <li key={u.id}>
                <strong>{u.name}:</strong> {u.status.toUpperCase()} ({u.objective})
                {u.finishedAtTick !== null ? ` at t=${u.finishedAtTick}s` : ''} ·{' '}
                {formatMeters(u.distanceMeters)}
                {runState.mode === 'wargame' ? ` · ${u.shotsHit}/${u.shotsFired} hits · ${u.kills} K` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        <h2 className="panel__title">Live Telemetry ({units.length})</h2>
        <div className="telemetry-groups">
          {groupedUnits.map(({ base, units: groupUnits }) => (
            <div key={base.id} className="telemetry-group">
              <div className="telemetry-group__head">
                <span
                  className="entity-dot entity-dot--sm"
                  style={{ backgroundColor: base.color || '#007aff' }}
                />
                <span>{base.name}</span>
              </div>
              <div className="telemetry-stack">
                {groupUnits.map((unit) => (
                  <UnitTelemetryCard
                    key={unit.id}
                    unit={unit}
                    baseColor={base.color}
                    mode={runState.mode}
                    isSelected={unit.id === selectedUnitId}
                    unitNamesById={unitNamesById}
                    onSelect={onSelectUnit}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2 className="panel__title">Event Log ({events.length})</h2>
        <div className="filter-pills event-filters">
          {EVENT_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`pill-btn${eventFilter === f.id ? ' pill-btn--active' : ''}`}
              onClick={() => setEventFilter(f.id)}
            >
              {f.label} ({categoryCounts[f.id] ?? 0})
            </button>
          ))}
        </div>
        <ol className="event-log">
          {filteredEvents.map((ev, idx) => (
            <li
              key={`${ev.tick}-${ev.type}-${idx}`}
              className={`event-item event-cat--${ev.category || 'movement'}`}
            >
              <span className="event-tick">t={ev.tick}s</span>
              <span className="event-msg">{ev.message}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
