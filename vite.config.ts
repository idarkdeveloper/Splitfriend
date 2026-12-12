import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The app's version lives in one place, the Android build file, and is baked into the web code from there.
const version = /versionName "([^"]+)"/.exec(readFileSync('android/app/build.gradle', 'utf8'))?.[1] ?? '0'

export default defineConfig({ plugins: [react()], define: { __APP_VERSION__: JSON.stringify(version) } })
