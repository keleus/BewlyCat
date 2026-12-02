/** Prefix sums of row heights, including the gap after each row. */
export class CardRowMetrics {
  private tree = new Float64Array(1)
  private heights: number[] = []

  reset(heights: number[]) {
    this.heights = heights.slice()
    const length = this.heights.length
    this.tree = new Float64Array(length + 1)
    for (let index = 1; index <= length; index++) {
      this.tree[index] += this.heights[index - 1]
      const parent = index + (index & -index)
      if (parent <= length) this.tree[parent] += this.tree[index]
    }
  }

  append(extraHeights: number[]) {
    if (!extraHeights.length) return
    const oldLength = this.heights.length
    const newLength = oldLength + extraHeights.length
    for (let i = 0; i < extraHeights.length; i++) this.heights.push(extraHeights[i])
    const requiredTreeLength = newLength + 1
    if (requiredTreeLength > this.tree.length) {
      let nextCapacity = Math.max(16, this.tree.length)
      while (nextCapacity < requiredTreeLength) nextCapacity *= 2
      const nextTree = new Float64Array(nextCapacity)
      if (oldLength > 0) nextTree.set(this.tree.subarray(0, oldLength + 1))
      this.tree = nextTree
    }
    // Existing entries 1..oldLength keep their exact subtree ranges;
    // compute only newly appended indices from their disjoint Fenwick children.
    for (let index = oldLength + 1; index <= newLength; index++) {
      let sum = this.heights[index - 1]
      const lower = index - (index & -index)
      for (let child = index - 1; child > lower; child -= child & -child) sum += this.tree[child]
      this.tree[index] = sum
    }
  }

  set(row: number, height: number): boolean {
    const previous = this.heights[row]
    if (previous === undefined || Math.abs(previous - height) < 0.5) return false
    this.heights[row] = height
    const length = this.heights.length
    for (let index = row + 1; index <= length; index += index & -index)
      this.tree[index] += height - previous
    return true
  }

  offset(row: number): number {
    let result = 0
    for (let index = Math.min(row, this.heights.length); index > 0; index -= index & -index)
      result += this.tree[index]
    return result
  }

  /** Find a row in O(log n), without scanning the previously loaded feed. */
  rowAt(offset: number): number {
    const length = this.heights.length
    let row = 0
    let sum = 0
    let step = 1
    while (step * 2 <= length) step *= 2
    for (; step > 0; step = Math.floor(step / 2)) {
      const next = row + step
      if (next <= length && sum + this.tree[next] <= offset) {
        row = next
        sum += this.tree[next]
      }
    }
    return Math.min(row, Math.max(0, length - 1))
  }
}
