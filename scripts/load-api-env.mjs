import { loadEnvFile } from 'node:process'

// Compose already supplies the API environment through env_file.
if (process.env.READER_SKIP_ENV_FILE !== '1') {
  try {
    loadEnvFile(new URL('../.env', import.meta.url))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}
