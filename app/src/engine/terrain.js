// Pure JavaScript route-level terrain modifiers (zero DOM, React, or OpenLayers imports).

export const TERRAIN_MODIFIERS = {
  ridge: {
    type: 'ridge',
    label: 'Ridge',
    speedMultiplier: 0.85,
    fatigueMultiplier: 1.25,
    defenseBonus: 0.15,
    visionBonus: 0.1,
  },
  slope: {
    type: 'slope',
    label: 'Slope',
    speedMultiplier: 0.95,
    fatigueMultiplier: 1.1,
    defenseBonus: 0.05,
    visionBonus: 0.0,
  },
  valley: {
    type: 'valley',
    label: 'Valley',
    speedMultiplier: 1.1,
    fatigueMultiplier: 0.9,
    defenseBonus: 0.0,
    visionBonus: 0.0,
  },
  flat: {
    type: 'flat',
    label: 'Flat',
    speedMultiplier: 1.0,
    fatigueMultiplier: 1.0,
    defenseBonus: 0.0,
    visionBonus: 0.0,
  },
};

export const NEUTRAL_TERRAIN = {
  type: 'neutral',
  label: 'Neutral (Survey)',
  speedMultiplier: 1.0,
  fatigueMultiplier: 1.0,
  defenseBonus: 0.0,
  visionBonus: 0.0,
};

/**
 * Returns active terrain modifiers for a route terrain type and simulation mode.
 * In Peaceful Survey Mode, all terrain modifiers are neutral (1.0x / +0%).
 */
export function getTerrainModifiers(terrainType, mode = 'wargame') {
  if (mode === 'peaceful') {
    return { ...NEUTRAL_TERRAIN };
  }
  return { ...(TERRAIN_MODIFIERS[terrainType] || NEUTRAL_TERRAIN) };
}
