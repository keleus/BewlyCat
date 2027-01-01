const TRUSTED_LIKE_ANIMATION_HOST_RE = /^(?:[a-z0-9-]+\.)?(?:hdslb|biliimg)\.com$/i
const TRUSTED_LIKE_ANIMATION_PATH_RE = /\.(?:bin|svga)$/i

/**
 * 仅允许可信 B 站图片 CDN 的 HTTPS SVGA 资源，拒绝任意外域、非 HTTPS 与带凭据地址。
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
    if (!TRUSTED_LIKE_ANIMATION_HOST_RE.test(parsed.hostname)) return ''
    if (!TRUSTED_LIKE_ANIMATION_PATH_RE.test(parsed.pathname)) return ''
    return parsed.href
  } catch {
    return ''
  }
}
