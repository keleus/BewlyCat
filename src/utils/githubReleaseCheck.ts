import { sendMessage } from '~/utils/messaging'

export const GET_LATEST_GITHUB_RELEASE_MESSAGE = 'bewly-cat:github-release:get-latest'

export interface GitHubReleaseCheckResult {
  latestTag: string | null
}

// 与仓库稳定版发布标签（如 v1.8.10）一致，仅接受纯数字分段版本，排除预发布与畸形字符串。
const STABLE_RELEASE_TAG_PATTERN = /^v?(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){1,3}$/
const MAX_RELEASE_TAG_LENGTH = 64

function parseStableVersionParts(value: unknown): number[] | null {
  if (
    typeof value !== 'string' ||
    value.length > MAX_RELEASE_TAG_LENGTH ||
    !STABLE_RELEASE_TAG_PATTERN.test(value)
  ) {
    return null
  }
  const parts = value.replace(/^v/, '').split('.').map(Number)
  return parts.every((part) => Number.isSafeInteger(part)) ? parts : null
}

export function isValidReleaseTag(value: unknown): value is string {
  return parseStableVersionParts(value) !== null
}

/** 仅当远端稳定版版本号严格高于当前安装版本时返回 true。 */
export function isNewReleaseAvailable(
  latestTag: string | null | undefined,
  currentVersion: string,
): boolean {
  const remoteParts = parseStableVersionParts(latestTag)
  const currentParts = parseStableVersionParts(currentVersion)
  if (!remoteParts || !currentParts) return false

  const length = Math.max(remoteParts.length, currentParts.length)
  for (let i = 0; i < length; i++) {
    const diff = (remoteParts[i] ?? 0) - (currentParts[i] ?? 0)
    if (diff !== 0) return diff > 0
  }
  return false
}

export async function getLatestGitHubRelease(): Promise<string | null> {
  const result = await sendMessage<undefined, GitHubReleaseCheckResult | undefined>(
    GET_LATEST_GITHUB_RELEASE_MESSAGE,
  )
  return isValidReleaseTag(result?.latestTag) ? result.latestTag : null
}
