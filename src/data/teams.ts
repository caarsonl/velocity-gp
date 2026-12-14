import { DriverData, TeamData } from '../types';

export const TEAMS: TeamData[] = [
  {
    id: 'rossa',
    name: 'Scuderia Rossa',
    shortName: 'ROS',
    primaryColor: '#d91e2a',
    secondaryColor: '#1a1a1f',
    accentColor: '#ffd43b',
    performance: 1.015,
  },
  {
    id: 'cobalt',
    name: 'Cobalt Racing',
    shortName: 'COB',
    primaryColor: '#162447',
    secondaryColor: '#e43f5a',
    accentColor: '#ffd166',
    performance: 1.02,
  },
  {
    id: 'papaya',
    name: 'Papaya Dynamics',
    shortName: 'PAP',
    primaryColor: '#ff7b00',
    secondaryColor: '#1b1d24',
    accentColor: '#38bdf8',
    performance: 1.012,
  },
  {
    id: 'silverworks',
    name: 'Apex Silverworks',
    shortName: 'APX',
    primaryColor: '#cfd8dc',
    secondaryColor: '#11161d',
    accentColor: '#00e5c3',
    performance: 1.005,
  },
  {
    id: 'emerald',
    name: 'Emerald Grand Prix',
    shortName: 'EME',
    primaryColor: '#0a5c44',
    secondaryColor: '#0d1915',
    accentColor: '#b7f500',
    performance: 0.992,
  },
  {
    id: 'azure',
    name: 'Azure Motorsport',
    shortName: 'AZU',
    primaryColor: '#1d6ce0',
    secondaryColor: '#121826',
    accentColor: '#ff4d94',
    performance: 0.984,
  },
  {
    id: 'obsidian',
    name: 'Obsidian GP',
    shortName: 'OBS',
    primaryColor: '#22252e',
    secondaryColor: '#0e1015',
    accentColor: '#d4ff00',
    performance: 0.978,
  },
  {
    id: 'nordic',
    name: 'Nordic Aero',
    shortName: 'NOR',
    primaryColor: '#edf2f7',
    secondaryColor: '#1e293b',
    accentColor: '#0ea5e9',
    performance: 0.972,
  },
  {
    id: 'solaris',
    name: 'Solaris Racing',
    shortName: 'SOL',
    primaryColor: '#eab308',
    secondaryColor: '#2e1065',
    accentColor: '#f8fafc',
    performance: 0.965,
  },
  {
    id: 'valkyrie',
    name: 'Valkyrie Motorsport',
    shortName: 'VAL',
    primaryColor: '#7f1d3a',
    secondaryColor: '#141218',
    accentColor: '#f4a261',
    performance: 0.958,
  },
];

// 20 original AI drivers (2 per team)
export const AI_DRIVERS: DriverData[] = [
  { id: 'ai_01', name: 'Marco Bellini', code: 'BEL', number: 16, teamId: 'rossa', helmetColor: '#ff3b3b', skill: 1.01, aggression: 0.82, wetSkill: 0.99 },
  { id: 'ai_02', name: 'Carlos Mendoza', code: 'MEN', number: 55, teamId: 'rossa', helmetColor: '#facc15', skill: 0.995, aggression: 0.75, wetSkill: 0.98 },

  { id: 'ai_03', name: 'Maximus Lind', code: 'LIN', number: 33, teamId: 'cobalt', helmetColor: '#ff6b00', skill: 1.02, aggression: 0.92, wetSkill: 1.02 },
  { id: 'ai_04', name: 'Diego Navarro', code: 'NAV', number: 11, teamId: 'cobalt', helmetColor: '#38bdf8', skill: 0.975, aggression: 0.68, wetSkill: 0.96 },

  { id: 'ai_05', name: 'Lukas Sterling', code: 'STE', number: 4, teamId: 'papaya', helmetColor: '#d9f99d', skill: 1.008, aggression: 0.80, wetSkill: 1.0 },
  { id: 'ai_06', name: 'Oscar Vance', code: 'VAN', number: 81, teamId: 'papaya', helmetColor: '#fb923c', skill: 0.992, aggression: 0.72, wetSkill: 0.98 },

  { id: 'ai_07', name: 'Julian Mercer', code: 'MER', number: 44, teamId: 'silverworks', helmetColor: '#a855f7', skill: 1.012, aggression: 0.78, wetSkill: 1.015 },
  { id: 'ai_08', name: 'George Dalton', code: 'DAL', number: 63, teamId: 'silverworks', helmetColor: '#2dd4bf', skill: 0.99, aggression: 0.81, wetSkill: 0.97 },

  { id: 'ai_09', name: 'Esteban Alarcon', code: 'ALA', number: 14, teamId: 'emerald', helmetColor: '#3b82f6', skill: 1.0, aggression: 0.88, wetSkill: 1.005 },
  { id: 'ai_10', name: 'Liam Gallagher', code: 'GAL', number: 18, teamId: 'emerald', helmetColor: '#4ade80', skill: 0.945, aggression: 0.65, wetSkill: 0.95 },

  { id: 'ai_11', name: 'Pierre Laurent', code: 'LAU', number: 10, teamId: 'azure', helmetColor: '#f472b6', skill: 0.968, aggression: 0.77, wetSkill: 0.97 },
  { id: 'ai_12', name: 'Theo Moreau', code: 'MOR', number: 31, teamId: 'azure', helmetColor: '#60a5fa', skill: 0.958, aggression: 0.84, wetSkill: 0.95 },

  { id: 'ai_13', name: 'Kaito Takahashi', code: 'TAK', number: 22, teamId: 'obsidian', helmetColor: '#facc15', skill: 0.965, aggression: 0.89, wetSkill: 0.96 },
  { id: 'ai_14', name: 'Alexei Volkov', code: 'VOL', number: 27, teamId: 'obsidian', helmetColor: '#ef4444', skill: 0.952, aggression: 0.74, wetSkill: 0.94 },

  { id: 'ai_15', name: 'Mikko Korhonen', code: 'KOR', number: 77, teamId: 'nordic', helmetColor: '#38bdf8', skill: 0.96, aggression: 0.62, wetSkill: 0.985 },
  { id: 'ai_16', name: 'Soren Lindqvist', code: 'LNQ', number: 24, teamId: 'nordic', helmetColor: '#e2e8f0', skill: 0.94, aggression: 0.69, wetSkill: 0.95 },

  { id: 'ai_17', name: 'Mateo Silva', code: 'SIL', number: 23, teamId: 'solaris', helmetColor: '#fbbf24', skill: 0.955, aggression: 0.79, wetSkill: 0.96 },
  { id: 'ai_18', name: 'Noah Bennett', code: 'BEN', number: 2, teamId: 'solaris', helmetColor: '#c084fc', skill: 0.928, aggression: 0.64, wetSkill: 0.92 },

  { id: 'ai_19', name: 'Viktor Novak', code: 'NOV', number: 20, teamId: 'valkyrie', helmetColor: '#f97316', skill: 0.938, aggression: 0.86, wetSkill: 0.94 },
  { id: 'ai_20', name: 'Oliver Hayes', code: 'HAY', number: 87, teamId: 'valkyrie', helmetColor: '#f43f5e', skill: 0.922, aggression: 0.71, wetSkill: 0.93 },
];

export function getTeamById(id: string): TeamData {
  return TEAMS.find((t) => t.id === id) ?? TEAMS[0];
}

export function createPlayerDriver(name: string, teamId: string): DriverData {
  const clean = (name || 'PLAYER').trim();
  const code = clean
    .replace(/[^a-zA-Z]/g, '')
    .slice(0, 3)
    .toUpperCase()
    .padEnd(3, 'X');
  return {
    id: 'player',
    name: clean,
    code,
    number: 1,
    teamId,
    helmetColor: '#ffffff',
    skill: 1.0,
    aggression: 0.8,
    wetSkill: 1.0,
    isPlayer: true,
  };
}
