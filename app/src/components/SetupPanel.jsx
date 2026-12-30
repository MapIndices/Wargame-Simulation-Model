import { useMemo, useState } from 'react';
import { computeCumulativeDistances } from '../engine/geometry.js';
import { sampleElevation } from '../engine/dem.js';
import { getBaseDependencies, UNIT_PRESETS_V2 } from '../engine/scenarioEditor.js';
import { getConnectingRoutes } from '../engine/simulationV2.js';
import ColorSwatchPopover from './ColorSwatchPopover.jsx';
import DiplomacyMatrix from './DiplomacyMatrix.jsx';

const TERRAIN_OPTIONS = [
  { value: 'flat', label: 'Flat' },
  { value: 'ridge', label: 'Ridge' },
  { value: 'slope', label: 'Slope' },
  { value: 'valley', label: 'Valley' },
];

function formatLength(meters) {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function UnitCard({
  unit,
  scenario,
  mode,
  locked,
  isSelected,
  isExpanded,
  fieldErrors,
  onToggleExpand,
  onSelect,
  onUpdateUnit,
  onUpdateProfileField,
  onApplyPreset,
  onDelete,
  onPickStartOnMap,
  onClearCustomStart,
  onChangeFriendlyOverride,
}) {
  const bases = scenario.bases || [];
  const homeBase = bases.find((b) => b.id === unit.homeBaseId);
  const otherBases = bases.filter((b) => b.id !== unit.homeBaseId);
  const connectingRoutes = getConnectingRoutes(
    scenario.routes || [],
    unit.homeBaseId,
    unit.targetBaseId
  );

  const attackExceedsDetect =
    mode === 'wargame' &&
    Number(unit.profile?.attackRange) > Number(unit.profile?.detectionRange) &&
    Number(unit.profile?.detectionRange) > 0;

  const cycleOverride = (otherBaseId) => {
    const current = unit.friendlyBaseOverrides?.[otherBaseId];
    if (!current) onChangeFriendlyOverride?.(unit.id, otherBaseId, 'friendly');
    else if (current === 'friendly') onChangeFriendlyOverride?.(unit.id, otherBaseId, 'hostile');
    else onChangeFriendlyOverride?.(unit.id, otherBaseId, null);
  };

  return (
    <div
      className={`unit-card${isSelected ? ' is-selected' : ''}`}
      onClick={() => onSelect?.(unit.id)}
    >
      <div className="unit-card__head">
        <span
          className="entity-dot"
          style={{ backgroundColor: homeBase?.color || '#007aff' }}
          aria-hidden="true"
        />
        <input
          type="text"
          className="inline-name-input"
          value={unit.name}
          disabled={locked}
          aria-label="Unit name"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onUpdateUnit?.(unit.id, { name: e.target.value })}
        />
        <span className="preset-tag">{unit.profile?.preset || 'custom'}</span>
        <button
          type="button"
          className="icon-btn icon-btn--danger"
          disabled={locked}
          title="Delete unit"
          onClick={(e) => {
            e.stopPropagation();
            onDelete?.(unit.id);
          }}
        >
          ×
        </button>
        <button
          type="button"
          className="icon-btn"
          title={isExpanded ? 'Collapse' : 'Expand'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand?.(unit.id);
          }}
        >
          {isExpanded ? '▾' : '▸'}
        </button>
      </div>

      {Object.keys(fieldErrors).length > 0 && !isExpanded && (
        <div className="inline-error-pill">Has validation errors — expand to fix</div>
      )}

      {isExpanded && (
        <div className="unit-card__body" onClick={(e) => e.stopPropagation()}>
          <div className="field-grid">
            <label className="mini-field">
              <span>Home Base</span>
              <select
                value={unit.homeBaseId}
                disabled={locked}
                onChange={(e) => {
                  const nextHome = e.target.value;
                  const patch = { homeBaseId: nextHome };
                  if (unit.targetBaseId === nextHome) {
                    const alt = bases.find((b) => b.id !== nextHome);
                    patch.targetBaseId = alt ? alt.id : '';
                  }
                  patch.routeId = 'random';
                  onUpdateUnit?.(unit.id, patch);
                }}
              >
                {bases.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              {fieldErrors.homeBaseId && <small className="field-error">{fieldErrors.homeBaseId}</small>}
            </label>

            <label className="mini-field">
              <span>Target Base</span>
              <select
                value={unit.targetBaseId}
                disabled={locked}
                onChange={(e) =>
                  onUpdateUnit?.(unit.id, { targetBaseId: e.target.value, routeId: 'random' })
                }
              >
                {bases
                  .filter((b) => b.id !== unit.homeBaseId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </select>
              {fieldErrors.targetBaseId && (
                <small className="field-error">{fieldErrors.targetBaseId}</small>
              )}
            </label>

            <label className="mini-field mini-field--wide">
              <span>Route Assignment</span>
              <select
                value={unit.routeId || 'random'}
                disabled={locked}
                onChange={(e) => onUpdateUnit?.(unit.id, { routeId: e.target.value })}
              >
                <option value="random">
                  Random connecting route ({connectingRoutes.length})
                </option>
                {connectingRoutes.map(({ route, reversed }) => (
                  <option key={route.id} value={route.id}>
                    {route.name} · {route.terrain}
                    {reversed ? ' (reversed)' : ''}
                  </option>
                ))}
              </select>
              {fieldErrors.routeId && <small className="field-error">{fieldErrors.routeId}</small>}
            </label>

            <label className="mini-field">
              <span>Start Delay (s)</span>
              <input
                type="number"
                min="0"
                step="1"
                value={unit.startDelaySeconds}
                disabled={locked}
                onChange={(e) =>
                  onUpdateUnit?.(unit.id, {
                    startDelaySeconds: e.target.value === '' ? 0 : Math.trunc(Number(e.target.value)),
                  })
                }
              />
              {fieldErrors.startDelaySeconds && (
                <small className="field-error">{fieldErrors.startDelaySeconds}</small>
              )}
            </label>

            <div className="mini-field">
              <span>Start Point</span>
              <div className="start-point-actions">
                <button
                  type="button"
                  className="mini-btn"
                  disabled={locked}
                  onClick={() => onPickStartOnMap?.(unit.id)}
                >
                  Pick on Map
                </button>
                {unit.customStartPoint && (
                  <button
                    type="button"
                    className="mini-btn mini-btn--ghost"
                    disabled={locked}
                    onClick={() => onClearCustomStart?.(unit.id)}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <label className="mini-field mini-field--wide">
              <span>
                Start Offset along route:{' '}
                <strong>{unit.customStartPoint ? 'Custom pin' : `${unit.startOffsetPercent}%`}</strong>
              </span>
              <input
                type="range"
                min="0"
                max="95"
                step="1"
                value={unit.customStartPoint ? 0 : unit.startOffsetPercent}
                disabled={locked}
                onChange={(e) =>
                  onUpdateUnit?.(unit.id, {
                    startOffsetPercent: Number(e.target.value),
                    customStartPoint: null,
                  })
                }
              />
              {fieldErrors.startOffsetPercent && (
                <small className="field-error">{fieldErrors.startOffsetPercent}</small>
              )}
            </label>
          </div>

          {otherBases.length > 0 && (
            <div className="unit-section">
              <div className="unit-section__label">Friendly-to-Bases Overrides</div>
              <div className="override-row">
                {otherBases.map((ob) => {
                  const inherited =
                    scenario.baseRelations?.[unit.homeBaseId]?.[ob.id] === 'friendly'
                      ? 'friendly'
                      : 'hostile';
                  const override = unit.friendlyBaseOverrides?.[ob.id];
                  const effective = override || inherited;
                  return (
                    <button
                      key={ob.id}
                      type="button"
                      disabled={locked}
                      className={`override-chip override-chip--${effective}${
                        override ? ' is-override' : ''
                      }`}
                      title="Click to cycle: Inherited → Force Friendly → Force Hostile"
                      onClick={() => cycleOverride(ob.id)}
                    >
                      <span
                        className="entity-dot entity-dot--sm"
                        style={{ backgroundColor: ob.color || '#007aff' }}
                      />
                      <span>{ob.name}:</span>
                      <strong>
                        {override ? (override === 'friendly' ? 'Friendly*' : 'Hostile*') : inherited}
                      </strong>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {mode === 'wargame' && (
            <div className="unit-section">
              <div className="unit-section__label">Unit Preset</div>
              <div className="preset-pills" role="group" aria-label="Unit class preset">
                {Object.values(UNIT_PRESETS_V2).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={locked}
                    className={`pill-btn${unit.profile?.preset === p.id ? ' pill-btn--active' : ''}`}
                    onClick={() => onApplyPreset?.(unit.id, p.id)}
                  >
                    {p.id}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="unit-section unit-section--move">
            <div className="unit-section__label">Movement</div>
            <div className="field-grid">
              <label className="mini-field">
                <span>Speed (m/s)</span>
                <input
                  type="number"
                  step="0.1"
                  value={unit.profile?.speed ?? ''}
                  disabled={locked}
                  onChange={(e) => onUpdateProfileField?.(unit.id, 'speed', e.target.value)}
                />
                {fieldErrors.speed && <small className="field-error">{fieldErrors.speed}</small>}
              </label>
              <label className="mini-field">
                <span>Stamina (1–100)</span>
                <input
                  type="number"
                  step="1"
                  value={unit.profile?.stamina ?? ''}
                  disabled={locked}
                  onChange={(e) => onUpdateProfileField?.(unit.id, 'stamina', e.target.value)}
                />
                {fieldErrors.stamina && <small className="field-error">{fieldErrors.stamina}</small>}
              </label>
              <label className="mini-field">
                <span>Health (1–100)</span>
                <input
                  type="number"
                  step="1"
                  value={unit.profile?.health ?? ''}
                  disabled={locked}
                  onChange={(e) => onUpdateProfileField?.(unit.id, 'health', e.target.value)}
                />
                {fieldErrors.health && <small className="field-error">{fieldErrors.health}</small>}
              </label>
              <label className="mini-field">
                <span>Fatigue (/100 m)</span>
                <input
                  type="number"
                  step="0.1"
                  value={unit.profile?.fatigue ?? ''}
                  disabled={locked}
                  onChange={(e) => onUpdateProfileField?.(unit.id, 'fatigue', e.target.value)}
                />
                {fieldErrors.fatigue && <small className="field-error">{fieldErrors.fatigue}</small>}
              </label>
            </div>
          </div>

          {mode === 'wargame' && (
            <div className="unit-section unit-section--combat">
              <div className="unit-section__label">Combat &amp; Stealth</div>
              <div className="field-grid">
                <label className="mini-field">
                  <span>Attack (1–100)</span>
                  <input
                    type="number"
                    step="1"
                    value={unit.profile?.attack ?? ''}
                    disabled={locked}
                    onChange={(e) => onUpdateProfileField?.(unit.id, 'attack', e.target.value)}
                  />
                  {fieldErrors.attack && <small className="field-error">{fieldErrors.attack}</small>}
                </label>
                <label className="mini-field">
                  <span>Defense (1–100)</span>
                  <input
                    type="number"
                    step="1"
                    value={unit.profile?.defense ?? ''}
                    disabled={locked}
                    onChange={(e) => onUpdateProfileField?.(unit.id, 'defense', e.target.value)}
                  />
                  {fieldErrors.defense && <small className="field-error">{fieldErrors.defense}</small>}
                </label>
                <label className="mini-field">
                  <span>Detection Range (m)</span>
                  <input
                    type="number"
                    step="10"
                    value={unit.profile?.detectionRange ?? ''}
                    disabled={locked}
                    onChange={(e) =>
                      onUpdateProfileField?.(unit.id, 'detectionRange', e.target.value)
                    }
                  />
                  {fieldErrors.detectionRange && (
                    <small className="field-error">{fieldErrors.detectionRange}</small>
                  )}
                </label>
                <label className="mini-field">
                  <span>Attack Range (m)</span>
                  <input
                    type="number"
                    step="10"
                    value={unit.profile?.attackRange ?? ''}
                    disabled={locked}
                    onChange={(e) => onUpdateProfileField?.(unit.id, 'attackRange', e.target.value)}
                  />
                  {fieldErrors.attackRange && (
                    <small className="field-error">{fieldErrors.attackRange}</small>
                  )}
                </label>
                <label className="mini-field">
                  <span>Detection %</span>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    max="100"
                    value={unit.profile?.detectionChancePercent ?? ''}
                    disabled={locked}
                    onChange={(e) =>
                      onUpdateProfileField?.(unit.id, 'detectionChancePercent', e.target.value)
                    }
                  />
                  {fieldErrors.detectionChancePercent && (
                    <small className="field-error">{fieldErrors.detectionChancePercent}</small>
                  )}
                </label>
                <label className="mini-field">
                  <span>Attack Hit %</span>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    max="100"
                    value={unit.profile?.attackHitPercent ?? ''}
                    disabled={locked}
                    onChange={(e) =>
                      onUpdateProfileField?.(unit.id, 'attackHitPercent', e.target.value)
                    }
                  />
                  {fieldErrors.attackHitPercent && (
                    <small className="field-error">{fieldErrors.attackHitPercent}</small>
                  )}
                </label>
                <label className="mini-field mini-field--wide">
                  <span>Max Hide % (ramps +20%/s when hiding; 0.5× while stalking)</span>
                  <input
                    type="number"
                    step="5"
                    min="0"
                    max="100"
                    value={unit.profile?.maxHidePercent ?? ''}
                    disabled={locked}
                    onChange={(e) =>
                      onUpdateProfileField?.(unit.id, 'maxHidePercent', e.target.value)
                    }
                  />
                  {fieldErrors.maxHidePercent && (
                    <small className="field-error">{fieldErrors.maxHidePercent}</small>
                  )}
                </label>
              </div>
              {attackExceedsDetect && (
                <div className="field-warn">
                  Attack range exceeds detection range; unit must still detect an enemy before
                  firing.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function SetupPanel({
  activeTab = 'bases',
  onChangeTab,
  scenario,
  scenarioValidation,
  elevationGrid = null,
  mode = 'wargame',
  locked = false,
  selectedBaseId = null,
  selectedRouteId = null,
  selectedUnitId = null,
  pendingDeleteBaseId = null,
  onSelectBase,
  onUpdateBase,
  onRequestDeleteBase,
  onConfirmDeleteBase,
  onCancelDeleteBase,
  onStartPlaceBase,
  onClearScenario,
  onChangeBaseRelation,
  onStartDrawRoute,
  onSelectRoute,
  onUpdateRoute,
  onDeleteRoute,
  onAddUnit,
  onSelectUnit,
  onUpdateUnit,
  onUpdateUnitProfileField,
  onApplyUnitPreset,
  onDeleteUnit,
  onPickStartOnMap,
  onClearCustomStart,
  onChangeUnitFriendlyOverride,
}) {
  const [unitFilterBaseId, setUnitFilterBaseId] = useState('all');
  const [expandedUnitIds, setExpandedUnitIds] = useState(() => new Set());

  const bases = scenario?.bases || [];
  const routes = scenario?.routes || [];
  const unitConfigs = scenario?.unitConfigs || [];
  const baseMap = useMemo(() => new Map(bases.map((b) => [b.id, b])), [bases]);

  const routeGroups = useMemo(() => {
    const groups = new Map();
    for (const r of routes) {
      const key = `${r.fromBaseId}->${r.toBaseId}`;
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          fromBase: baseMap.get(r.fromBaseId),
          toBase: baseMap.get(r.toBaseId),
          routes: [],
        });
      }
      groups.get(key).routes.push(r);
    }
    return Array.from(groups.values());
  }, [routes, baseMap]);

  const filteredUnits =
    unitFilterBaseId === 'all'
      ? unitConfigs
      : unitConfigs.filter((u) => u.homeBaseId === unitFilterBaseId);

  const toggleExpandUnit = (unitId) => {
    setExpandedUnitIds((prev) => {
      const next = new Set(prev);
      if (next.has(unitId)) next.delete(unitId);
      else next.add(unitId);
      return next;
    });
  };

  const pendingBase = pendingDeleteBaseId ? baseMap.get(pendingDeleteBaseId) : null;
  const pendingDeps = pendingBase ? getBaseDependencies(scenario, pendingBase.id) : null;

  return (
    <div className="inspector-panel">
      <div className="inspector-tabs" role="tablist" aria-label="Scenario inspector">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'bases'}
          className={`inspector-tab inspector-tab--bases${activeTab === 'bases' ? ' is-active' : ''}`}
          onClick={() => onChangeTab?.('bases')}
        >
          Bases ({bases.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'routes'}
          className={`inspector-tab inspector-tab--routes${activeTab === 'routes' ? ' is-active' : ''}`}
          onClick={() => onChangeTab?.('routes')}
        >
          Routes ({routes.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'units'}
          className={`inspector-tab inspector-tab--units${activeTab === 'units' ? ' is-active' : ''}`}
          onClick={() => onChangeTab?.('units')}
        >
          Units ({unitConfigs.length})
        </button>
      </div>

      {locked && (
        <div className="lock-banner">Simulation running/started — Reset run to edit scenario.</div>
      )}

      <div className="inspector-body">
        {activeTab === 'bases' && (
          <div className="tab-pane">
            <div className="pane-actions">
              <button
                type="button"
                className="accent-btn"
                disabled={locked}
                onClick={onStartPlaceBase}
              >
                + Place Base on Map
              </button>
              <button
                type="button"
                className="ghost-btn"
                disabled={locked || (bases.length === 0 && routes.length === 0 && unitConfigs.length === 0)}
                onClick={onClearScenario}
              >
                Clear
              </button>
            </div>

            {pendingBase && pendingDeps && (
              <div className="confirm-card" role="alertdialog" aria-label="Confirm base deletion">
                <strong>Delete &ldquo;{pendingBase.name}&rdquo;?</strong>
                <p>
                  This will also remove {pendingDeps.routes.length} connected route(s) and{' '}
                  {pendingDeps.units.length} dependent unit(s).
                </p>
                <div className="confirm-card__actions">
                  <button type="button" className="mini-btn" onClick={onCancelDeleteBase}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="mini-btn mini-btn--danger"
                    onClick={() => onConfirmDeleteBase?.(pendingBase.id)}
                  >
                    Delete All
                  </button>
                </div>
              </div>
            )}

            {bases.length === 0 ? (
              <p className="empty-hint">
                Click <strong>+ Place Base on Map</strong>, then click anywhere on the map to place
                your first base (or load <em>Yosemite Sample</em> from the top bar).
              </p>
            ) : (
              <div className="entity-list">
                {bases.map((base) => {
                  const elev = sampleElevation(elevationGrid, base.coordinates);
                  const isSelected = base.id === selectedBaseId;
                  return (
                    <div
                      key={base.id}
                      className={`entity-card entity-card--base${isSelected ? ' is-selected' : ''}`}
                      style={{ borderLeftColor: base.color || '#2563eb' }}
                      onClick={() => onSelectBase?.(base.id)}
                    >
                      <div className="entity-card__row">
                        <ColorSwatchPopover
                          color={base.color}
                          disabled={locked}
                          label={`Color for ${base.name}`}
                          onChange={(nextColor) => onUpdateBase?.(base.id, { color: nextColor })}
                        />
                        <input
                          type="text"
                          className="inline-name-input"
                          value={base.name}
                          disabled={locked}
                          aria-label="Base name"
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => onUpdateBase?.(base.id, { name: e.target.value })}
                        />
                        <button
                          type="button"
                          className="icon-btn icon-btn--danger"
                          disabled={locked}
                          title="Delete base"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRequestDeleteBase?.(base.id);
                          }}
                        >
                          ×
                        </button>
                      </div>
                      <div className="entity-card__meta">
                        <span>
                          {base.coordinates[1].toFixed(5)}, {base.coordinates[0].toFixed(5)}
                        </span>
                        <span className={`elev-badge${elev !== null ? ' is-dem' : ''}`}>
                          {elev !== null ? `${elev.toFixed(1)} m` : 'Flat'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <DiplomacyMatrix
              bases={bases}
              baseRelations={scenario?.baseRelations || {}}
              disabled={locked}
              onChangeRelation={onChangeBaseRelation}
            />
          </div>
        )}

        {activeTab === 'routes' && (
          <div className="tab-pane">
            <div className="pane-actions">
              <button
                type="button"
                className="accent-btn"
                disabled={locked || bases.length < 2}
                onClick={onStartDrawRoute}
              >
                + Draw Route on Map
              </button>
            </div>

            {bases.length < 2 ? (
              <p className="empty-hint">Add at least 2 bases before drawing routes.</p>
            ) : routes.length === 0 ? (
              <p className="empty-hint">
                Click <strong>+ Draw Route on Map</strong>, select a start base, add optional
                waypoints, and click the destination base.
              </p>
            ) : (
              <div className="route-groups">
                {routeGroups.map((group) => (
                  <div key={group.key} className="route-group">
                    <div className="route-group__head">
                      <span
                        className="entity-dot entity-dot--sm"
                        style={{ backgroundColor: group.fromBase?.color || '#007aff' }}
                      />
                      <span>{group.fromBase?.name || 'Base'}</span>
                      <span className="arrow-sep">↔</span>
                      <span
                        className="entity-dot entity-dot--sm"
                        style={{ backgroundColor: group.toBase?.color || '#ff9500' }}
                      />
                      <span>{group.toBase?.name || 'Base'}</span>
                    </div>
                    {group.routes.map((route) => {
                      const { totalLength } = computeCumulativeDistances(route.coordinates);
                      const isSelected = route.id === selectedRouteId;
                      return (
                        <div
                          key={route.id}
                          className={`entity-card${isSelected ? ' is-selected' : ''}`}
                          onClick={() => onSelectRoute?.(route.id)}
                        >
                          <div className="entity-card__row">
                            <input
                              type="text"
                              className="inline-name-input"
                              value={route.name}
                              disabled={locked}
                              aria-label="Route name"
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => onUpdateRoute?.(route.id, { name: e.target.value })}
                            />
                            <span className="len-badge">{formatLength(totalLength)}</span>
                            <button
                              type="button"
                              className="icon-btn icon-btn--danger"
                              disabled={locked}
                              title="Delete route"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteRoute?.(route.id);
                              }}
                            >
                              ×
                            </button>
                          </div>
                          <div
                            className="route-controls"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              value={route.terrain || 'flat'}
                              disabled={locked}
                              onChange={(e) =>
                                onUpdateRoute?.(route.id, { terrain: e.target.value })
                              }
                            >
                              {TERRAIN_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={locked}
                              className={`mini-toggle${route.oneWay ? ' is-oneway' : ''}`}
                              onClick={() =>
                                onUpdateRoute?.(route.id, { oneWay: !route.oneWay })
                              }
                            >
                              {route.oneWay ? 'One-way →' : 'Two-way ↔'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'units' && (
          <div className="tab-pane">
            <div className="pane-actions">
              <button
                type="button"
                className="accent-btn"
                disabled={locked || bases.length < 2}
                onClick={() => {
                  const createdId = onAddUnit?.();
                  if (createdId) {
                    setExpandedUnitIds((prev) => new Set([...prev, createdId]));
                  }
                }}
              >
                + Add Unit
              </button>
            </div>

            {bases.length > 0 && unitConfigs.length > 0 && (
              <div className="filter-pills">
                <button
                  type="button"
                  className={`pill-btn${unitFilterBaseId === 'all' ? ' pill-btn--active' : ''}`}
                  onClick={() => setUnitFilterBaseId('all')}
                >
                  All ({unitConfigs.length})
                </button>
                {bases.map((b) => {
                  const count = unitConfigs.filter((u) => u.homeBaseId === b.id).length;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      className={`pill-btn${unitFilterBaseId === b.id ? ' pill-btn--active' : ''}`}
                      onClick={() => setUnitFilterBaseId(b.id)}
                    >
                      {b.name} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {bases.length < 2 ? (
              <p className="empty-hint">Add at least 2 bases before creating units.</p>
            ) : filteredUnits.length === 0 ? (
              <p className="empty-hint">No units in this filter. Click <strong>+ Add Unit</strong>.</p>
            ) : (
              <div className="entity-list">
                {filteredUnits.map((unit) => (
                  <UnitCard
                    key={unit.id}
                    unit={unit}
                    scenario={scenario}
                    mode={mode}
                    locked={locked}
                    isSelected={unit.id === selectedUnitId}
                    isExpanded={expandedUnitIds.has(unit.id) || filteredUnits.length === 1}
                    fieldErrors={scenarioValidation?.unitErrors?.[unit.id] || {}}
                    onToggleExpand={toggleExpandUnit}
                    onSelect={onSelectUnit}
                    onUpdateUnit={onUpdateUnit}
                    onUpdateProfileField={onUpdateUnitProfileField}
                    onApplyPreset={onApplyUnitPreset}
                    onDelete={onDeleteUnit}
                    onPickStartOnMap={onPickStartOnMap}
                    onClearCustomStart={onClearCustomStart}
                    onChangeFriendlyOverride={onChangeUnitFriendlyOverride}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
