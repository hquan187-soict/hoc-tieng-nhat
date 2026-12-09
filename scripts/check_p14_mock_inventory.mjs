import { readFileSync } from 'node:fs'
import { checkMockReview } from '../packages/content/src/mock-review.ts'

const path = process.argv[2]
if (!path || process.argv.length !== 3) {
  console.error('Usage: node scripts/check_p14_mock_inventory.mjs path/to/inventory.json')
  process.exitCode = 2
} else {
  const result = checkMockReview(JSON.parse(readFileSync(path, 'utf8')))
  console.log(JSON.stringify(result, null, 2))
  if (result.issues.length) process.exitCode = 1
}
