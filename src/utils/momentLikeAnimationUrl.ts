// 仅允许 B 站已知静态/图片 CDN 节点，拒绝根域、任意未知子域与自定义端口。
const TRUSTED_LIKE_ANIMATION_HOST_RE = /^(?:i[0-9]|s[0-9]|static|archive)\.(?:hdslb|biliimg)\.com$/i
const TRUSTED_LIKE_ANIMATION_PATH_RE = /\.(?:bin|svga)$/i

/**
 * 仅允许可信 B 站图片 CDN 的 HTTPS SVGA 资源，拒绝任意外域、非 HTTPS、自定义端口与带凭据地址。
 */
export function normalizeMomentLikeAnimationUrl(url?: string | null): string {
  const raw = typeof url === 'string' ? url.trim() : ''
  if (!raw) return ''

  try {
    const candidate = raw.startsWith('//') ? `https:${raw}` : raw
    const parsed = new URL(candidate)
    if (parsed.username || parsed.password) return ''
    if (parsed.protocol === 'http:') parsed.protocol = 'https:'
    if (parsed.protocol !== 'https:') return ''
    if (parsed.port) return ''
    if (!TRUSTED_LIKE_ANIMATION_HOST_RE.test(parsed.hostname)) return ''
    if (!TRUSTED_LIKE_ANIMATION_PATH_RE.test(parsed.pathname)) return ''
    return parsed.href
  } catch {
    return ''
  }
}
