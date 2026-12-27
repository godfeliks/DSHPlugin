import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const packageDir = dirname(fileURLToPath(import.meta.url))
const monitorScript = join(packageDir, 'python', 'douyin_ai_break.py')
const shutdownTimeoutMs = 8000

/** Cordis function-plugin name. */
export const name = 'douyin-ai-break'

function stringArray(value) {
  return Array.isArray(value)
    ? value.filter((entry) => typeof entry === 'string' && entry.length > 0)
    : []
}

function parsePythonVersion(output) {
  const match = /Python\s+(\d+)\.(\d+)(?:\.(\d+))?/.exec(output)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  if (major < 3 || (major === 3 && minor < 10)) return null
  return match[0]
}

function probePython(command, prefixArgs) {
  if (!command) return null
  let result
  try {
    result = spawnSync(command, [...prefixArgs, '--version'], {
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
    })
  } catch {
    return null
  }
  if (!result.error) {
    if (result.status !== 0) return null
    const output = `${result.stdout || ''}\n${result.stderr || ''}`
    const version = parsePythonVersion(output)
    return version ? { version, pipeAvailable: true } : null
  }

  // A confined Windows host may deny Node's pipe creation while still
  // allowing a normal child process launch. Retry without capturing output
  // and let the version check itself decide via the exit code.
  if (result.error.code === 'EPERM' || result.error.code === 'EACCES') {
    const probeCode =
      'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)'
    try {
      const fallback = spawnSync(command, [...prefixArgs, '-c', probeCode], {
        stdio: 'ignore',
        timeout: 4000,
        windowsHide: true,
      })
      if (!fallback.error && fallback.status === 0) {
        return { version: 'Python 3.10+', pipeAvailable: false }
      }
    } catch {
      return null
    }
  }
  return null
}

function childDirectories(parent, pattern) {
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

function pythonCandidates() {
  const candidates = []
  const seen = new Set()

  const addCommand = (command, prefixArgs = [], source = command) => {
    if (!command) return
    const key = `${command}\u0000${prefixArgs.join('\u0000')}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ command, prefixArgs, source })
  }

  const addFile = (file, prefixArgs = [], source = file) => {
    if (file && existsSync(file)) addCommand(file, prefixArgs, source)
  }

  const isWindows = process.platform === 'win32'

  // DSH Desktop provisions its own Python runtime under ~/.dsh/dsh-runtimes.
  const runtimesRoot = join(homedir(), '.dsh', 'dsh-runtimes')
  for (const runtime of childDirectories(runtimesRoot, /./).sort().reverse()) {
    const base = join(runtimesRoot, runtime, 'dependencies', 'python')
    if (isWindows) {
      addFile(join(base, 'python.exe'), [], 'DSH runtime')
      addFile(join(base, 'bin', 'python.exe'), [], 'DSH runtime')
    } else {
      addFile(join(base, 'bin', 'python3'), [], 'DSH runtime')
      addFile(join(base, 'bin', 'python'), [], 'DSH runtime')
      addFile(join(base, 'python3'), [], 'DSH runtime')
    }
  }

  const condaPrefix = process.env.CONDA_PREFIX
  if (condaPrefix) {
    addFile(
      isWindows ? join(condaPrefix, 'python.exe') : join(condaPrefix, 'bin', 'python'),
      [],
      'CONDA_PREFIX',
    )
  }
  const virtualEnv = process.env.VIRTUAL_ENV
  if (virtualEnv) {
    addFile(
      isWindows
        ? join(virtualEnv, 'Scripts', 'python.exe')
        : join(virtualEnv, 'bin', 'python'),
      [],
      'VIRTUAL_ENV',
    )
  }

  if (isWindows) {
    const localAppData = process.env.LOCALAPPDATA
    if (localAppData) {
      const root = join(localAppData, 'Programs', 'Python')
      for (const folder of childDirectories(root, /^Python\d+/i).sort().reverse()) {
        addFile(join(root, folder, 'python.exe'), [], 'installed Python')
      }
    }
    for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
      if (!root) continue
      for (const folder of childDirectories(root, /^Python\d+/i).sort().reverse()) {
        addFile(join(root, folder, 'python.exe'), [], 'installed Python')
      }
    }
    for (const folder of childDirectories('C:\\', /^Python\d+/i).sort().reverse()) {
      addFile(join('C:\\', folder, 'python.exe'), [], 'installed Python')
    }
    addCommand('py', ['-3'], 'Python launcher')
    addCommand('python', [], 'PATH')
  } else {
    addCommand('python3', [], 'PATH')
    addCommand('python', [], 'PATH')
  }

  return candidates
}

function resolvePython(config, logger) {
  const configuredPath =
    typeof config.pythonPath === 'string' ? config.pythonPath.trim() : ''
  const configuredArgs = stringArray(config.pythonArgs)

  if (configuredPath) {
    const probe = probePython(configuredPath, configuredArgs)
    if (!probe) {
      throw new Error(
        `Python 3.10+ was not found at the configured pythonPath "${configuredPath}". ` +
          'Set a working interpreter in the douyin-ai-break plugin config or remove pythonPath to use auto-discovery.',
      )
    }
    return {
      command: configuredPath,
      prefixArgs: configuredArgs,
      version: probe.version,
      pipeAvailable: probe.pipeAvailable,
      source: 'config.pythonPath',
    }
  }

  const environmentPython = (process.env.DOUYIN_AI_BREAK_PYTHON || '').trim()
  if (environmentPython) {
    const probe = probePython(environmentPython, [])
    if (probe) {
      return {
        command: environmentPython,
        prefixArgs: [],
        version: probe.version,
        pipeAvailable: probe.pipeAvailable,
        source: 'DOUYIN_AI_BREAK_PYTHON',
      }
    }
    logger.warn(
      'DOUYIN_AI_BREAK_PYTHON ("%s") is not a working Python 3.10+ interpreter; using auto-discovery.',
      environmentPython,
    )
  }

  for (const candidate of pythonCandidates()) {
    const probe = probePython(candidate.command, candidate.prefixArgs)
    if (probe) {
      return {
        ...candidate,
        version: probe.version,
        pipeAvailable: probe.pipeAvailable,
      }
    }
  }

  throw new Error(
    'No usable Python 3.10+ interpreter was found for the Douyin AI Break plugin. ' +
      'Install Python 3 or set the douyin-ai-break plugin config option "pythonPath" ' +
      '(with optional "pythonArgs"), or set DOUYIN_AI_BREAK_PYTHON before starting DSH.',
  )
}

function pipeLines(stream, write) {
  if (!stream) return
  let buffer = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    buffer += chunk
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim()) write(line)
    }
  })
  stream.on('end', () => {
    if (buffer.trim()) write(buffer)
    buffer = ''
  })
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    let done = false
    const finish = (exited) => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.removeListener('exit', onExit)
      resolve(exited)
    }
    const onExit = () => finish(true)
    const timer = setTimeout(() => finish(false), timeoutMs)
    child.once('exit', onExit)
  })
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function killProcessTree(child) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    const result = spawnSync(
      'taskkill',
      ['/PID', String(child.pid), '/T', '/F'],
      { stdio: 'ignore', windowsHide: true },
    )
    if (result.error || result.status !== 0) {
      try {
        child.kill('SIGKILL')
      } catch {
        // The process may already be gone.
      }
    }
    return
  }
  try {
    child.kill('SIGKILL')
  } catch {
    // The process may already be gone.
  }
}

/**
 * Start the bundled Douyin monitor as a managed child of this plugin.
 *
 * The monitor is intentionally independent of DSH's own session lifecycle:
 * it observes DSH's local session cache and approval audit log, then controls
 * Edge and the DSH window. Disabling the plugin unloads this effect and stops
 * the monitor through a small stop file so it can close its browser and
 * restore the DSH window before exiting.
 */
export function apply(ctx, rawConfig) {
  const config = rawConfig && typeof rawConfig === 'object' ? rawConfig : {}
  const logger = ctx.logger
  const python = resolvePython(config, logger)

  if (!existsSync(monitorScript)) {
    throw new Error(`Bundled Python monitor not found: ${monitorScript}`)
  }

  const extraArgs = stringArray(config.args)
  const stopFile = join(
    tmpdir(),
    `dsh-douyin-ai-break-${process.pid}-${randomUUID()}.stop`,
  )
  try {
    rmSync(stopFile, { force: true })
  } catch {
    // A stale stop file with this unique name is harmless; the child unlinks it.
  }

  ctx.effect(() => {
    let child
    let stopping = false

    const forward = (stream, level) => {
      pipeLines(stream, (line) => {
        logger[level]('%s', line)
      })
    }

    const env = {
      ...process.env,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
    }
    // Do not leak Electron's Node mode into the Python child or its browser
    // descendants; the Python monitor sets it only for its own Node helper.
    delete env.ELECTRON_RUN_AS_NODE

    const args = [
      ...python.prefixArgs,
      monitorScript,
      ...extraArgs,
      '--stop-file',
      stopFile,
    ]

    try {
      child = spawn(python.command, args, {
        cwd: packageDir,
        env,
        stdio: python.pipeAvailable
          ? ['ignore', 'pipe', 'pipe']
          : ['ignore', 'inherit', 'inherit'],
        windowsHide: true,
      })
    } catch (error) {
      throw new Error(
        `Could not start the Douyin monitor with ${python.command}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
    }

    const onProcessExit = () => {
      if (stopping || !child?.pid) return
      try {
        writeFileSync(stopFile, 'stop\n')
      } catch {
        // Best effort during process exit.
      }
    }
    process.once('exit', onProcessExit)

    if (python.pipeAvailable) {
      forward(child.stdout, 'info')
      forward(child.stderr, 'warn')
    }

    child.once('error', (error) => {
      logger.error(
        'Douyin monitor process error: %s',
        error instanceof Error ? error.message : String(error),
      )
    })
    child.once('exit', (code, signal) => {
      if (stopping) {
        logger.info(
          'Douyin monitor stopped (exit code %s, signal %s).',
          code,
          signal ?? 'none',
        )
      } else {
        logger.warn(
          'Douyin monitor exited unexpectedly (exit code %s, signal %s). ' +
            'Disable and re-enable this plugin, or restart DSH, to start it again.',
          code,
          signal ?? 'none',
        )
      }
    })

    logger.info(
      'Douyin monitor started (PID %s) with %s from %s.',
      child.pid ?? 'unknown',
      python.version,
      python.source,
    )

    return async () => {
      if (stopping) return
      stopping = true
      process.removeListener('exit', onProcessExit)

      try {
        writeFileSync(stopFile, 'stop\n')
      } catch (error) {
        logger.warn(
          'Could not write the Douyin monitor stop file: %s',
          error instanceof Error ? error.message : String(error),
        )
      }

      try {
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          const exited = await waitForExit(child, shutdownTimeoutMs)
          if (!exited) {
            logger.warn(
              'Douyin monitor did not stop within %ss; forcing shutdown.',
              Math.round(shutdownTimeoutMs / 1000),
            )
            killProcessTree(child)
            await delay(500)
          }
        }
      } catch (error) {
        logger.warn(
          'Error while stopping the Douyin monitor: %s',
          error instanceof Error ? error.message : String(error),
        )
      } finally {
        try {
          rmSync(stopFile, { force: true })
        } catch {
          // The child normally removes its own stop file.
        }
      }
    }
  }, 'douyin-ai-break: Python monitor')
}
