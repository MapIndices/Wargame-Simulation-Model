import './DiplomacyMatrix.css';

export default function DiplomacyMatrix({
  bases = [],
  baseRelations = {},
  disabled = false,
  onChangeRelation,
}) {
  if (bases.length < 2) {
    return (
      <div className="diplo-card">
        <div className="diplo-card__head">
          <h4>Base Diplomacy Matrix</h4>
        </div>
        <p className="diplo-card__empty">
          Add at least 2 bases to configure directed Friendly / Hostile stances.
        </p>
      </div>
    );
  }

  return (
    <div className="diplo-card">
      <div className="diplo-card__head">
        <h4>Base Diplomacy Matrix</h4>
        <span className="diplo-card__hint">Asymmetric · row → column</span>
      </div>

      <div className="diplo-scroll">
        <table className="diplo-table">
          <thead>
            <tr>
              <th className="diplo-table__corner">From ↓ / To →</th>
              {bases.map((colBase) => (
                <th key={colBase.id} title={colBase.name}>
                  <span className="diplo-base-head">
                    <span
                      className="diplo-base-dot"
                      style={{ backgroundColor: colBase.color || '#007aff' }}
                    />
                    <span className="diplo-base-name">{colBase.name}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bases.map((rowBase) => (
              <tr key={rowBase.id}>
                <th scope="row" title={rowBase.name}>
                  <span className="diplo-base-head diplo-base-head--row">
                    <span
                      className="diplo-base-dot"
                      style={{ backgroundColor: rowBase.color || '#007aff' }}
                    />
                    <span className="diplo-base-name">{rowBase.name}</span>
                  </span>
                </th>
                {bases.map((colBase) => {
                  const isSelf = rowBase.id === colBase.id;
                  const stance = isSelf
                    ? 'friendly'
                    : baseRelations?.[rowBase.id]?.[colBase.id] === 'friendly'
                      ? 'friendly'
                      : 'hostile';
                  const reverseStance = isSelf
                    ? 'friendly'
                    : baseRelations?.[colBase.id]?.[rowBase.id] === 'friendly'
                      ? 'friendly'
                      : 'hostile';
                  const isAsymmetric = !isSelf && stance !== reverseStance;

                  if (isSelf) {
                    return (
                      <td key={colBase.id}>
                        <span className="diplo-chip diplo-chip--self">Self</span>
                      </td>
                    );
                  }

                  const nextStance = stance === 'friendly' ? 'hostile' : 'friendly';
                  return (
                    <td key={colBase.id}>
                      <button
                        type="button"
                        disabled={disabled}
                        className={`diplo-chip diplo-chip--${stance}${
                          isAsymmetric ? ' is-asymmetric' : ''
                        }`}
                        title={
                          isAsymmetric
                            ? `${rowBase.name} → ${colBase.name} is ${stance} (reverse is ${reverseStance}). Click to flip.`
                            : `${rowBase.name} → ${colBase.name} is ${stance}. Click to flip.`
                        }
                        onClick={() => onChangeRelation?.(rowBase.id, colBase.id, nextStance)}
                      >
                        {stance === 'friendly' ? 'Friendly' : 'Hostile'}
                        {isAsymmetric ? ' *' : ''}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="diplo-card__note">
        * Any shot fired (hit or miss) flips the target base to Hostile toward the attacker.
      </p>
    </div>
  );
}
