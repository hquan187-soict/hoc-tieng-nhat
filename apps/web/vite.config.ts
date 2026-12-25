import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// theme.test.ts reads the real stylesheet, which vitest empties unless css is on.
export default defineConfig({ plugins: [react()], test: { css: true } })
