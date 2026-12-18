export function swipeRating(x: number, y: number) {
  if (Math.max(Math.abs(x), Math.abs(y)) < 64) return
  return Math.abs(x) > Math.abs(y) ? (x > 0 ? 3 : 1) : (y > 0 ? 2 : 4)
}
