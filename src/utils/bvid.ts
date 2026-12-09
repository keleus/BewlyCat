// https://socialsisteryi.github.io/bilibili-API-collect/docs/misc/bvid_desc.html
// 新版 aid 可超过 2^53 附近的安全整数范围，计算统一使用 BigInt。
const XOR_CODE = BigInt('23442827791579')
const MAX_AID = BigInt(1) << BigInt(51)
const MASK_CODE = MAX_AID - BigInt(1)
const BASE = BigInt(58)
const ALPHABET = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf'
const BVID_LENGTH = 12

export function av2bv(aid: number | string | bigint): string {
  const bytes = ['B', 'V', '1', '0', '0', '0', '0', '0', '0', '0', '0', '0']
  let index = bytes.length - 1
  let tmp = (MAX_AID | BigInt(aid)) ^ XOR_CODE
  while (tmp > 0) {
    bytes[index] = ALPHABET[Number(tmp % BASE)]
    tmp = tmp / BASE
    index--
  }
  ;[bytes[3], bytes[9]] = [bytes[9], bytes[3]]
  ;[bytes[4], bytes[7]] = [bytes[7], bytes[4]]
  return bytes.join('')
}

export function bv2av(bvid: string): number | undefined {
  if (bvid.length !== BVID_LENGTH || !bvid.startsWith('BV1')) return undefined

  const chars = bvid.split('')
  ;[chars[3], chars[9]] = [chars[9], chars[3]]
  ;[chars[4], chars[7]] = [chars[7], chars[4]]

  let tmp = BigInt(0)
  for (let i = 3; i < BVID_LENGTH; i++) {
    const digit = ALPHABET.indexOf(chars[i])
    if (digit < 0) return undefined
    tmp = tmp * BASE + BigInt(digit)
  }

  const aidBigInt = (tmp & MASK_CODE) ^ XOR_CODE
  if (aidBigInt <= BigInt(0) || aidBigInt > BigInt(Number.MAX_SAFE_INTEGER)) return undefined

  // 反向编码自检，确保非标准或未来格式的 BV 号不会解出错误的 aid。
  if (av2bv(aidBigInt) !== bvid) return undefined

  return Number(aidBigInt)
}
