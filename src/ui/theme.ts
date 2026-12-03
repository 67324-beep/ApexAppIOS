// Single source of truth for the look of the app (mirrored in design/tokens.json).
// Dark "OLED" palette; every text colour below passes 4.5:1 on `surface`.
export const T = {
  bg: {
    canvas: '#05070B',
    surface: '#10141C',
    elevated: '#1A202B',
    border: 'rgba(255,255,255,0.08)',
  },
  text: {
    primary: '#F3F6FA',
    secondary: '#A7B1C2',
    muted: '#8A94A6',
  },
  recovery: { green: '#2FE58A', yellow: '#FFC53D', red: '#FF5C77' },
  effort: '#3BA4FF',
  sleep: '#9B8CFF',
  temp: '#FF9F5A',
  tempSoft: '#7A5A44',
  oxygen: '#4FD1E8',
  heart: '#FF6B8A',
  stage: { deep: '#5B4BFF', light: '#7FB2FF', rem: '#C08CFF', awake: '#FF9DB0' },
  tint: { good: '#123A28', bad: '#3D1820' },
  action: '#2563EB',
  danger: '#FF5C77',
  space: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  radius: { card: 20, tile: 16, pill: 999, button: 14 },
  font: {
    hero: { fontSize: 34, lineHeight: 40, fontWeight: '800' as const },
    title: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const },
    section: { fontSize: 17, lineHeight: 22, fontWeight: '700' as const },
    value: { fontSize: 24, lineHeight: 30, fontWeight: '700' as const },
    body: { fontSize: 16, lineHeight: 22, fontWeight: '400' as const },
    label: { fontSize: 14, lineHeight: 19, fontWeight: '600' as const },
    caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  },
};

export type RecoveryColorKey = keyof typeof T.recovery;
