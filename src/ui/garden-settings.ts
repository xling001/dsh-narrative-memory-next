/**
 * «08 设置» Runtime Rhythm & Dream Settings Pane (`src/ui/garden-settings.ts`):
 *  - Displays vault-level runtime settings with effective source badges
 *    (`file` > `plugin` > `default`), corrupted-file fallback notice, and host read-only summary.
 */

import './react-env.js'
import { apiRequest, type RuntimeSettingsPayload } from './api.js'
import type { VNode } from './react-env.js'
import { FrameCorners } from './components.js'

export function GardenSettingsPane(): VNode {
  const [settingsState, setSettingsState] = useState<RuntimeSettingsPayload | null>(null)
  const [settingsDraft, setSettingsDraft] = useState<Record<string, number | boolean | string>>({})
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null)

  const loadSettings = async (): Promise<void> => {
    const res = await apiRequest<RuntimeSettingsPayload>('/settings')
    if (res.ok && res.value) {
      setSettingsState(res.value)
      setSettingsDraft({ ...res.value.effective })
    } else {
      setSettingsNotice(res.message ?? '读取运行设置失败')
    }
  }

  useEffect(() => {
    void loadSettings()
  }, [])

  const saveRuntimeSettings = async (reset: boolean): Promise<void> => {
    if (settingsBusy || settingsState === null) return
    let body: Record<string, unknown>
    if (reset) {
      body = { reset: true }
    } else {
      const values: Record<string, number | boolean | string | null> = {}
      for (const def of settingsState.definitions) {
        const draftValue = settingsDraft[def.key]
        if (draftValue === undefined) continue
        const normalizedDraft = typeof draftValue === 'string' ? draftValue.trim() : draftValue
        const effectiveValue = settingsState.effective[def.key]
        if (normalizedDraft === effectiveValue) continue
        if (settingsState.sources[def.key] === 'file') {
          const pluginValue = settingsState.plugin[def.key]
          const lowerValue = pluginValue !== undefined ? pluginValue : settingsState.defaults[def.key]
          if (normalizedDraft === lowerValue) {
            values[def.key] = null
            continue
          }
        }
        values[def.key] = normalizedDraft
      }
      if (Object.keys(values).length === 0) {
        setSettingsNotice('没有需要保存的改动。')
        return
      }
      body = { values }
    }
    setSettingsBusy(true)
    const res = await apiRequest<RuntimeSettingsPayload>('/settings', { method: 'POST', body })
    setSettingsBusy(false)
    if (res.ok && res.value) {
      setSettingsState(res.value)
      setSettingsDraft({ ...res.value.effective })
      setSettingsNotice(
        reset ? '已恢复默认：库内设置覆盖已清空。' : '已保存运行设置（下一次会话 / 整理生效）。',
      )
    } else {
      setSettingsNotice(res.message ?? '保存运行设置失败')
    }
  }

  const renderBody = (): VNode => {
    if (settingsState === null) {
      return h('div', { className: 'nm-muted' }, '读取运行设置中…')
    }
    const sourceLabel = (source: string): string =>
      source === 'file' ? '库内设置' : source === 'plugin' ? '插件配置' : '默认值'
    const rows = settingsState.definitions.map((def) => {
      const divisor = def.displayDivisor ?? 1
      const draftValue = settingsDraft[def.key] ?? settingsState.effective[def.key] ?? def.defaultValue
      const source = settingsState.sources[def.key] ?? 'default'
      let hint = ''
      if (def.kind === 'boolean') {
        hint = `默认${def.defaultValue ? '开启' : '关闭'}`
      } else if (def.kind === 'string') {
        const defaultHostModel = settingsState.hostModels?.defaultModel ?? null
        hint =
          def.key === 'backgroundModel'
            ? `默认：跟随 DSH 默认模型${defaultHostModel ? `（当前：${defaultHostModel}）` : ''}`
            : `默认：${String(def.defaultValue || '留空')}`
      } else {
        hint = `默认 ${String(Number(def.defaultValue) / divisor)}${def.unit ?? ''}`
        if (def.min !== undefined && def.max !== undefined) {
          hint += ` · 范围 ${String(def.min / divisor)}–${String(def.max / divisor)}${def.unit ?? ''}`
        }
      }
      let control: VNode
      if (def.kind === 'boolean') {
        control = h('input', {
          type: 'checkbox',
          checked: Boolean(draftValue),
          onChange: (e: Event) =>
            setSettingsDraft({ ...settingsDraft, [def.key]: (e.target as HTMLInputElement).checked }),
        })
      } else if (def.kind === 'string') {
        const strVal = String(draftValue ?? '')
        const modelOptions = def.key === 'backgroundModel' ? (settingsState.hostModels?.availableModels ?? []) : []
        const defaultHostModel = settingsState.hostModels?.defaultModel ?? null
        const hasExactOption = strVal.length === 0 || modelOptions.some((opt) => opt.id === strVal)
        control = h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '6px', width: '100%' } },
          modelOptions.length > 0
            ? h(
                'select',
                {
                  className: 'nm-input',
                  value: hasExactOption ? strVal : '__custom__',
                  onChange: (e: Event) => {
                    const picked = (e.target as HTMLSelectElement).value
                    if (picked === '__custom__') return
                    setSettingsDraft({ ...settingsDraft, [def.key]: picked })
                  },
                },
                h(
                  'option',
                  { value: '' },
                  defaultHostModel ? `跟随 DSH 默认模型（当前：${defaultHostModel}）` : '跟随 DSH 默认模型',
                ),
                ...modelOptions.map((opt) => h('option', { key: opt.id, value: opt.id }, opt.label)),
                !hasExactOption ? h('option', { value: '__custom__' }, `自定义：${strVal}`) : null,
              )
            : null,
          h('input', {
            className: 'nm-input',
            type: 'text',
            placeholder: def.placeholder ?? '',
            value: strVal,
            onInput: (e: Event) =>
              setSettingsDraft({ ...settingsDraft, [def.key]: (e.target as HTMLInputElement).value }),
          }),
        )
      } else {
        control = h('input', {
          className: 'nm-input',
          type: 'number',
          min: def.min !== undefined ? def.min / divisor : undefined,
          max: def.max !== undefined ? def.max / divisor : undefined,
          step: def.step !== undefined ? def.step / divisor : 1,
          value: String(Number(draftValue) / divisor),
          onInput: (e: Event) => {
            const raw = (e.target as HTMLInputElement).value.trim()
            const parsed = Number(raw)
            if (raw.length === 0 || !Number.isFinite(parsed)) return
            setSettingsDraft({ ...settingsDraft, [def.key]: Math.round(parsed * divisor) })
          },
        })
      }
      return h(
        'div',
        { key: def.key, className: 'nm-setting-row' },
        h(
          'div',
          { className: 'nm-setting-head' },
          h('span', { className: 'nm-setting-label' }, def.label),
          h('span', { className: 'nm-setting-source' }, sourceLabel(source)),
        ),
        h('div', { className: 'nm-setting-key' }, def.key),
        h('div', { className: 'nm-setting-control' }, control),
        h('div', { className: 'nm-setting-desc' }, def.description),
        h('div', { className: 'nm-setting-hint' }, hint),
      )
    })
    const host = settingsState.host
    const hostRows = host === null
      ? []
      : [
          h('div', { key: 'vault', className: 'nm-setting-host-row' }, `vaultPath：${host.vaultPath}`),
          h(
            'div',
            { key: 'flags', className: 'nm-setting-host-row' },
            `提示词段：${host.enablePromptSection ? '开' : '关'} · 模型工具：${host.enableTools ? '开' : '关'} · 轮次采集：${host.enableTurnCapture ? '开' : '关'}`,
          ),
          h(
            'div',
            { key: 'presets', className: 'nm-setting-host-row' },
            `陪伴预设：${host.companionPresets.length > 0 ? host.companionPresets.join('、') : '（空）'} · 陪伴工作区：${host.companionWorkspaces.length > 0 ? host.companionWorkspaces.join('、') : '（空）'}`,
          ),
        ]
    return h(
      'div',
      { className: 'nm-settings' },
      settingsState.file.status === 'corrupted'
        ? h(
            'div',
            { className: 'nm-alert-warn' },
            `检测到 .narrative/settings.json 损坏，已安全回退到插件配置 / 默认值：${settingsState.file.error ?? 'JSON 格式有误'}。保存会覆盖并留下备份。`,
          )
        : null,
      settingsState.file.warnings.length > 0
        ? h('div', { className: 'nm-alert-warn' }, `读取 .narrative/settings.json 有提示：${settingsState.file.warnings.join('；')}`)
        : null,
      h(
        'div',
        { className: 'nm-muted', style: { marginTop: '8px' } },
        '这些是库内运行参数：库内显式保存的值 > DSH 插件配置 > 默认值。改动在下一次会话 / 整理生效，无需重载插件。',
      ),
      h('div', { className: 'nm-settings-grid' }, ...rows),
      host !== null
        ? h(
            'div',
            { className: 'nm-setting-host' },
            h('div', { className: 'nm-muted', style: { marginBottom: '4px' } }, '宿主级只读（请在 DSH 插件配置中修改）'),
            ...hostRows,
          )
        : null,
      h(
        'div',
        { className: 'nm-row', style: { marginTop: '12px' } },
        h(
          'button',
          { type: 'button', className: 'nm-btn', disabled: settingsBusy, onClick: () => void saveRuntimeSettings(false) },
          '保存运行设置',
        ),
        h(
          'button',
          { type: 'button', className: 'nm-btn nm-btn-ghost', disabled: settingsBusy, onClick: () => void saveRuntimeSettings(true) },
          '恢复默认（清空库内覆盖）',
        ),
        settingsNotice !== null
          ? h('span', { className: 'nm-inline-msg' }, settingsNotice)
          : h('span', { className: 'nm-muted' }, '写入 .narrative/settings.json'),
      ),
    )
  }

  return h(
    'section',
    { className: 'nm-frame' },
    h(FrameCorners, null),
    h(
      'div',
      { className: 'nm-sec-head' },
      h('span', { className: 'nm-sec-title' }, '记忆节奏 · 运行设置'),
      h(
        'span',
        { className: 'nm-sec-sub' },
        settingsState === null
          ? '读取中…'
          : settingsState.file.status === 'corrupted'
            ? 'settings.json 损坏，已安全回退'
            : '写入 .narrative/settings.json',
      ),
    ),
    renderBody(),
  )
}
