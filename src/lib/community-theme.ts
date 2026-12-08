export const THEME_IDS = ['pink', 'blue', 'green', 'purple', 'orange'] as const
export type ThemeId = typeof THEME_IDS[number]
export const THEME_NAMES: Record<ThemeId, string> = {
  pink: '핑크', blue: '블루', green: '그린', purple: '퍼플', orange: '오렌지',
}

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && THEME_IDS.some(id => id === value)
}

type Palette = {
  background: string; foreground: string; primary: string; secondary: string
  border: string; chart: string; muted: string
  darkBackground: string; darkCard: string; darkSecondary: string; darkPrimary: string
}

export const PALETTES: Record<ThemeId, Palette> = {
  pink: {
    background: '#FFEEF4', foreground: '#2D1B22', primary: '#AD365E', secondary: '#FCE7EF',
    border: '#F7D1E0', chart: '#EE809F', muted: '#70545F',
    darkBackground: '#2A151F', darkCard: '#3A222C', darkSecondary: '#4A2B38', darkPrimary: '#EE809F',
  },
  blue: {
    background: '#EFF6FF', foreground: '#172554', primary: '#1D4ED8', secondary: '#DBEAFE',
    border: '#BFDBFE', chart: '#60A5FA', muted: '#475569',
    darkBackground: '#0F172A', darkCard: '#17233A', darkSecondary: '#1E3151', darkPrimary: '#93C5FD',
  },
  green: {
    background: '#F0FDF4', foreground: '#143322', primary: '#166534', secondary: '#DCFCE7',
    border: '#BBF7D0', chart: '#4ADE80', muted: '#486052',
    darkBackground: '#101F17', darkCard: '#192D21', darkSecondary: '#243D2D', darkPrimary: '#86EFAC',
  },
  purple: {
    background: '#FAF5FF', foreground: '#35174D', primary: '#7E22CE', secondary: '#F3E8FF',
    border: '#E9D5FF', chart: '#C084FC', muted: '#665370',
    darkBackground: '#22132D', darkCard: '#30203F', darkSecondary: '#402953', darkPrimary: '#D8B4FE',
  },
  orange: {
    background: '#FFF7ED', foreground: '#431C0D', primary: '#C2410C', secondary: '#FFEDD5',
    border: '#FED7AA', chart: '#FB923C', muted: '#75513D',
    darkBackground: '#29180F', darkCard: '#38261B', darkSecondary: '#4B3323', darkPrimary: '#FDBA74',
  },
}

function mix(start: string, end: string, amount: number): string {
  const rgb = [1, 3, 5].map(offset =>
    Math.round(parseInt(start.slice(offset, offset + 2), 16) * (1 - amount) +
      parseInt(end.slice(offset, offset + 2), 16) * amount).toString(16).padStart(2, '0'))
  return '#' + rgb.join('')
}

export function heatmapLevel(percentage: number): number {
  return Number.isFinite(percentage) ? Math.ceil(Math.max(0, Math.min(100, percentage)) / 10) : 0
}

export function themeVariables(theme: ThemeId, dark = false): Record<string, string> {
  const p = PALETTES[theme]
  const background = dark ? p.darkBackground : p.background
  const foreground = dark ? '#F8FAFC' : p.foreground
  const card = dark ? p.darkCard : '#FFFFFF'
  const primary = dark ? p.darkPrimary : p.primary
  const secondary = dark ? p.darkSecondary : p.secondary
  const variables: Record<string, string> = {
    background, foreground, card, 'card-foreground': foreground,
    popover: card, 'popover-foreground': foreground,
    primary, 'primary-foreground': dark ? p.darkBackground : '#FFFFFF',
    secondary, 'secondary-foreground': primary,
    muted: secondary, 'muted-foreground': dark ? '#CBD5E1' : p.muted,
    accent: secondary, 'accent-foreground': primary,
    border: dark ? mix(p.darkSecondary, p.darkPrimary, .3) : p.border,
    input: primary, ring: primary,
    sidebar: background, 'sidebar-foreground': foreground,
    'sidebar-primary': primary, 'sidebar-primary-foreground': dark ? p.darkBackground : '#FFFFFF',
    'sidebar-accent': secondary, 'sidebar-accent-foreground': primary,
    'sidebar-border': dark ? mix(p.darkSecondary, p.darkPrimary, .3) : p.border,
    'sidebar-ring': primary,
  }
  for (let i = 1; i <= 5; i++) {
    variables['chart-' + i] = mix(secondary, dark ? primary : p.chart, (6 - i) / 5)
  }
  const pinkSteps = ['#FFF9FB', '#FFF3F7', '#FFEEF4', '#FDE1E9', '#FACDD9', '#F6B5C7', '#F29BB3', '#EE809F', '#EB6D94', '#E85D8C']
  variables['heatmap-0'] = card
  for (let i = 1; i <= 10; i++) {
    variables['heatmap-' + i] = theme === 'pink' && !dark
      ? pinkSteps[i - 1]
      : mix(background, primary, i / 10)
  }
  return Object.fromEntries(Object.entries(variables).map(([key, value]) => ['--' + key, value]))
}

function declarations(theme: ThemeId, dark: boolean) {
  return Object.entries(themeVariables(theme, dark)).map(([key, value]) => key + ':' + value).join(';')
}

// Only application-owned IDs and hex palettes enter these style rules.
export function communityThemeCss(theme: ThemeId): string {
  return ':root{' + declarations(theme, false) + '}.dark{' + declarations(theme, true) + '}'
}

export function previewThemeCss(): string {
  return THEME_IDS.map(theme => {
    const selector = '[data-theme-preview="' + theme + '"]'
    return selector + '{' + declarations(theme, false) + '}.dark ' + selector + ',' + selector + '.dark{' + declarations(theme, true) + '}'
  }).join('')
}

export function usesCommunityTheme(path: string): boolean {
  return path.startsWith('/app/') && !/^\/app\/(operator|community)(\/|$)/.test(path)
}
