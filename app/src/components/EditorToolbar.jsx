import './EditorToolbar.css';

const TOOLS = [
  { id: 'select', label: 'Select' },
  { id: 'add-base', label: '+ Base' },
  { id: 'move-base', label: 'Move Base' },
  { id: 'draw-route', label: '+ Route' },
  { id: 'pick-start', label: 'Unit Start' },
  { id: 'delete', label: 'Delete' },
];

const TERRAIN_OPTIONS = [
  { value: 'flat', label: 'Flat' },
  { value: 'ridge', label: 'Ridge' },
  { value: 'slope', label: 'Slope' },
  { value: 'valley', label: 'Valley' },
];

export default function EditorToolbar({
  activeTool = 'select',
  onChangeTool,
  bases = [],
  unitConfigs = [],
  routeDraft = null,
  onUpdateRouteDraft,
  onUndoRouteWaypoint,
  onClearRouteWaypoints,
  onFinishRouteDraft,
  onCancelRouteDraft,
  pickStartUnitId = null,
  onChangePickStartUnit,
  onClearCustomStart,
}) {
  const canDrawRoute = bases.length >= 2;
  const canPickStart = unitConfigs.length >= 1;
  const drawMode = routeDraft?.drawMode || 'freehand';
  const waypointCount = routeDraft?.waypoints?.length || 0;

  const selectedStartUnit =
    unitConfigs.find((u) => u.id === pickStartUnitId) || unitConfigs[0] || null;

  const canFinishDraft =
    Boolean(routeDraft?.fromBaseId) &&
    Boolean(routeDraft?.toBaseId) &&
    routeDraft.fromBaseId !== routeDraft.toBaseId;

  const handleToolClick = (toolId) => {
    if (toolId === 'draw-route' && !canDrawRoute) return;
    if (toolId === 'pick-start' && !canPickStart) return;
    if (onChangeTool) onChangeTool(toolId);
  };

  return (
    <div className="editor-toolbar-wrap" role="toolbar" aria-label="Map editor tools">
      <div className="editor-toolbar">
        {TOOLS.map((tool) => {
          const disabled =
            (tool.id === 'draw-route' && !canDrawRoute) ||
            (tool.id === 'pick-start' && !canPickStart);
          const active = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              className={`editor-toolbar__btn editor-toolbar__btn--${tool.id}${
                active ? ' is-active' : ''
              }`}
              disabled={disabled}
              title={
                tool.id === 'draw-route' && !canDrawRoute
                  ? 'Add at least 2 bases to draw a route'
                  : tool.id === 'pick-start' && !canPickStart
                    ? 'Add at least 1 unit to set a start point'
                    : tool.label
              }
              onClick={() => handleToolClick(tool.id)}
            >
              {tool.label}
            </button>
          );
        })}
      </div>

      {activeTool === 'draw-route' && (
        <div className="editor-subbar editor-subbar--column">
          <div className="editor-subbar__row">
            <div className="draw-mode-switch" role="group" aria-label="Route drawing mode">
              <button
                type="button"
                className={`draw-mode-switch__btn${drawMode === 'freehand' ? ' is-active' : ''}`}
                onClick={() => onUpdateRouteDraft?.({ drawMode: 'freehand' })}
              >
                Freehand
              </button>
              <button
                type="button"
                className={`draw-mode-switch__btn${drawMode === 'waypoints' ? ' is-active' : ''}`}
                onClick={() => onUpdateRouteDraft?.({ drawMode: 'waypoints' })}
              >
                Waypoints
              </button>
            </div>

            <label className="editor-subbar__field">
              <span>From</span>
              <select
                value={routeDraft?.fromBaseId || ''}
                onChange={(e) => onUpdateRouteDraft?.({ fromBaseId: e.target.value })}
              >
                <option value="">Select base…</option>
                {bases.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="editor-subbar__field">
              <span>To</span>
              <select
                value={routeDraft?.toBaseId || ''}
                onChange={(e) => onUpdateRouteDraft?.({ toBaseId: e.target.value })}
              >
                <option value="">Select base…</option>
                {bases
                  .filter((b) => b.id !== routeDraft?.fromBaseId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
              </select>
            </label>

            <label className="editor-subbar__field">
              <span>Terrain</span>
              <select
                value={routeDraft?.terrain || 'flat'}
                onChange={(e) => onUpdateRouteDraft?.({ terrain: e.target.value })}
              >
                {TERRAIN_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="editor-subbar__check">
              <input
                type="checkbox"
                checked={Boolean(routeDraft?.oneWay)}
                onChange={(e) => onUpdateRouteDraft?.({ oneWay: e.target.checked })}
              />
              <span>One-way</span>
            </label>

            <span className="editor-subbar__badge">{waypointCount} pts</span>

            {drawMode === 'waypoints' && (
              <button
                type="button"
                className="editor-subbar__btn"
                disabled={waypointCount === 0}
                onClick={() => onUndoRouteWaypoint?.()}
              >
                Undo
              </button>
            )}
            {waypointCount > 0 && (
              <button
                type="button"
                className="editor-subbar__btn"
                onClick={() => onClearRouteWaypoints?.()}
              >
                Clear
              </button>
            )}
            <button
              type="button"
              className="editor-subbar__btn editor-subbar__btn--primary"
              disabled={!canFinishDraft}
              onClick={() => onFinishRouteDraft?.()}
            >
              Finish
            </button>
            <button
              type="button"
              className="editor-subbar__btn"
              onClick={() => onCancelRouteDraft?.()}
            >
              Cancel
            </button>
          </div>
          <div className="editor-subbar__hint-line">
            {drawMode === 'freehand'
              ? 'Drag from a base across the map to draw any curved path; release on target base or click Finish.'
              : 'Click anywhere on the map to place curve points; click target base or Finish to complete.'}
          </div>
        </div>
      )}

      {activeTool === 'pick-start' && (
        <div className="editor-subbar">
          <label className="editor-subbar__field">
            <span>Unit</span>
            <select
              value={selectedStartUnit?.id || ''}
              onChange={(e) => onChangePickStartUnit?.(e.target.value)}
            >
              {unitConfigs.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
          <span className="editor-subbar__hint">
            Click anywhere on the map to place a custom start point.
          </span>
          {selectedStartUnit?.customStartPoint && (
            <button
              type="button"
              className="editor-subbar__btn"
              onClick={() => onClearCustomStart?.(selectedStartUnit.id)}
            >
              Clear Start
            </button>
          )}
        </div>
      )}

      {activeTool === 'add-base' && (
        <div className="editor-subbar">
          <span className="editor-subbar__hint">Click anywhere on the map to place a new base.</span>
        </div>
      )}

      {activeTool === 'move-base' && (
        <div className="editor-subbar">
          <span className="editor-subbar__hint">
            Drag any base pin to reposition it (connected routes snap automatically).
          </span>
        </div>
      )}

      {activeTool === 'delete' && (
        <div className="editor-subbar">
          <span className="editor-subbar__hint editor-subbar__hint--danger">
            Click a base or route on the map to delete it.
          </span>
        </div>
      )}
    </div>
  );
}
