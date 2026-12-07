/**
 * dsh-sysline — Host half.
 *
 * Serves this machine's live CPU use, memory use and thermal-zone temperature
 * to the sidebar card (`sidebar.footer.action`) through one loopback route:
 *
 *   GET /api/sysline/stats
 *
 * CPU and memory are read in-process from `node:os` on every request, so they
 * cost nothing when nobody is looking. Temperature is different: Windows only
 * exposes thermal zones through WMI, and the readable class
 * (`Win32_PerfFormattedData_Counters_ThermalZoneInformation`) rejects the admin
 * only ACPI class but costs ~1.4 s per query through a fresh PowerShell. So a
 * long-lived PowerShell child process samples the zones every 5 s while the
 * card is polling and is stopped again after a minute without requests.
 *
 * The route is read-only and serves machine-level numbers only; it never
 * executes anything supplied by the request.
 */

import os from 'node:os'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

/**
 * 插件名（诊断用）。
 * @type {string}
 */
export const name = 'dsh-sysline'

/**
 * 依赖 `webServer` 服务：必须等它就绪后再注册路由。
 *
 * 早先写成 `ctx.get('webServer')` 可选读取时，宿主在打包/启动顺序变化后会
 * 在服务尚未注册时调用 `apply`，于是路由被静默跳过，浏览器请求落到宿主
 * `/api` 前缀的登录门卫上，得到 401（界面显示「—」）。
 * @type {string[]}
 */
export const inject = ['webServer']

/** 统计数据路由；同源客户端每 1 秒轮询一次。 */
const ROUTE = '/api/sysline/stats'

const IS_WINDOWS = process.platform === 'win32'
/** 超过这个时间没人请求就停掉采样进程，别让一个后台 PowerShell 白跑一天。 */
const IDLE_STOP_MS = 60 * 1000
/** 采样进程启动后多久还没读出热区，就认定这台机器没有可读温度。 */
const STARTUP_TIMEOUT_MS = 15 * 1000
/** 采样进程意外退出后的重启间隔（指数退避，最长 30 秒）。 */
const RESTART_DELAY_MS = 5000
const MAX_RESTART_DELAY_MS = 30 * 1000

const SCRIPT_PATH = join(dirname(fileURLToPath(import.meta.url)), 'thermal.ps1')

/** 取两次 CPU 计数快照之间的差值，换算成占用率。 */
function readCpuTotals() {
  const cpus = os.cpus()
  let idle = 0
  let total = 0
  for (const cpu of cpus) {
    const times = cpu.times
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return {
    idle,
    total,
    cores: cpus.length,
    model: cpus.length > 0 ? String(cpus[0].model || '').trim() : '',
  }
}

const round1 = (value) => Math.round(value * 10) / 10

/**
 * 热区采样器：按需启动 `thermal.ps1`，把每行 `T|名称|开尔文×10|被动限制`
 * 解析成摄氏度。读不到时明确返回原因，绝不编造温度。
 */
function createThermalSampler() {
  const state = {
    phase: IS_WINDOWS ? 'idle' : 'unsupported',
    message: '',
    at: 0,
  }
  /** 名称 → 摄氏度；PowerShell 每轮都会把当前所有热区重发一遍。 */
  const readings = new Map()

  let child = null
  let starting = false
  let buffer = ''
  let startupTimer = null
  let restartTimer = null
  let idleTimer = null
  let lastRequestAt = 0
  let disposed = false
  let failedSpawns = 0

  /** `\_TZ.THM0` → `THM0`。 */
  function zoneName(raw) {
    const name = String(raw || '').trim()
    const dot = name.lastIndexOf('.')
    return dot >= 0 && dot < name.length - 1 ? name.slice(dot + 1) : name
  }

  function handleLine(line) {
    if (line.startsWith('T|')) {
      const parts = line.split('|')
      const tenths = Number(parts[2])
      if (!Number.isFinite(tenths) || tenths <= 0) return
      const celsius = round1(tenths / 10 - 273.15)
      // 有传感器会报 0 或者明显不合理的值（例如未初始化的热区）。
      if (!Number.isFinite(celsius) || celsius < -40 || celsius > 150) return
      readings.set(zoneName(parts[1]), celsius)
      state.phase = 'ready'
      state.at = Date.now()
      failedSpawns = 0
      if (startupTimer) {
        clearTimeout(startupTimer)
        startupTimer = null
      }
      return
    }
    if (line.startsWith('E|')) {
      state.message = line.slice(2).trim().slice(0, 300)
      if (state.phase !== 'ready') state.phase = 'error'
    }
  }

  function fail(error) {
    if (disposed) return
    state.phase = 'error'
    state.message = String((error && error.message) || error || 'temperature unavailable').slice(0, 300)
    failedSpawns += 1
    scheduleRestart()
  }

  function scheduleRestart() {
    if (disposed || restartTimer !== null || !IS_WINDOWS) return
    // 只在最近还有人在看的时候重启；停掉后的空闲期不要自己醒来。
    if (Date.now() - lastRequestAt > IDLE_STOP_MS) return
    const delay = Math.min(MAX_RESTART_DELAY_MS, RESTART_DELAY_MS * 2 ** Math.min(failedSpawns, 3))
    restartTimer = setTimeout(() => {
      restartTimer = null
      spawnSampler()
    }, delay)
  }

  function spawnSampler() {
    if (disposed || child !== null || starting || !IS_WINDOWS) return
    if (!existsSync(SCRIPT_PATH)) {
      fail(new Error('thermal.ps1 is missing'))
      return
    }
    starting = true
    if (state.phase !== 'ready') state.phase = 'starting'
    state.message = ''
    let proc
    try {
      proc = spawn('powershell.exe', [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SCRIPT_PATH,
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      starting = false
      fail(error)
      return
    }
    child = proc
    proc.stdout.setEncoding('utf8')
    proc.stderr.setEncoding('utf8')
    proc.stdout.on('data', (chunk) => {
      buffer += chunk
      let index = buffer.indexOf('\n')
      while (index >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '').trim()
        buffer = buffer.slice(index + 1)
        if (line !== '') handleLine(line)
        index = buffer.indexOf('\n')
      }
      // 防止异常时缓冲无限增长。
      if (buffer.length > 64 * 1024) buffer = buffer.slice(-4096)
    })
    proc.stderr.on('data', (chunk) => {
      const text = String(chunk).trim()
      if (text !== '' && state.phase !== 'ready') state.message = text.slice(0, 300)
    })
    proc.on('error', (error) => {
      if (child === proc) {
        child = null
        starting = false
      }
      fail(error)
    })
    proc.on('exit', () => {
      if (child !== proc) return
      child = null
      starting = false
      buffer = ''
      if (disposed) return
      if (state.phase !== 'ready') fail(new Error('temperature sampler exited'))
      else scheduleRestart()
    })
    if (startupTimer) clearTimeout(startupTimer)
    startupTimer = setTimeout(() => {
      startupTimer = null
      if (state.phase !== 'ready') {
        state.phase = 'unavailable'
        if (state.message === '') state.message = 'no readable thermal zone'
      }
    }, STARTUP_TIMEOUT_MS)
  }

  function stopSampler() {
    if (child !== null) {
      try {
        child.kill()
      } catch {
        // 进程可能刚好自己退出了，忽略。
      }
    }
    child = null
    starting = false
    buffer = ''
    if (state.phase === 'ready' || state.phase === 'starting') state.phase = 'idle'
  }

  function touch() {
    lastRequestAt = Date.now()
    if (!disposed && IS_WINDOWS) spawnSampler()
  }

  function read() {
    if (!IS_WINDOWS) {
      return { available: false, reason: 'unsupported', celsius: null, name: null, sensors: [] }
    }
    if (state.phase === 'ready' && readings.size > 0) {
      const sensors = Array.from(readings, ([sensorName, celsius]) => ({ name: sensorName, celsius }))
        .sort((left, right) => right.celsius - left.celsius)
      return {
        available: true,
        reason: null,
        celsius: sensors[0].celsius,
        name: sensors[0].name,
        sensors,
        sampledAt: state.at,
      }
    }
    if (state.phase === 'idle' || state.phase === 'starting') {
      return { available: false, reason: 'starting', celsius: null, name: null, sensors: [] }
    }
    return {
      available: false,
      reason: state.phase === 'error' ? 'error' : 'unavailable',
      message: state.message || '',
      celsius: null,
      name: null,
      sensors: [],
    }
  }

  /** 由 `apply` 的 `ctx.effect` 持有；卸载时结束定时器与子进程。 */
  function attach() {
    idleTimer = setInterval(() => {
      if (child !== null && Date.now() - lastRequestAt > IDLE_STOP_MS) stopSampler()
    }, 15 * 1000)
    if (typeof idleTimer.unref === 'function') idleTimer.unref()
    return () => {
      disposed = true
      if (idleTimer !== null) clearInterval(idleTimer)
      if (restartTimer !== null) clearTimeout(restartTimer)
      if (startupTimer !== null) clearTimeout(startupTimer)
      idleTimer = null
      restartTimer = null
      startupTimer = null
      stopSampler()
    }
  }

  return { touch, read, attach }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

/** 只放行本机回环请求：先看 peer 地址，再核对 Host 头，防止 DNS rebinding。 */
function isLoopbackRequest(req) {
  const address = req.socket && req.socket.remoteAddress
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const host = req.headers && req.headers.host
  if (!host) return true
  try {
    const hostname = new URL(`http://${host}`).hostname
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1'
  } catch {
    return false
  }
}

/** 组装一次完整采样；CPU 率取上次调用以来的平均值。 */
function sample(cpuState, thermal) {
  const now = Date.now()
  const current = readCpuTotals()
  let cpuPercent = null
  const previous = cpuState.last
  if (previous !== null) {
    const totalDelta = current.total - previous.total
    const idleDelta = current.idle - previous.idle
    if (totalDelta > 0) {
      cpuPercent = round1(((totalDelta - Math.max(0, Math.min(idleDelta, totalDelta))) / totalDelta) * 100)
    }
  }
  cpuState.last = current

  const totalBytes = os.totalmem()
  const freeBytes = os.freemem()
  const usedBytes = Math.max(0, totalBytes - freeBytes)

  return {
    sampledAt: now,
    uptimeSeconds: Math.round(os.uptime()),
    platform: process.platform,
    hostname: os.hostname(),
    cpu: {
      percent: cpuPercent,
      cores: current.cores,
      model: current.model,
      loadAverage: os.loadavg().map(round1),
    },
    memory: {
      totalBytes,
      usedBytes,
      freeBytes,
      percent: totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : null,
    },
    temperature: thermal.read(),
  }
}

/**
 * 注册只读统计路由与温度采样器。
 * @param {import('@deepseek-ai/cordis').Context} ctx - 插件 context。
 */
export function apply(ctx) {
  const thermal = createThermalSampler()
  ctx.effect(() => thermal.attach(), 'dsh-sysline: thermal sampler')

  // CPU 基线在插件装载时取一次，这样第一屏就有数字，而不是先显示一个「—」。
  const cpuState = { last: readCpuTotals() }

  const web = ctx.webServer

  ctx.effect(() => web.register({
    kind: 'exact',
    path: ROUTE,
    // 0.2.2-rc.6 起宿主给路由加了登录门：状态行是只读本机数据，显式声明匿名，
    // 旧宿主忽略这个字段，行为不变。真正的防线是下面的回环校验。
    auth: 'anonymous',
    handler(req, res) {
      if (!isLoopbackRequest(req)) {
        sendJson(res, 403, { error: 'forbidden', message: 'loopback only' })
        return
      }
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'method not allowed' })
        return
      }
      try {
        thermal.touch()
        sendJson(res, 200, sample(cpuState, thermal))
      } catch (error) {
        sendJson(res, 500, { error: String((error && error.message) || error) })
      }
    },
  }), 'dsh-sysline: stats route')
}
