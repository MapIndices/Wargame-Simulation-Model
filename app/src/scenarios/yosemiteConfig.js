// Unit class presets and 1-click Demo Presets for Yosemite Valley (meters & m/s).

export const UNIT_PRESETS = {
  scout: {
    id: 'scout',
    label: 'Scout (Light)',
    preset: 'scout',
    speed: 4.0,
    stamina: 100,
    health: 80,
    fatigue: 1.0,
    detectionRange: 450,
    attack: 45,
    defense: 40,
  },
  infantry: {
    id: 'infantry',
    label: 'Infantry (Balanced)',
    preset: 'infantry',
    speed: 2.8,
    stamina: 100,
    health: 100,
    fatigue: 1.3,
    detectionRange: 300,
    attack: 65,
    defense: 65,
  },
  heavy: {
    id: 'heavy',
    label: 'Heavy (Armored)',
    preset: 'heavy',
    speed: 2.0,
    stamina: 100,
    health: 100,
    fatigue: 1.8,
    detectionRange: 200,
    attack: 85,
    defense: 90,
  },
};

export function createProfileFromPreset(presetId) {
  const base = UNIT_PRESETS[presetId] || UNIT_PRESETS.infantry;
  return {
    preset: base.id,
    speed: base.speed,
    stamina: base.stamina,
    health: base.health,
    fatigue: base.fatigue,
    detectionRange: base.detectionRange,
    attack: base.attack,
    defense: base.defense,
  };
}

export const DEMO_PRESETS = [
  {
    id: 'normal-peaceful',
    label: 'Normal Peaceful March',
    description: 'Peaceful Survey Mode comparing two walking speeds across Yosemite Valley.',
    mode: 'peaceful',
    forcedRoutes: { A: 'valley-floor', B: 'north-slope' },
    profiles: {
      A: { ...createProfileFromPreset('infantry'), speed: 3.0, fatigue: 1.2 },
      B: { ...createProfileFromPreset('infantry'), speed: 2.0, fatigue: 1.2 },
    },
  },
  {
    id: 'exhaustion-test',
    label: 'Rest & Recovery Test',
    description: 'High fatigue triggers half-pace at <= 30 stamina, then halts to rest and recover.',
    mode: 'peaceful',
    forcedRoutes: { A: 'valley-floor', B: 'south-slope' },
    profiles: {
      A: { ...createProfileFromPreset('infantry'), speed: 4.0, stamina: 40, fatigue: 4.0 },
      B: { ...createProfileFromPreset('infantry'), speed: 3.0, stamina: 100, fatigue: 1.0 },
    },
  },
  {
    id: 'scout-vs-heavy',
    label: 'Scout vs. Heavy Skirmish',
    description: 'War-Game clash highlighting ambush bonus, terrain, morale, and skirmish to defeat.',
    mode: 'wargame',
    forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    profiles: {
      A: createProfileFromPreset('scout'),
      B: createProfileFromPreset('heavy'),
    },
  },
  {
    id: 'equal-tie',
    label: 'Equal-Stats Tie Skirmish',
    description: 'Identical Infantry units fight to simultaneous mutual defeat (tie, 0 points).',
    mode: 'wargame',
    forcedRoutes: { A: 'valley-floor', B: 'valley-floor' },
    profiles: {
      A: createProfileFromPreset('infantry'),
      B: createProfileFromPreset('infantry'),
    },
  },
  {
    id: 'duplicate-head-on',
    label: 'Duplicate Route Head-On',
    description: 'Forces both units onto North Ridge (solid/dashed overlap + ridge modifiers).',
    mode: 'wargame',
    forcedRoutes: { A: 'north-ridge', B: 'north-ridge' },
    profiles: {
      A: createProfileFromPreset('infantry'),
      B: createProfileFromPreset('scout'),
    },
  },
];
