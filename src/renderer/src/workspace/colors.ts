export interface RolePalette {
  accent: string
  bg: string
  fg: string
  border: string
  label: string
}

const LABELS = ['靛蓝', '青绿', '琥珀', '玫红', '湛蓝', '紫罗兰', '松绿', '赤陶']

// 使用 CSS 变量驱动，自动适配浅色与深色模式，并确保两种模式下文字对比度 >= 4.5:1。
export const ROLE_COLORS: RolePalette[] = LABELS.map((label, i) => ({
  accent: `var(--role-${i}-accent)`,
  bg: `var(--role-${i}-bg)`,
  fg: `var(--role-${i}-fg)`,
  border: `var(--role-${i}-border)`,
  label
}))

export const PENDING_COLOR: RolePalette = {
  accent: 'var(--role-pending-accent)',
  bg: 'var(--role-pending-bg)',
  fg: 'var(--role-pending-fg)',
  border: 'var(--role-pending-border)',
  label: '待确认'
}

export function roleColor(index: number): RolePalette {
  const safe = Number.isInteger(index)
    ? ((index % ROLE_COLORS.length) + ROLE_COLORS.length) % ROLE_COLORS.length
    : 0
  return ROLE_COLORS[safe]
}
