/**
 * dsh-sysline — browser half.
 *
 * Two cells, one idea: this machine's CPU use, memory use and temperature,
 * readable at a glance while you type.
 *
 * The widget lives in one of two places, chosen from its right-click menu and
 * remembered in `localStorage`:
 *
 *  - `dock` (default) — `conversation.composer.dock`, a compact row that sits
 *    beside the other ambient status entries under the composer: `● CPU 24% ·
 *    ● 内存 77% · ● 温度 73°C`. Each dot keeps its own hue while the metric is
 *    in range and turns red near its limit. Clicking the row highlights it
 *    (one shared chip) and opens the detail panel. Right-clicking it offers
 *    "move to the side panel".
 *  - `panel` — `conversation.session.panel.section`, a gauge dashboard inside
 *    the host's session side panel, beside its built-in Environment and the
 *    other sections. The row hides while the dashboard is shown, and the
 *    dashboard's right-click menu offers the way back. The section keeps its
 *    own id (`sysline`) and sits after the shipped sections, so it neither
 *    replaces nor competes with them.
 *  - `shell.overlay` — the detail panel of the docked row. It lives in the
 *    frame-wide floating layer because the docked composer clips
 *    fixed-position children; the panel anchors itself above the clicked row.
 *
 * Numbers come from the host half's read-only route
 * `/api/sysline/stats`; nothing is computed twice and nothing is
 * invented — a metric the host cannot read renders as "—" with the reason in
 * the tooltip. Poll every 1 s, pause while the page is hidden.
 */
window.__ModuleLoader__.load({
  id: 'dsh-sysline',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    const NS = 'dsh-sysline'
    const ROUTE = '/api/sysline/stats'
    const POLL_MS = 1 * 1000
    /** 180 samples at 1 s each = three minutes of history. */
    const HISTORY = 180
    const PANEL_ID = 'dsh-sysline-panel'
    const PANEL_WIDTH = 272
    const PLACEMENT_KEY = 'dsh-sysline:placement:v1'
    /** Right-click target family owned by this plugin alone. */
    const MENU_TARGET = 'dsh-sysline'
    const MENU_ID = 'dsh-sysline.placement'
    const GAUGE_RADIUS = 25
    const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS

    /** Series hues: readable on light and dark surfaces alike. */
    const SERIES_COLOR = { cpu: '#5b8def', mem: '#3fa675', temp: '#e08a2e' }
    /** Red once a metric is this close to its ceiling. */
    const SERIES_LIMIT = { cpu: 85, mem: 85, temp: 85 }

    const ERROR_COLOR = 'var(--dsw-alias-state-error-primary, #d92d20)'
    const IDLE_COLOR = 'var(--dsw-alias-label-tertiary, #999)'

    const DICT = {
      zh: {
        title: '系统状态',
        cpu: 'CPU',
        memory: '内存',
        temp: '温度',
        refresh: '刷新',
        loading: '载入中…',
        error: '读取失败',
        updated: '更新于 {time}',
        cores: '{n} 核',
        memoryDetail: '{used} / {total} GB · 可用 {free} GB',
        tempDetail: '传感器 {name} · {value}°C',
        tempStarting: '正在读取温度…',
        tempUnsupported: '此系统不提供温度',
        tempUnavailable: '未找到可读的温度传感器',
        tempError: '温度读取失败',
        sensors: '传感器',
        uptimeValue: '已开机 {value}',
        uptimeDays: '{d} 天 {h} 小时',
        uptimeHours: '{h} 小时 {m} 分',
        uptimeMinutes: '{m} 分钟',
        hint: '每 1 秒自动刷新 · 点击指标收起',
        expandHint: '点击查看详情',
        rightClickHint: '右键可移到右侧面板',
        moveToPanel: '移到右侧面板',
        moveToDock: '移回输入框下方',
        movedToPanel: '已移到右侧面板',
        movedToDock: '已移回输入框下方',
        undo: '撤销',
        undoFailed: '移动失败',
        cpuDetail: '{model} · {cores} 核',
        chart: '近 3 分钟',
        chartCollecting: '正在采集曲线…',
        unavailable: '—',
      },
      en: {
        title: 'System',
        cpu: 'CPU',
        memory: 'Memory',
        temp: 'Temp',
        refresh: 'Refresh',
        loading: 'Loading…',
        error: 'Failed to read',
        updated: 'Updated {time}',
        cores: '{n} cores',
        memoryDetail: '{used} / {total} GB · {free} GB free',
        tempDetail: 'Sensor {name} · {value}°C',
        tempStarting: 'Reading temperature…',
        tempUnsupported: 'Temperature is not exposed on this system',
        tempUnavailable: 'No readable temperature sensor',
        tempError: 'Temperature read failed',
        sensors: 'Sensors',
        uptimeValue: 'Up {value}',
        uptimeDays: '{d} d {h} h',
        uptimeHours: '{h} h {m} m',
        uptimeMinutes: '{m} m',
        hint: 'Auto-refresh every 1s · click the metrics to collapse',
        expandHint: 'Click for details',
        rightClickHint: 'Right-click to move to the side panel',
        moveToPanel: 'Move to the side panel',
        moveToDock: 'Move below the composer',
        movedToPanel: 'Moved to the side panel',
        movedToDock: 'Moved below the composer',
        undo: 'Undo',
        undoFailed: 'Could not move',
        cpuDetail: '{model} · {cores} cores',
        chart: 'Last 3 minutes',
        chartCollecting: 'Collecting samples…',
        unavailable: '—',
      },
    }

    function currentLang() {
      if (typeof document === 'undefined') return 'en'
      const lang = (document.documentElement && document.documentElement.lang) || ''
      return lang.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
    }

    function interpolate(template, vars) {
      if (!vars || typeof vars !== 'object') return template
      return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] == null ? match : String(vars[name])))
    }

    function text(key, vars) {
      const table = DICT[currentLang()] || DICT.en
      const value = typeof table[key] === 'string' ? table[key] : key
      return interpolate(value, vars)
    }

    const numberOrNull = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
    const clampPercent = (value) => Math.max(0, Math.min(100, value))

    function gigabytes(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value <= 0) return '—'
      const gb = value / (1024 ** 3)
      return gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)
    }

    function uptimeText(seconds) {
      const total = Math.max(0, Math.round(Number(seconds) || 0))
      const days = Math.floor(total / 86400)
      const hours = Math.floor((total % 86400) / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      if (days > 0) return text('uptimeDays', { d: days, h: hours })
      if (hours > 0) return text('uptimeHours', { h: hours, m: minutes })
      return text('uptimeMinutes', { m: minutes })
    }

    function timeOfDay(at) {
      try {
        return new Date(at).toLocaleTimeString(currentLang() === 'zh' ? 'zh-CN' : 'en-US', {
          hour: '2-digit', minute: '2-digit', second: '2-digit',
        })
      } catch {
        return '—'
      }
    }

    /** Series hue while in range, red close to the limit, grey when unknown. */
    function metricColor(key, value) {
      if (value == null || !Number.isFinite(value)) return IDLE_COLOR
      if (value >= SERIES_LIMIT[key]) return ERROR_COLOR
      return SERIES_COLOR[key]
    }

    function numberText(percent) {
      if (percent == null) return text('unavailable')
      return (percent >= 10 ? Math.round(percent) : percent.toFixed(1)) + '%'
    }

    function RefreshIcon() {
      return h('svg', {
        width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        h('path', { d: 'M13 8a5 5 0 1 1-1.6-3.7' }),
        h('path', { d: 'M13 2.6V5.4h-2.8' }),
      )
    }

    /** One polyline per present series over the shared 0–100 scale. */
    function HistoryChart(props) {
      const points = props.points
      if (!Array.isArray(points) || points.length < 2) return null
      const width = 100
      const height = typeof props.height === 'number' && props.height > 0 ? props.height : 34
      const padding = 2
      const plot = (index) => (index / (points.length - 1)) * width
      const y = (value) => padding + (1 - clampPercent(value) / 100) * (height - padding * 2)

      const lines = []
      for (const key of ['cpu', 'mem', 'temp']) {
        let segment = []
        const flush = () => {
          if (segment.length > 1) {
            lines.push(h('polyline', {
              key: key + ':' + lines.length,
              points: segment.map(([px, py]) => px.toFixed(2) + ',' + py.toFixed(2)).join(' '),
              fill: 'none', stroke: SERIES_COLOR[key], strokeWidth: 1.4,
              strokeLinejoin: 'round', strokeLinecap: 'round',
              vectorEffect: 'non-scaling-stroke',
            }))
          }
          segment = []
        }
        points.forEach((point, index) => {
          const value = point[key]
          if (value == null || !Number.isFinite(value)) {
            flush()
            return
          }
          segment.push([plot(index), y(value)])
        })
        flush()
      }

      return h('svg', {
        viewBox: '0 0 ' + width + ' ' + height,
        preserveAspectRatio: 'none',
        role: 'img',
        'aria-label': props.label,
        style: { display: 'block', width: '100%', height, marginTop: 2 },
      },
        h('line', {
          x1: 0, y1: height / 2, x2: width, y2: height / 2,
          stroke: 'var(--dsw-alias-border-l1, rgba(127,127,127,.25))',
          strokeWidth: 1, strokeDasharray: '2 3', vectorEffect: 'non-scaling-stroke',
        }),
        lines,
      )
    }

    /** Read the remembered placement; storage may be unavailable (private mode, tests). */
    function readPlacement() {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(PLACEMENT_KEY) : null
        return raw === 'panel' ? 'panel' : 'dock'
      } catch {
        return 'dock'
      }
    }

    // One module-level store feeds every cell: the dock row, the detail panel
    // and the side-panel dashboard must never disagree, and only one poller
    // should ever run per page.
    const store = {
      phase: 'loading',
      data: null,
      error: null,
      history: [],
      open: false,
      anchor: null,
      placement: readPlacement(),
      /** Host `contextMenus` service once the optional injection has it. */
      menus: null,
      listeners: new Set(),
    }

    function snapshot() {
      return {
        phase: store.phase,
        data: store.data,
        error: store.error,
        open: store.open,
        anchor: store.anchor,
        placement: store.placement,
        history: store.history.slice(),
      }
    }

    function emit() {
      const value = snapshot()
      for (const listener of store.listeners) {
        try {
          listener(value)
        } catch {
          // One broken subscriber must not stop the others.
        }
      }
    }

    function toggle(next) {
      store.open = next
      if (!next) store.anchor = null
      emit()
    }

    /** Where the widget currently lives: `dock` below the composer or `panel` in the side panel. */
    function currentPlacement() {
      return store.placement
    }

    /**
     * Switch placement from the context menu and confirm with the shared toast;
     * its Undo action switches straight back.
     */
    function movePlacement(next) {
      if (next !== 'panel' && next !== 'dock') return
      if (store.placement === next) return
      setPlacement(next)
      const menus = store.menus
      if (!menus || typeof menus.notify !== 'function') return
      try {
        menus.notify(next === 'panel' ? text('movedToPanel') : text('movedToDock'), true, {
          label: text('undo'),
          run: () => { movePlacement(next === 'panel' ? 'dock' : 'panel') },
          failureLabel: text('undoFailed'),
        })
      } catch {
        // A missing toast renderer must never undo the move itself.
      }
    }

    /**
     * Actions for the sysline-owned right-click target. Only the direction
     * away from the surface that opened the menu is offered.
     */
    function resolvePlacementMenu(value) {
      const from = value && value.from
      if (from !== store.placement) return []
      const to = store.placement === 'panel' ? 'dock' : 'panel'
      return [{
        id: to === 'panel' ? 'move-to-panel' : 'move-to-dock',
        label: to === 'panel' ? text('moveToPanel') : text('moveToDock'),
        run: () => { movePlacement(to) },
      }]
    }

    /** Right-click bindings for one surface, or plain keyboard props on hosts without context menus. */
    function menuTrigger(useContextMenu, from, handlers) {
      const bindings = typeof useContextMenu === 'function' ? useContextMenu() : null
      if (bindings && typeof bindings.getTriggerProps === 'function') {
        return bindings.getTriggerProps({ kind: MENU_TARGET, value: { from } }, handlers)
      }
      return handlers || {}
    }

    /**
     * Move the widget between the composer dock and the session side panel.
     * Persist first: a storage that refuses writes still moves the widget for
     * this page, it just cannot remember the choice.
     */
    function setPlacement(next) {
      const value = next === 'panel' ? 'panel' : 'dock'
      if (store.placement === value) return
      store.placement = value
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(PLACEMENT_KEY, value)
      } catch {
        // Quota or privacy mode: the in-memory placement still applies.
      }
      // The docked detail panel is anchored to a row that is no longer there.
      if (store.open) {
        store.open = false
        store.anchor = null
      }
      emit()
    }

    function useSnapshot() {
      const [value, setValue] = useState(snapshot)
      useEffect(() => {
        store.listeners.add(setValue)
        setValue(snapshot())
        return () => {
          store.listeners.delete(setValue)
        }
      }, [])
      return value
    }

    let inFlight = false

    async function load() {
      if (inFlight) return
      inFlight = true
      try {
        const response = await fetch(ROUTE, { cache: 'no-store', credentials: 'same-origin' })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const data = await response.json()
        if (!data || !data.cpu || !data.memory) throw new Error('malformed payload')
        store.data = data
        store.phase = 'ready'
        store.error = null
        store.history.push({
          cpu: numberOrNull(data.cpu.percent),
          mem: numberOrNull(data.memory.percent),
          temp: data.temperature && data.temperature.available ? numberOrNull(data.temperature.celsius) : null,
        })
        while (store.history.length > HISTORY) store.history.shift()
      } catch (error) {
        store.error = String((error && error.message) || error)
        store.phase = store.data ? 'ready' : 'error'
      } finally {
        inFlight = false
        emit()
      }
    }

    function startPolling() {
      load()
      const timer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') load()
      }, POLL_MS)
      const onVisible = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') load()
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
      return () => {
        clearInterval(timer)
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      }
    }

    /** Everything both cells render, derived once per sample. */
    function derive(data) {
      const cpu = data && data.cpu
      const memory = data && data.memory
      const temperature = data && data.temperature

      const cpuPercent = cpu ? numberOrNull(cpu.percent) : null
      const memPercent = memory ? numberOrNull(memory.percent) : null
      const tempCelsius = temperature && temperature.available ? numberOrNull(temperature.celsius) : null

      const tempReason = (() => {
        if (temperature == null) return text('loading')
        if (temperature.available) return ''
        if (temperature.reason === 'unsupported') return text('tempUnsupported')
        if (temperature.reason === 'starting') return text('tempStarting')
        if (temperature.reason === 'unavailable') return text('tempUnavailable')
        return text('tempError')
      })()

      const rows = [
        {
          key: 'cpu',
          label: text('cpu'),
          value: numberText(cpuPercent),
          percent: cpuPercent,
          color: metricColor('cpu', cpuPercent),
          detail: cpu ? text('cores', { n: cpu.cores }) : '',
        },
        {
          key: 'mem',
          label: text('memory'),
          value: numberText(memPercent),
          percent: memPercent,
          color: metricColor('mem', memPercent),
          detail: memory
            ? text('memoryDetail', {
              used: gigabytes(memory.usedBytes),
              total: gigabytes(memory.totalBytes),
              free: gigabytes(memory.freeBytes),
            })
            : '',
        },
        {
          key: 'temp',
          label: text('temp'),
          value: tempCelsius == null ? text('unavailable') : Math.round(tempCelsius) + '°C',
          percent: tempCelsius,
          color: metricColor('temp', tempCelsius),
          detail: tempCelsius == null
            ? tempReason
            : text('tempDetail', {
              name: temperature && temperature.name ? temperature.name : '—',
              value: Math.round(tempCelsius),
            }),
        },
      ]

      return { cpu, memory, temperature, tempCelsius, tempReason, rows }
    }

    function tooltipFor(data, derived) {
      const lines = [text('title')]
      for (const row of derived.rows) {
        lines.push(row.detail ? row.label + ' ' + row.value + ' · ' + row.detail : row.label + ' ' + row.value)
      }
      if (data) lines.push(text('updated', { time: timeOfDay(data.sampledAt) }))
      if (store.error) lines.push(text('error') + ': ' + store.error)
      lines.push(store.open ? text('hint') : text('expandHint'))
      lines.push(text('rightClickHint'))
      return lines.filter(Boolean).join('\n')
    }

    /** The row that sits beside the other composer status entries. */
    function MetricsRow(props) {
      const state = useSnapshot()
      const [hovered, setHovered] = React.useState(false)
      const derived = derive(state.data)
      const tooltip = tooltipFor(state.data, derived)
      const trigger = menuTrigger(props && props.useContextMenu, 'dock')

      // While the dashboard owns the readings, the dock keeps the slot's layout
      // (and the other docked entries stay where they are) without drawing twice.
      if (state.placement !== 'dock') return null

      const onToggle = (event) => {
        if (store.open) {
          toggle(false)
          return
        }
        if (store.phase === 'error' && !store.data) load()
        const rect = event && event.currentTarget ? event.currentTarget.getBoundingClientRect() : null
        if (rect) {
          store.anchor = {
            left: rect.left,
            width: rect.width,
            top: rect.top,
            bottom: rect.bottom,
          }
        }
        toggle(true)
      }

      const onKeyDown = (event) => {
        if (trigger.onKeyDown) trigger.onKeyDown(event)
        if (event.defaultPrevented) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onToggle(event)
        }
      }

      const items = []
      derived.rows.forEach((row, index) => {
        if (index > 0) {
          items.push(h('span', {
            key: 'sep-' + row.key,
            'aria-hidden': 'true',
            style: { color: 'var(--dsw-alias-label-tertiary, #999)', margin: '0 5px' },
          }, '·'))
        }
        items.push(h('span', {
          key: row.key,
          style: { display: 'inline-flex', alignItems: 'center', gap: 5 },
        },
          h('span', {
            style: { width: 6, height: 6, borderRadius: 3, background: row.color, transition: 'background .2s ease' },
          }),
          h('span', { style: { color: 'var(--dsw-alias-label-secondary, #666)' } }, row.label),
          h('span', {
            style: {
              fontVariantNumeric: 'tabular-nums', fontWeight: 500,
              // Each metric keeps its hue in the normal range so the row reads
              // at a glance; the chip is what marks the open state.
              color: row.color,
              transition: 'color .2s ease',
            },
          }, row.value)))
      })

      return h('span', {
        'data-dsh-sysline': 'row',
        role: 'button',
        tabIndex: 0,
        title: tooltip,
        'aria-label': tooltip,
        'aria-expanded': state.open,
        'aria-controls': PANEL_ID,
        onContextMenu: trigger.onContextMenu,
        onClick: onToggle,
        onKeyDown,
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        style: {
          display: 'inline-flex', alignItems: 'center',
          padding: '1px 6px', margin: '0 -2px', borderRadius: 6,
          cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap',
          fontSize: 12, lineHeight: '18px',
          // One chip around all three metrics: the "selected" state reads as a
          // single control instead of three separate links.
          background: state.open
            ? 'rgba(127,127,127,.16)'
            : hovered ? 'rgba(127,127,127,.09)' : 'transparent',
          transition: 'background .15s ease',
        },
      }, items)
    }

    /** The upward panel, rendered in the frame-wide overlay layer. */
    function MonitorPanel() {
      const state = useSnapshot()
      const panelRef = useRef(null)

      useEffect(() => {
        if (!state.open) return undefined
        const onPointerDown = (event) => {
          const panel = panelRef.current
          const target = event.target
          if (panel && target && typeof panel.contains === 'function' && panel.contains(target)) return
          if (target && typeof target.closest === 'function' && target.closest('[data-dsh-sysline]')) return
          toggle(false)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') toggle(false)
        }
        document.addEventListener('mousedown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [state.open])

      if (!state.open || !state.anchor) return null
      if (state.placement !== 'dock') return null
      if (typeof window === 'undefined') return null

      const derived = derive(state.data)
      const anchor = state.anchor
      const viewportWidth = window.innerWidth || 1280
      const viewportHeight = window.innerHeight || 800
      const left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - PANEL_WIDTH / 2, viewportWidth - PANEL_WIDTH - 8))
      const bottom = Math.max(8, viewportHeight - anchor.top + 8)

      const children = []

      children.push(h('div', {
        key: 'head',
        style: { display: 'flex', alignItems: 'center', gap: 6 },
      },
        h('span', {
          style: { flex: '1 1 auto', fontWeight: 600, color: 'var(--dsw-alias-label-primary, #111)' },
        }, text('title')),
        state.data
          ? h('span', {
            style: { flex: '0 0 auto', fontSize: 10, fontVariantNumeric: 'tabular-nums', color: IDLE_COLOR },
          }, timeOfDay(state.data.sampledAt))
          : null,
        h('button', {
          key: 'refresh',
          type: 'button',
          'aria-label': text('refresh'),
          onClick: (event) => {
            event.stopPropagation()
            load()
          },
          style: {
            flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 20, height: 20, padding: 0, border: 'none', borderRadius: 4,
            background: 'transparent', cursor: 'pointer', color: IDLE_COLOR,
          },
        }, h(RefreshIcon))))

      for (const row of derived.rows) {
        children.push(h('div', {
          key: row.key,
          title: row.detail,
          style: { display: 'flex', alignItems: 'center', gap: 8 },
        },
          h('span', {
            style: { flex: '0 0 30px', color: 'var(--dsw-alias-label-secondary, #666)' },
          }, row.label),
          h('div', {
            style: {
              flex: '1 1 auto', minWidth: 20, height: 5, borderRadius: 3, overflow: 'hidden',
              background: 'rgba(127,127,127,.18)',
            },
          },
          row.percent == null
            ? null
            : h('div', {
              style: {
                width: clampPercent(row.percent) + '%', height: '100%', borderRadius: 3,
                background: row.color, transition: 'width .4s ease',
              },
            })),
          h('span', {
            style: {
              flex: '0 0 46px', textAlign: 'right', fontVariantNumeric: 'tabular-nums',
              fontWeight: 600, color: row.color,
            },
          }, row.value)))
      }

      if (state.phase === 'error') {
        children.push(h('div', {
          key: 'error',
          style: { fontSize: 10, lineHeight: '14px', color: ERROR_COLOR },
        }, text('error') + (state.error ? ' · ' + state.error : '')))
      }

      if (derived.tempCelsius == null) {
        children.push(h('div', {
          key: 'temp-reason',
          style: { fontSize: 10, lineHeight: '14px', color: IDLE_COLOR },
        }, derived.tempReason))
      }

      children.push(h('div', {
        key: 'chart',
        style: { display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 },
      },
        h('div', {
          key: 'legend',
          style: { display: 'flex', alignItems: 'center', gap: 10, fontSize: 10, lineHeight: '14px', color: IDLE_COLOR },
        },
        h('span', { key: 'label', style: { flex: '0 0 auto' } }, text('chart')),
        ['cpu', 'mem', 'temp'].map((key) => h('span', {
          key,
          style: { display: 'inline-flex', alignItems: 'center', gap: 3 },
        },
        h('span', { style: { width: 6, height: 6, borderRadius: 3, background: SERIES_COLOR[key] } }),
        h('span', null, key === 'cpu' ? text('cpu') : key === 'mem' ? text('memory') : text('temp'))))),
        state.history.length > 1
          ? h(HistoryChart, { points: state.history, label: text('chart') })
          : h('div', {
            key: 'chart-pending',
            style: { fontSize: 10, lineHeight: '14px', color: IDLE_COLOR },
          }, text('chartCollecting'))))

      const detailStyle = { color: 'var(--dsw-alias-label-secondary, #666)', fontSize: 11, lineHeight: '16px' }

      if (derived.cpu) {
        children.push(h('div', { key: 'cpu-detail', style: detailStyle },
          text('cpuDetail', { model: derived.cpu.model || 'CPU', cores: derived.cpu.cores })))
      }
      if (derived.memory) {
        children.push(h('div', { key: 'mem-detail', style: detailStyle },
          text('memoryDetail', {
            used: gigabytes(derived.memory.usedBytes),
            total: gigabytes(derived.memory.totalBytes),
            free: gigabytes(derived.memory.freeBytes),
          })))
      }
      if (derived.cpu) {
        children.push(h('div', { key: 'uptime', style: detailStyle },
          text('uptimeValue', { value: uptimeText(state.data.uptimeSeconds) })))
      }

      children.push(h('div', {
        key: 'hint',
        style: { fontSize: 10, lineHeight: '14px', color: IDLE_COLOR },
      }, text('hint')))

      return h('div', {
        id: PANEL_ID,
        ref: panelRef,
        role: 'dialog',
        'aria-label': text('title'),
        style: {
          position: 'fixed', left, bottom, width: PANEL_WIDTH, boxSizing: 'border-box',
          display: 'flex', flexDirection: 'column', gap: 6,
          padding: '10px 12px', borderRadius: 12,
          border: '1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.08))',
          background: 'var(--dsw-alias-bg-layer-1, #fff)',
          boxShadow: '0 10px 28px rgba(0,0,0,.18)',
          color: 'var(--dsw-alias-label-primary, #111)',
          fontSize: 12, lineHeight: '18px', whiteSpace: 'normal',
          // The overlay layer is click-through; the panel opts back in.
          pointerEvents: 'auto',
        },
      }, children)
    }

    /**
     * One ring gauge: a track, the value arc in the metric's hue and the
     * reading in the middle. Unknown values keep an empty track and a dash.
     */
    function Gauge(props) {
      const row = props.row
      const value = row.percent == null ? null : clampPercent(row.percent)
      const fraction = value == null ? 0 : value / 100
      const size = 64
      const center = size / 2
      return h('div', {
        style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 0 },
      },
        h('div', {
          role: 'img',
          'aria-label': row.label + ' ' + row.value,
          title: row.detail || row.value,
          style: { position: 'relative', width: size, height: size, flex: '0 0 auto' },
        },
          h('svg', {
            width: size, height: size, viewBox: '0 0 ' + size + ' ' + size,
            'aria-hidden': 'true', style: { display: 'block', transform: 'rotate(-90deg)' },
          },
            h('circle', {
              cx: center, cy: center, r: GAUGE_RADIUS, fill: 'none',
              stroke: 'rgba(127,127,127,.18)', strokeWidth: 5,
            }),
            value == null
              ? null
              : h('circle', {
                cx: center, cy: center, r: GAUGE_RADIUS, fill: 'none',
                stroke: row.color, strokeWidth: 5, strokeLinecap: 'round',
                strokeDasharray: (GAUGE_CIRCUMFERENCE * fraction).toFixed(2) + ' ' + GAUGE_CIRCUMFERENCE.toFixed(2),
                style: { transition: 'stroke-dasharray .4s ease, stroke .2s ease' },
              })),
          h('span', {
            style: {
              position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontVariantNumeric: 'tabular-nums', fontWeight: 600,
              fontSize: row.value.length > 4 ? 12 : 14, color: row.color,
            },
          }, row.value)),
        h('span', {
          style: { color: 'var(--dsw-alias-label-secondary, #666)', fontSize: 11, lineHeight: '15px' },
        }, row.label))
    }

    /**
     * The dashboard inside the host's session side panel. It owns the slot's
     * section body only while the widget is placed here; otherwise it renders
     * nothing so the panel hides the empty section and its title.
     */
    function SideDashboard(props) {
      const state = useSnapshot()
      const derived = derive(state.data)
      const trigger = menuTrigger(props && props.useContextMenu, 'panel')

      if (state.placement !== 'panel') return null

      const detailStyle = { color: 'var(--dsw-alias-label-secondary, #666)', fontSize: 11, lineHeight: '17px', overflowWrap: 'anywhere' }
      const children = []

      children.push(h('div', {
        key: 'gauges',
        style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6, padding: '4px 4px 6px' },
      }, derived.rows.map((row) => h(Gauge, { key: row.key, row }))))

      if (state.phase === 'error') {
        children.push(h('div', {
          key: 'error',
          style: { fontSize: 11, lineHeight: '16px', color: ERROR_COLOR, padding: '0 4px' },
        }, text('error') + (state.error ? ' · ' + state.error : '')))
      }

      if (derived.tempCelsius == null) {
        children.push(h('div', {
          key: 'temp-reason',
          style: { fontSize: 11, lineHeight: '16px', color: IDLE_COLOR, padding: '0 4px' },
        }, derived.tempReason))
      }

      children.push(h('div', {
        key: 'chart',
        style: { display: 'flex', flexDirection: 'column', gap: 2, padding: '4px 4px 0' },
      },
        h('div', {
          key: 'legend',
          style: { display: 'flex', alignItems: 'center', gap: 10, fontSize: 11, lineHeight: '15px', color: IDLE_COLOR },
        },
        h('span', { key: 'label', style: { flex: '0 0 auto' } }, text('chart')),
        ['cpu', 'mem', 'temp'].map((key) => h('span', {
          key,
          style: { display: 'inline-flex', alignItems: 'center', gap: 3 },
        },
        h('span', { style: { width: 6, height: 6, borderRadius: 3, background: SERIES_COLOR[key] } }),
        h('span', null, key === 'cpu' ? text('cpu') : key === 'mem' ? text('memory') : text('temp'))))),
        state.history.length > 1
          ? h(HistoryChart, { points: state.history, label: text('chart'), height: 52 })
          : h('div', {
            key: 'chart-pending',
            style: { fontSize: 11, lineHeight: '16px', color: IDLE_COLOR },
          }, text('chartCollecting'))))

      const details = []
      if (derived.cpu) {
        details.push(h('div', { key: 'cpu-detail', style: detailStyle },
          text('cpuDetail', { model: derived.cpu.model || 'CPU', cores: derived.cpu.cores })))
      }
      if (derived.memory) {
        details.push(h('div', { key: 'mem-detail', style: detailStyle },
          text('memoryDetail', {
            used: gigabytes(derived.memory.usedBytes),
            total: gigabytes(derived.memory.totalBytes),
            free: gigabytes(derived.memory.freeBytes),
          })))
      }
      if (derived.tempCelsius != null && derived.temperature && derived.temperature.name) {
        details.push(h('div', { key: 'temp-detail', style: detailStyle },
          text('tempDetail', { name: derived.temperature.name, value: Math.round(derived.tempCelsius) })))
      }
      if (derived.cpu) {
        details.push(h('div', { key: 'uptime', style: detailStyle },
          text('uptimeValue', { value: uptimeText(state.data.uptimeSeconds) })))
      }
      if (details.length > 0) {
        children.push(h('div', {
          key: 'details',
          style: { display: 'flex', flexDirection: 'column', gap: 2, padding: '6px 4px 0' },
        }, details))
      }

      const stamp = state.data ? timeOfDay(state.data.sampledAt) : ''

      return h('div', {
        'data-dsh-sysline': 'dashboard',
        role: 'group',
        'aria-label': text('title'),
        tabIndex: trigger.tabIndex,
        onContextMenu: trigger.onContextMenu,
        onKeyDown: trigger.onKeyDown,
        style: {
          boxSizing: 'border-box', width: '100%', minWidth: 0,
          display: 'flex', flexDirection: 'column', gap: 2,
          color: 'var(--dsw-alias-label-primary, #111)',
          fontSize: 12, lineHeight: '18px', whiteSpace: 'normal',
        },
      },
        children,
        h('div', {
          key: 'foot',
          style: {
            display: 'flex', alignItems: 'center', gap: 6, padding: '6px 4px 0',
            fontSize: 11, lineHeight: '16px', color: IDLE_COLOR, fontVariantNumeric: 'tabular-nums',
          },
        },
          stamp ? h('span', { key: 'stamp', style: { flex: '1 1 auto' } }, text('updated', { time: stamp })) : h('span', { key: 'stamp', style: { flex: '1 1 auto' } }, state.phase === 'loading' ? text('loading') : ''),
          h('button', {
            key: 'refresh',
            type: 'button',
            'aria-label': text('refresh'),
            onClick: (event) => {
              event.stopPropagation()
              load()
            },
            style: {
              flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 20, height: 20, padding: 0, border: 'none', borderRadius: 4,
              background: 'transparent', cursor: 'pointer', color: IDLE_COLOR,
            },
          }, h(RefreshIcon))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        try {
          if (ctx.locale && typeof ctx.locale.register === 'function') {
            const register = () => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en })
            if (typeof ctx.effect === 'function') ctx.effect(register, NS + ':dictionary')
            else register()
          }
        } catch {
          // A missing dictionary only degrades labels, never the metrics.
        }

        if (typeof ctx.effect === 'function') ctx.effect(() => startPolling(), NS + ':polling')

        // Right-click placement menu: a target family of our own, so the entry
        // appears only on sysline's two surfaces and never in other menus.
        // Injected optionally: hosts without the context-menu service keep the
        // docked row and its detail panel unchanged.
        const attachMenus = (menus) => {
          if (!menus || typeof menus.register !== 'function') return undefined
          store.menus = menus
          let unregister = null
          try {
            unregister = menus.register({
              id: MENU_ID,
              target: MENU_TARGET,
              order: 0,
              resolve: (target) => resolvePlacementMenu(target),
            })
          } catch {
            if (store.menus === menus) store.menus = null
            return undefined
          }
          return () => {
            if (store.menus === menus) store.menus = null
            if (typeof unregister === 'function') unregister()
          }
        }
        try {
          if (typeof ctx.inject === 'function') {
            ctx.inject(['contextMenus'], (sub) => {
              const release = attachMenus(sub.contextMenus)
              if (release && typeof sub.effect === 'function') {
                sub.effect(() => release, NS + ':context-menu')
              } else if (release && typeof ctx.effect === 'function') {
                ctx.effect(() => release, NS + ':context-menu')
              }
            })
          } else if (ctx.contextMenus) {
            const release = attachMenus(ctx.contextMenus)
            if (release && typeof ctx.effect === 'function') ctx.effect(() => release, NS + ':context-menu')
          }
        } catch {
          // Without the menu service the row still opens its detail panel.
        }

        // A host without the side-panel section slot simply keeps the row docked.
        try {
          // Ambient status entry under the composer, after the shipped ones.
          ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'sysline',
            order: 2,
            locale: NS,
            label: () => text('title'),
          }, (props) => h(MetricsRow, props)))

          // The panel cannot live in the dock: the docked composer clips fixed
          // overlays. The frame-wide floating layer is click-through and outside
          // every scroll container, which is exactly what an anchored popover needs.
          ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'sysline.panel',
            order: 120,
            locale: NS,
            label: () => text('title'),
          }, () => h(MonitorPanel)))
        } catch {
          // Slot declarations are missing: the side dashboard still registers below.
        }

        // Dashboard section in the session side panel. Its own id and an order
        // after the shipped sections keep Environment and dsh-context untouched.
        try {
          ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
            name: 'conversation.session.panel.section',
            id: 'sysline',
            order: 20,
            locale: NS,
            label: () => text('title'),
          }, (props) => h(SideDashboard, props)))
        } catch {
          // No side panel on this host: only the dock row is available.
        }
      },
    }
  },
})
