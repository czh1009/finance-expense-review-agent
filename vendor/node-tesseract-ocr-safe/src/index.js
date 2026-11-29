const { execFile } = require('child_process')

const OCR_OPTIONS = ['tessdata-dir', 'user-words', 'user-patterns', 'psm', 'oem', 'dpi']

function recognize(input, config = {}) {
  if (typeof input !== 'string' || /^[a-z]+:\/\//i.test(input)) {
    return Promise.reject(new Error('UNSUPPORTED_INPUT: only local file paths are allowed'))
  }
  const binary = config.binary || 'tesseract'
  return run(binary, [input, 'stdout', ...buildOptions(config)], config)
}

function buildOptions(config) {
  const args = []
  for (const [key, value] of Object.entries(config)) {
    if (key === 'debug' || key === 'presets' || key === 'binary') {
      continue
    }
    if (key === 'lang') {
      args.push('-l', String(value))
    } else if (OCR_OPTIONS.includes(key)) {
      args.push(`--${key}`, String(value))
    } else {
      args.push('-c', `${key}=${String(value)}`)
    }
  }
  if (Array.isArray(config.presets)) {
    args.push(...config.presets.map(String))
  }
  return args
}

function run(binary, args, config) {
  return new Promise((resolve, reject) => {
    execFile(binary, args, (error, stdout, stderr) => {
      if (config.debug && stderr) {
        console.debug(stderr)
      }
      if (error) {
        reject(error)
        return
      }
      resolve(stdout)
    })
  })
}

module.exports = { recognize }
