import { sendMessage } from '~/utils/messaging'

export const GET_LATEST_GITHUB_RELEASE_MESSAGE = 'bewly-cat:github-release:get-latest'
export const GITHUB_RELEASE_CACHE_STORAGE_KEY = 'githubReleaseCheck:v1'
export const GITHUB_LATEST_RELEASE_API_URL =
  'https://api.github.com/repos/keleus/BewlyCat/releases/latest'
export const GITHUB_RELEASE_CACHE_TTL_MS = 24 * 60 * 60 * 1000

export interface GitHubReleaseCheckResult {
  latestTag: string | null
}

const RELEASE_TAG_PATTERN = /^v?\d+(?:\.\d+){1,3}(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/
const MAX_RELEASE_TAG_LENGTH = 64

export function isValidReleaseTag(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_RELEASE_TAG_LENGTH &&
    RELEASE_TAG_PATTERN.test(value)
  )
}

export function isNewReleaseAvailable(
  latestTag: string | null | undefined,
  currentVersion: string,
): boolean {
  if (!isValidReleaseTag(latestTag)) return false
  const normalizedCurrent = currentVersion.startsWith('v') ? currentVersion : `v${currentVersion}`
  return latestTag !== normalizedCurrent
}

export async function getLatestGitHubRelease(): Promise<string | null> {
  const result = await sendMessage<undefined, GitHubReleaseCheckResult | undefined>(
    GET_LATEST_GITHUB_RELEASE_MESSAGE,
  )
  return isValidReleaseTag(result?.latestTag) ? result.latestTag : null
}
