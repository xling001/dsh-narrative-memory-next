// Client half of dsh-narrative-memory.
// Loader contract: a lazy factory whose id equals the package name; React comes
// from the host module table. Registration only — every resource is owned by
// apply() and released by the effect it returns.
window.__ModuleLoader__.load({
  id: 'dsh-narrative-memory',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const PANEL_ID = 'narrative-memory';
    const TAB_ID = 'dsh-narrative-memory/session';
    const TAB_KIND = 'narrativeSession';
    const BETTER_TAB_TYPE = 'narrative:session';
    const LOG = '[narrative-memory]';
    let clientCtx;

    // Editorial helpers: newspaper date line, Chinese stamps, and keyboard submit.
    const CN_MONTHS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
    const CN_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

    function cnDay(n) {
      const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
      if (n <= 10) return n === 10 ? '十' : digits[n] || String(n);
      if (n < 20) return '十' + (digits[n - 10] || '');
      const tens = Math.floor(n / 10);
      const ones = n % 10;
      return (digits[tens] || '') + '十' + (ones === 0 ? '' : digits[ones] || '');
    }

    function formatCnDate(d) {
      const now = d instanceof Date ? d : new Date();
      const month = CN_MONTHS[now.getMonth()] || String(now.getMonth() + 1);
      const day = cnDay(now.getDate());
      const week = CN_WEEKDAYS[now.getDay()] || '';
      return month + '月' + day + '日 · ' + week;
    }

    function kindLabel(kind) {
      if (kind === 'verbatim') return '现场';
      if (kind === 'note') return '手记';
      if (kind === 'habit') return '习惯';
      if (kind === 'motif') return '织线';
      if (kind === 'gap') return '留白';
      if (kind === 'repressed') return '封存';
      return kind || '';
    }

    function provLabel(prov) {
      if (prov === 'original') return '原话';
      if (prov === 'migrated') return '迁入';
      if (prov === 'derived') return '整理';
      return prov || '';
    }

    function presetLabel(preset) {
      if (preset === 'engineering') return '工程';
      if (preset === 'companion') return '陪伴';
      if (preset === 'writing') return '写作';
      if (preset === 'legal') return '法务';
      if (preset === 'general') return '日常';
      return preset || '';
    }

    function splitNoteTarget(text) {
      const raw = String(text || '');
      const m = /\s*\[指向\s+([^\]]+)\]\s*$/.exec(raw);
      if (!m) return { body: raw, target: '' };
      return { body: raw.slice(0, m.index).trim(), target: m[1].trim() };
    }

    function onCtrlEnter(submit) {
      return (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          submit();
        }
      };
    }

    function Ornament(text) {
      return h(
        'span',
        { className: 'nm-orn' },
        h('span', { className: 'nm-ornbar' }),
        h('span', { className: 'nm-orndot' }, '•'),
        h('span', { className: 'nm-ornbar' }),
        text ? h('span', { className: 'nm-orntext' }, text) : null,
        text ? h('span', { className: 'nm-ornbar' }) : null,
        text ? h('span', { className: 'nm-orndot' }, '•') : null,
        text ? h('span', { className: 'nm-ornbar' }) : null,
      );
    }

    function Icon(props) {
      const size = typeof props.size === 'number' && props.size > 0 ? props.size : 18;
      const width = props.active === true ? 1.7 : 1.35;
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: size,
          height: size,
          'aria-hidden': true,
          focusable: 'false',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: width,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          style: { display: 'block' },
        },
        h('path', { d: 'M2.6 3.4h10.8v9.2H2.6z' }),
        h('path', { d: 'M2.6 6.3h10.8' }),
        h('path', { d: 'M5.9 6.3v6.3' }),
      );
    }

    function Row(props) {
      return h(
        'div',
        { className: 'nm-row' },
        h('span', { className: 'nm-lab' }, props.label),
        h('span', { className: 'nm-val' }, props.value),
      );
    }

    function Page() {
      const [state, setState] = React.useState({ phase: 'loading', items: [], message: '' });
      const [selected, setSelected] = React.useState('');
      const [drafts, setDrafts] = React.useState({ pitfalls: '', rhythm: '', tone: '' });
      const [label, setLabel] = React.useState('她');
      const [saving, setSaving] = React.useState(false);
      const [notice, setNotice] = React.useState('');
      // Two panes: the workspaces whose climate she writes, and the whole vault read
      // from above. The second one loads only when she asks for it.
      const [pane, setPane] = React.useState('workspaces');
      const [vault, setVault] = React.useState({
        phase: 'idle',
        memories: [],
        claims: [],
        pinnedLimit: 3,
        message: '',
      });
      const [query, setQuery] = React.useState('');
      const [openRow, setOpenRow] = React.useState('');
      const [all, setAll] = React.useState(false);
      // The Horizon: two sections she can edit, and the previous version to compare with.
      const [horizon, setHorizon] = React.useState({ phase: 'idle', data: null, limit: 300, message: '' });
      const [hdraft, setHDraft] = React.useState({ standing: '', season: '' });
      const [hopen, setHOpen] = React.useState(false);
      const [hsnap, setHSnap] = React.useState({
        phase: 'idle',
        name: '',
        standing: '',
        season: '',
        message: '',
      });
      // 「我们」: her base text is hers to write; the 近况 paragraph stays read-only here.
      const [us, setUs] = React.useState({ phase: 'idle', data: null, seasonLimit: 120, message: '' });
      const [udraft, setUDraft] = React.useState('');

      const load = () => {
        callApi('/workspaces')
          .then((value) => setState({ phase: 'ok', items: (value && value.workspaces) || [], message: '' }))
          .catch((error) =>
            setState({ phase: 'error', items: [], message: String((error && error.message) || error) }),
          );
      };

      const loadVault = () => {
        setVault((current) => ({ ...current, phase: 'loading' }));
        callApi('/vault')
          .then((value) =>
            setVault({
              phase: 'ok',
              memories: (value && value.memories) || [],
              claims: (value && value.claims) || [],
              pinnedLimit: Number(value && value.pinnedLimit) || 3,
              message: '',
            }),
          )
          .catch((error) =>
            setVault({
              phase: 'error',
              memories: [],
              claims: [],
              message: String((error && error.message) || error),
            }),
          );
      };

      React.useEffect(() => {
        load();
        return undefined;
      }, []);

      const showWorkspaces = () => {
        setPane('workspaces');
        setNotice('');
      };

      const showVault = () => {
        setPane('vault');
        setNotice('');
        if (vault.phase === 'idle') loadVault();
      };

      const loadHorizon = () => {
        setHorizon((current) => ({ ...current, phase: 'loading' }));
        callApi('/horizon')
          .then((value) => {
            const data = (value && value.horizon) || null;
            setHorizon({
              phase: data === null ? 'empty' : 'ok',
              data: data,
              limit: Number(value && value.limit) || 300,
              message: '',
            });
            setHDraft(
              data === null
                ? { standing: '', season: '' }
                : { standing: data.standing || '', season: data.season || '' },
            );
          })
          .catch((error) =>
            setHorizon({
              phase: 'error',
              data: null,
              limit: 300,
              message: String((error && error.message) || error),
            }),
          );
      };

      const showHorizon = () => {
        setPane('horizon');
        setNotice('');
        if (horizon.phase === 'idle') loadHorizon();
      };

      const loadUs = () => {
        setUs((current) => ({ ...current, phase: 'loading' }));
        callApi('/us')
          .then((value) => {
            const data = (value && value.us) || null;
            setUs({
              phase: data === null ? 'empty' : 'ok',
              data: data,
              seasonLimit: Number(value && value.seasonLimit) || 120,
              message: '',
            });
            setUDraft(data === null ? '' : data.standing || '');
          })
          .catch((error) =>
            setUs({
              phase: 'error',
              data: null,
              seasonLimit: 120,
              message: String((error && error.message) || error),
            }),
          );
      };

      const showUs = () => {
        setPane('us');
        setNotice('');
        if (us.phase === 'idle') loadUs();
      };

      const pick = (workspace) => {
        setSelected(workspace.slug);
        setDrafts({ pitfalls: workspace.pitfalls, rhythm: workspace.rhythm, tone: workspace.tone });
        setLabel(workspace.userReferenceLabel || '她');
        setNotice('');
      };

      const save = () => {
        setSaving(true);
        setNotice('');
        postJson('/workspace-climate', {
          slug: selected,
          pitfalls: drafts.pitfalls,
          rhythm: drafts.rhythm,
          tone: drafts.tone,
        })
          .then((value) => {
            const saved = (value && value.workspace) || null;
            if (saved !== null) {
              setState((current) => ({
                ...current,
                items: current.items.map((item) => (item.slug === saved.slug ? { ...item, ...saved } : item)),
              }));
            }
            setNotice('已写进气候文件，下一场会话生效');
          })
          .catch((error) => setNotice('没写成：' + String((error && error.message) || error)))
          .finally(() => setSaving(false));
      };

      // The same pin act as the session tab, but answered from here so the whole list
      // stays the truth about what the opening snapshot will carry.
      const pinVault = (memory, pinned) => {
        setSaving(true);
        setNotice('');
        postJson('/memory-pin', { id: memory.id, pinned: pinned })
          .then((value) => {
            setVault((current) => ({
              ...current,
              memories: current.memories.map((row) =>
                row.id === memory.id ? { ...row, pinned: pinned } : row,
              ),
            }));
            setNotice(pinNotice(pinned, value));
          })
          .catch((error) => setNotice('没改成：' + String((error && error.message) || error)))
          .finally(() => setSaving(false));
      };

      // Both sections go as one write: the store patches each anchor in place, so her
      // edited headings survive and the model's `season` text is not lost either.
      const saveHorizon = () => {
        setSaving(true);
        setNotice('');
        postJson('/horizon', { standing: hdraft.standing, season: hdraft.season })
          .then((value) => {
            const saved = (value && value.horizon) || null;
            if (saved !== null) {
              setHorizon({ phase: 'ok', data: saved, limit: horizon.limit, message: '' });
              setHDraft({ standing: saved.standing || '', season: saved.season || '' });
            }
            setNotice(saved === null ? '写进去了，但没读到版本号' : '已写进视界 · 第 ' + String(saved.version) + ' 版');
          })
          .catch((error) => setNotice('没写成：' + String((error && error.message) || error)))
          .finally(() => setSaving(false));
      };

      // The newest snapshot is the version this write replaced, so it is the one worth
      // showing first; if multiple generations exist, she can switch among them.
      const openSnapshot = (specificName) => {
        const history = (horizon.data && horizon.data.history) || [];
        const picked =
          typeof specificName === 'string' && specificName.length > 0
            ? specificName
            : history.length === 0
              ? ''
              : history[history.length - 1];
        setHOpen(true);
        if (picked.length === 0) {
          setHSnap({ phase: 'none', name: '', standing: '', season: '', message: '' });
          return;
        }
        setHSnap({ phase: 'loading', name: picked, standing: '', season: '', message: '' });
        callApi('/horizon-snapshot?name=' + encodeURIComponent(picked))
          .then((value) => {
            const snapshot = (value && value.snapshot) || {};
            setHSnap({
              phase: 'ok',
              name: snapshot.name || picked,
              standing: snapshot.standing || '',
              season: snapshot.season || '',
              message: '',
            });
          })
          .catch((error) =>
            setHSnap({
              phase: 'error',
              name: picked,
              standing: '',
              season: '',
              message: String((error && error.message) || error),
            }),
          );
      };

      // The base only. The 近况 paragraph has the model's own length gate, and a panel
      // that wrote it here would be walking around that gate.
      const saveUs = () => {
        setSaving(true);
        setNotice('');
        postJson('/us', { standing: udraft })
          .then((value) => {
            const saved = (value && value.us) || null;
            if (saved !== null) {
              setUs({ phase: 'ok', data: saved, seasonLimit: us.seasonLimit, message: '' });
              setUDraft(saved.standing || '');
            }
            setNotice('已写进底盘 · 下一场开场会带着它');
          })
          .catch((error) => setNotice('没写成：' + String((error && error.message) || error)))
          .finally(() => setSaving(false));
      };

      const current = state.items.filter((item) => item.slug === selected)[0];
      const field = (key, heading) =>
        h(
          'div',
          { className: 'nm-field', key: key },
          h('span', { className: 'nm-fieldlabel' }, heading),
          h('textarea', {
            className: 'nm-textarea',
            rows: 2,
            value: drafts[key],
            placeholder: heading + '……',
            onKeyDown: onCtrlEnter(save),
            onChange: (event) => setDrafts((prev) => ({ ...prev, [key]: event.target.value })),
          }),
        );

      // The search is a plain substring match held here, not a query sent to the
      // vault: a few hundred rows filter instantly and there is nothing to index.
      const needle = query.trim().toLowerCase();
      const matches = (...parts) => parts.join(' ').toLowerCase().includes(needle);
      const hitMemories = vault.memories.filter(
        (memory) =>
          needle.length === 0 ||
          matches(memory.title || '', memory.body || '', memory.kind || ''),
      );
      const hitClaims = vault.claims.filter(
        (claim) =>
          needle.length === 0 ||
          matches(claim.statement || '', claim.entity || '', claim.attribute || ''),
      );
      // Counted the way the host counts: only active, non-cold, non-digested entries
      // actually reach the opening snapshot.
      const pinnedNow = vault.memories.filter((memory) => memory.pinned && memory.status === 'active');
      const pinLimit = vault.pinnedLimit || 3;

      // The right-hand column names only what is exceptional. Nearly every entry in
      // this vault is work-track and derived, so repeating that on every row is noise;
      // a companion-track entry and a voided or contested one do say so — those change
      // how the row should be read. Everything else stays on the date alone.
      const vaultRow = (key, stamp, name, meta, text, voided, pin) =>
        h(
          'div',
          { className: openRow === key ? 'nm-vbox nm-vbox-open' : 'nm-vbox', key: key },
          h(
            'div',
            { className: 'nm-vrow' },
            stamp ? h('span', { className: 'nm-stamp' }, stamp) : null,
            h(
              'button',
              {
                className: voided ? 'nm-vname nm-vnamebtn nm-struck' : 'nm-vname nm-vnamebtn',
                type: 'button',
                onClick: () => setOpenRow(openRow === key ? '' : key),
                'aria-expanded': openRow === key,
              },
              name,
            ),
            pin === undefined || pin === null
              ? null
              : h(
                  'button',
                  {
                    className: pin.pinned ? 'nm-pinbtn nm-pinned' : 'nm-pinbtn',
                    type: 'button',
                    onClick: () => pinVault(pin, pin.pinned !== true),
                    title: pin.pinned
                      ? '取消置顶：开场快照不再带它'
                      : '置顶：放进之后每一场开场的快照',
                  },
                  pin.pinned ? '✦ 已置顶' : '置顶',
                ),
            h('span', { className: 'nm-vmeta' }, meta),
          ),
          openRow === key
            ? h(
                'div',
                { className: 'nm-scenebody' },
                (text || '').split('\n').map((line, i) =>
                  line.trim().length > 0 ? h('p', { className: 'nm-line', key: String(i) }, line) : null,
                ),
              )
            : null,
        );

      const vaultHead = (title, count, rest) =>
        h(
          'p',
          { className: 'nm-vhead' },
          title + ' ' + String(count),
          rest === undefined ? null : h('span', { className: 'nm-vmore' }, rest),
        );

      // Nothing in the vault pane writes: voiding stays in the session tab, where the
      // context that justified the entry is still on screen.
      const vaultPane = h(
        'section',
        { className: 'nm-card' },
        h('h2', { className: 'nm-h2' }, '全库', h('em', { className: 'nm-en' }, 'vault')),
        h(
          'p',
          { className: 'nm-line nm-dim nm-climatehelp' },
          '整个库，不论哪一场写的；只读。要作废就回那一场的页签，那里看得见上下文。',
        ),
        h(
          'div',
          { className: 'nm-searchwrap' },
          h('span', { className: 'nm-searchmark', 'aria-hidden': true }, '⌕'),
          h('input', {
            className: 'nm-search',
            type: 'search',
            value: query,
            placeholder: '搜标题、正文、判断……',
            onChange: (event) => setQuery(event.target.value),
          }),
          query.length > 0
            ? h(
                'button',
                {
                  className: 'nm-searchclear',
                  type: 'button',
                  onClick: () => setQuery(''),
                  title: '清空检索词',
                },
                '×',
              )
            : null,
        ),
        pinnedNow.length > 0
          ? h(
              'p',
              { className: 'nm-line nm-dim nm-pinhelp' },
              pinnedNow.length > pinLimit
                ? '置顶 ' +
                  String(pinnedNow.length) +
                  ' 条 · 开场只带最近改过的 ' +
                  String(pinLimit) +
                  ' 条'
                : '置顶 ' +
                  String(pinnedNow.length) +
                  ' / ' +
                  String(pinLimit) +
                  ' · 下一场开场就带这几条',
            )
          : null,
        vault.phase === 'loading'
          ? h('p', { className: 'nm-line nm-dim' }, '正在读库……')
          : vault.phase === 'error'
            ? h(
                'p',
                { className: 'nm-line' },
                vault.message === STALE_HOST ? STALE_HOST : '读不到库：' + vault.message,
              )
            : h(
                'div',
                null,
                vaultHead('手记', hitMemories.length, needle.length === 0 ? undefined : '对上'),
                hitMemories.length === 0
                  ? h(
                      'p',
                      { className: 'nm-line nm-dim' },
                      needle.length === 0 ? '库里还没有手记。' : '没有对上的手记。',
                    )
                  : (all ? hitMemories : hitMemories.slice(0, 12)).map((memory) =>
                      vaultRow(
                        'm:' + memory.id,
                        kindLabel(memory.kind),
                        memory.title || memory.id,
                        [
                          memory.dateStamp,
                          memory.status === 'superseded' ? '已作废' : '',
                          memory.track === 'companion' ? '陪伴' : '',
                        ]
                          .filter(Boolean)
                          .join(' · '),
                        memory.body,
                        memory.status === 'superseded',
                        memory,
                      ),
                    ),
                vaultHead('判断', hitClaims.length),
                hitClaims.length === 0
                  ? h(
                      'p',
                      { className: 'nm-line nm-dim' },
                      needle.length === 0 ? '库里还没有判断。' : '没有对上的判断。',
                    )
                  : (all ? hitClaims : hitClaims.slice(0, 12)).map((claim) =>
                      vaultRow(
                        'c:' + claim.id,
                        claim.status === 'superseded' ? '旧判' : claim.status === 'disputed' ? '存疑' : '判断',
                        claim.statement || claim.id,
                        (claim.attribute || '') +
                          (claim.status === 'superseded'
                            ? ' · 已推翻'
                            : claim.status === 'disputed'
                              ? ' · 有争议'
                              : ''),
                        [
                          claim.entity ? claim.entity + ' · ' + (claim.attribute || '') : '',
                          claim.correctionNote ? '理由：' + claim.correctionNote : '',
                        ]
                          .filter(Boolean)
                          .join('\n'),
                        claim.status === 'superseded',
                      ),
                    ),
              ),
        vault.phase === 'ok' && !all && hitMemories.length + hitClaims.length > 24
          ? h(
              'button',
              { className: 'nm-btn nm-ghost', type: 'button', onClick: () => setAll(true) },
              '还要看全部 ' + String(hitMemories.length + hitClaims.length) + ' 条',
            )
          : null,
        vault.phase === 'ok'
          ? h(
              'div',
              { className: 'nm-boxrow' },
              h('button', { className: 'nm-btn nm-ghost', type: 'button', onClick: loadVault }, '重读'),
            )
          : null,
        notice ? h('p', { className: 'nm-line nm-dim nm-saved' }, notice) : null,
      );

      // Only the changed paragraphs are listed: an unchanged line tells her nothing,
      // and the whole point of looking back is to see what moved.
      const diffBlock = (label, before, after) => {
        const rows = diffLines(before, after);
        if (rows.length === 0) return null;
        return h(
          'div',
          { className: 'nm-diffblock' },
          h('p', { className: 'nm-vhead' }, label),
          rows.map((row, i) =>
            h(
              'p',
              { className: row.sign === '+' ? 'nm-diffrow nm-add' : 'nm-diffrow nm-del', key: String(i) },
              h('span', { className: 'nm-diffsign' }, row.sign),
              row.text,
            ),
          ),
        );
      };

      const diffRows = (() => {
        if (hsnap.phase !== 'ok') return [];
        return [
          diffBlock('常驻底盘', hsnap.standing, hdraft.standing),
          diffBlock('本季', hsnap.season, hdraft.season),
        ].filter((row) => row !== null);
      })();

      const counted = (text) => String(String(text || '').replace(/\s/g, '').length);

      const horizonPane = h(
        'section',
        { className: 'nm-card' },
        h('h2', { className: 'nm-h2' }, '此刻视界', h('em', { className: 'nm-en' }, 'horizon')),
        horizon.phase === 'ok' && horizon.data !== null
          ? h(
              'p',
              { className: 'nm-line nm-dim nm-climatehelp' },
              '第 ' +
                String(horizon.data.version) +
                ' 版 · 上次改的是' +
                (horizon.data.lastEditedBy === 'human' ? '你' : '模型') +
                (horizon.data.updatedAt ? ' · ' + horizon.data.updatedAt.slice(0, 10) : ''),
            )
          : null,
        horizon.phase === 'loading'
          ? h('p', { className: 'nm-line nm-dim' }, '正在读……')
          : horizon.phase === 'error'
            ? h(
                'p',
                { className: 'nm-line' },
                horizon.message === STALE_HOST ? STALE_HOST : '读不到：' + horizon.message,
              )
            : h(
                'div',
                null,
                h(
                  'div',
                  { className: 'nm-field' },
                  h('span', { className: 'nm-fieldlabel' }, '常驻底盘'),
                  h(
                    'p',
                    { className: 'nm-line nm-dim nm-climatehelp' },
                    '只有你能写这一栏——模型想改，代码会直接拒掉。',
                  ),
                  h('textarea', {
                    className: 'nm-textarea',
                    rows: 4,
                    value: hdraft.standing,
                    placeholder: '我一直站在哪儿、按什么标准出手……',
                    onKeyDown: onCtrlEnter(saveHorizon),
                    onChange: (event) => setHDraft((prev) => ({ ...prev, standing: event.target.value })),
                  }),
                ),
                h(
                  'div',
                  { className: 'nm-field' },
                  h('span', { className: 'nm-fieldlabel' }, '本季'),
                  h(
                    'p',
                    { className: 'nm-line nm-dim nm-climatehelp' },
                    '这一栏整理时会由模型更新；你手改的，下一次整理会看到 diff。',
                  ),
                  h('textarea', {
                    className: 'nm-textarea',
                    rows: 8,
                    value: hdraft.season,
                    placeholder: '这一季正在推进什么、还没了结什么……',
                    onKeyDown: onCtrlEnter(saveHorizon),
                    onChange: (event) => setHDraft((prev) => ({ ...prev, season: event.target.value })),
                  }),
                ),
                h(
                  'p',
                  { className: 'nm-line nm-dim nm-pinhelp' },
                  '底盘 ' +
                    counted(hdraft.standing) +
                    ' 字 · 本季 ' +
                    counted(hdraft.season) +
                    ' 字（' +
                    String(horizon.limit) +
                    ' 字是给模型的约束；你写超了不会被拒）',
                ),
                h(
                  'div',
                  { className: 'nm-boxrow' },
                  h(
                    'button',
                    { className: 'nm-btn', type: 'button', disabled: saving, onClick: saveHorizon },
                    saving ? '写入中…' : '写进视界',
                  ),
                  h('button', { className: 'nm-btn nm-ghost', type: 'button', onClick: loadHorizon }, '重读'),
                  h(
                    'button',
                    { className: 'nm-btn nm-ghost', type: 'button', onClick: () => openSnapshot() },
                    '看上一次',
                  ),
                  h('span', { className: 'nm-kbdhint' }, 'Ctrl+Enter 写入'),
                ),
              ),
        notice ? h('p', { className: 'nm-saved' }, notice) : null,
        hopen === true
          ? h(
              'div',
              { className: 'nm-diff' },
              h(
                'div',
                { className: 'nm-diffhead' },
                h(
                  'p',
                  { className: 'nm-vhead' },
                  hsnap.phase === 'ok' ? '上一次 · ' + hsnap.name : '上一次',
                ),
                h(
                  'button',
                  { className: 'nm-leave', type: 'button', onClick: () => setHOpen(false) },
                  '合上',
                ),
              ),
              horizon.data && Array.isArray(horizon.data.history) && horizon.data.history.length > 1
                ? h(
                    'div',
                    { className: 'nm-histstrip' },
                    horizon.data.history
                      .slice(-6)
                      .reverse()
                      .map((snapName, idx) =>
                        h(
                          'button',
                          {
                            key: snapName,
                            type: 'button',
                            className: hsnap.name === snapName ? 'nm-pt nm-on' : 'nm-pt',
                            onClick: () => openSnapshot(snapName),
                          },
                          idx === 0 ? '最近一版' : snapName.replace(/^horizon-/, '').replace(/\.md$/, ''),
                        ),
                      ),
                  )
                : null,
              hsnap.phase === 'loading'
                ? h('p', { className: 'nm-line nm-dim' }, '正在读……')
                : hsnap.phase === 'none'
                  ? h('p', { className: 'nm-line nm-dim' }, '还没有上一版——这份视界是第一次写下。')
                  : hsnap.phase === 'error'
                    ? h('p', { className: 'nm-line' }, '读不到那一版：' + hsnap.message)
                    : diffRows.length === 0
                      ? h('p', { className: 'nm-line nm-dim' }, '和上一版一样。')
                      : diffRows,
              hsnap.phase === 'ok'
                ? h(
                    'p',
                    { className: 'nm-line nm-dim nm-pinhelp' },
                    '− 是上一版有、+ 是现在框里有。保存过才会成为「现在」。',
                  )
                : null,
            )
          : null,
      );

      // Reading the 近况 is enough here: it is written in companion sessions, where the
      // length gate and the person rules apply, so changing it belongs there.
      const usPane = h(
        'section',
        { className: 'nm-card' },
        h('h2', { className: 'nm-h2' }, '我们', h('em', { className: 'nm-en' }, 'us')),
        us.phase === 'loading'
          ? h('p', { className: 'nm-line nm-dim' }, '正在读……')
          : us.phase === 'error'
            ? h(
                'p',
                { className: 'nm-line' },
                us.message === STALE_HOST ? STALE_HOST : '读不到：' + us.message,
              )
            : h(
                'div',
                null,
                h(
                  'div',
                  { className: 'nm-field' },
                  h('span', { className: 'nm-fieldlabel' }, '底盘'),
                  h(
                    'p',
                    { className: 'nm-line nm-dim nm-climatehelp' },
                    '我们之间是怎么一种关系、分寸在哪；只有你能写，模型没有通向这里的路。',
                  ),
                  h('textarea', {
                    className: 'nm-textarea',
                    rows: 6,
                    value: udraft,
                    placeholder: '她累的时候我把话说短；想深聊的时候我慢下来……',
                    onKeyDown: onCtrlEnter(saveUs),
                    onChange: (event) => setUDraft(event.target.value),
                  }),
                ),
                h('p', { className: 'nm-line nm-dim nm-pinhelp' }, '底盘 ' + counted(udraft) + ' 字'),
                h(
                  'div',
                  { className: 'nm-boxrow' },
                  h(
                    'button',
                    { className: 'nm-btn', type: 'button', disabled: saving, onClick: saveUs },
                    saving ? '写入中…' : '写进底盘',
                  ),
                  h('button', { className: 'nm-btn nm-ghost', type: 'button', onClick: loadUs }, '重读'),
                  h('span', { className: 'nm-kbdhint' }, 'Ctrl+Enter 写入'),
                ),
                h(
                  'div',
                  { className: 'nm-field nm-usseason' },
                  h('span', { className: 'nm-fieldlabel' }, '近况'),
                  h(
                    'p',
                    { className: 'nm-line nm-dim nm-climatehelp' },
                    '这一栏由模型在陪伴会话里写，最多 ' +
                      String(us.seasonLimit) +
                      ' 字；这里只让你看。',
                  ),
                  us.data !== null && (us.data.season || '').trim().length > 0
                    ? h('p', { className: 'nm-note' }, us.data.season)
                    : h('p', { className: 'nm-line nm-dim' }, '还没有近况。'),
                  h(
                    'p',
                    { className: 'nm-line nm-dim nm-climatehelp' },
                    '要改它的意思，就去那一场留一句批注——那条长度门是给模型的，界面不替你绕过去。',
                  ),
                ),
              ),
        notice ? h('p', { className: 'nm-saved' }, notice) : null,
      );

      const footLeft =
        pane === 'vault'
          ? vault.phase === 'ok'
            ? '手记 ' + String(vault.memories.length) + ' · 判断 ' + String(vault.claims.length)
            : ''
          : pane === 'horizon'
            ? horizon.phase === 'ok' && horizon.data !== null
              ? '第 ' + String(horizon.data.version) + ' 版 · 历史 ' + String((horizon.data.history || []).length) + ' 份'
              : ''
            : pane === 'us'
              ? us.phase === 'ok' && us.data !== null
                ? '底盘 ' + String(counted(us.data.standing)) + ' 字'
                : ''
              : state.phase === 'ok'
                ? state.items.length + ' 个工作区'
                : '';

      return h(
        'div',
        { className: 'nm-page' },
        h(
          'div',
          { className: 'nm-folio' },
          h(
            'header',
            { className: 'nm-masthead' },
            h(
              'div',
              { className: 'nm-masttop' },
              h('span', { className: 'nm-mastbrand' }, 'NARRATIVE ARCHIVE'),
              h('span', { className: 'nm-mastdate' }, formatCnDate(new Date())),
            ),
            h('div', { className: 'nm-drule' }),
            h(
              'div',
              { className: 'nm-masttitle' },
              h('span', { className: 'nm-eyebrow' }, '叙事记忆档案'),
              h('h1', { className: 'nm-title' }, '叙事记忆'),
              h('div', { className: 'nm-mastsub' }, Ornament('全局面板')),
            ),
          ),
          h(
            'nav',
            { className: 'nm-panes' },
            h(
              'button',
              {
                className: pane === 'workspaces' ? 'nm-pane nm-paneon' : 'nm-pane',
                type: 'button',
                onClick: showWorkspaces,
              },
              h('span', { className: 'nm-pnum' }, 'I'),
              '工作区',
            ),
            h(
              'button',
              {
                className: pane === 'vault' ? 'nm-pane nm-paneon' : 'nm-pane',
                type: 'button',
                onClick: showVault,
              },
              h('span', { className: 'nm-pnum' }, 'II'),
              '全库',
            ),
            h(
              'button',
              {
                className: pane === 'horizon' ? 'nm-pane nm-paneon' : 'nm-pane',
                type: 'button',
                onClick: showHorizon,
              },
              h('span', { className: 'nm-pnum' }, 'III'),
              '视界',
            ),
            h(
              'button',
              {
                className: pane === 'us' ? 'nm-pane nm-paneon' : 'nm-pane',
                type: 'button',
                onClick: showUs,
              },
              h('span', { className: 'nm-pnum' }, 'IV'),
              '我们',
            ),
          ),
          pane === 'vault'
            ? vaultPane
            : pane === 'horizon'
              ? horizonPane
              : pane === 'us'
                ? usPane
                : h(
          'div',
          null,
          h(
            'section',
            { className: 'nm-card' },
            h('h2', { className: 'nm-h2' }, '工作区', h('em', { className: 'nm-en' }, 'workspaces')),
            state.phase === 'loading'
              ? h('p', { className: 'nm-line nm-dim' }, '正在读库……')
              : state.phase === 'error'
                ? h(
                    'p',
                    { className: 'nm-line' },
                    state.message === STALE_HOST ? STALE_HOST : '读不到库：' + state.message,
                  )
                : state.items.length === 0
                  ? h('p', { className: 'nm-line nm-dim' }, '这个库里还没有工作区。')
                  : state.items.map((workspace, idx) =>
                      h(
                        'button',
                        {
                          key: workspace.slug,
                          className: workspace.slug === selected ? 'nm-wsrow nm-wson' : 'nm-wsrow',
                          type: 'button',
                          onClick: () => pick(workspace),
                        },
                        h('span', { className: 'nm-wsidx' }, String(idx + 1).padStart(2, '0')),
                        h('span', { className: 'nm-wsname' }, workspace.slug),
                        h('span', { className: 'nm-wsleader', 'aria-hidden': true }),
                        h(
                          'span',
                          { className: 'nm-wsmeta' },
                          workspace.sessionCount + ' 场会话',
                          ' · ',
                          h(
                            'span',
                            {
                              className:
                                workspace.pitfalls || workspace.rhythm || workspace.tone
                                  ? 'nm-wsstate nm-wsdone'
                                  : 'nm-wsstate',
                            },
                            workspace.pitfalls || workspace.rhythm || workspace.tone
                              ? '气候写过'
                              : '气候还空着',
                          ),
                        ),
                      ),
                    ),
          ),
          current === undefined
            ? h(
                'p',
                { className: 'nm-emptyhint' },
                '点一个工作区，写它的气候：在这个工作区里，事情一向如何、相处一向如何。',
              )
            : h(
                'section',
                { className: 'nm-card' },
                h(
                  'h2',
                  { className: 'nm-h2' },
                  '工作区气候 · ' + current.slug,
                  h('em', { className: 'nm-en' }, 'climate'),
                ),
                h(
                  'p',
                  { className: 'nm-line nm-dim nm-climatehelp' },
                  '这三栏只由人来写，模型不自动写；写完之后下一场会话就会带着它。',
                ),
                field('pitfalls', '这里的坑'),
                field('rhythm', label + '的节奏'),
                field('tone', '我的语气'),
                h(
                  'div',
                  { className: 'nm-boxrow' },
                  h('button', { className: 'nm-btn', type: 'button', disabled: saving, onClick: save }, saving ? '写入中…' : '写进气候文件'),
                  h(
                    'button',
                    { className: 'nm-btn nm-ghost', type: 'button', onClick: load },
                    '重读',
                  ),
                  h('span', { className: 'nm-kbdhint' }, 'Ctrl+Enter 写入'),
                ),
                notice ? h('p', { className: 'nm-saved' }, notice) : null,
                h('p', { className: 'nm-line nm-dim nm-wspath' }, current.climatePath),
              ),
            ),
          h(
            'footer',
            { className: 'nm-foot' },
            h('span', null, footLeft),
            Ornament(''),
            h(
              'span',
              { className: 'nm-meta' },
              pane === 'vault'
                ? '整库 · 只读'
                : pane === 'horizon' || pane === 'us'
                  ? '底盘只由人写'
                  : '气候只由人写',
            ),
          ),
        ),
      );
    }

    function TabTitle() {
      return h('span', { className: 'nm-tabtitle' }, '本场记忆');
    }

    const API_ROOT = '/dsh-narrative-memory/api';

    // A 404 here is not a broken request: the plugin on disk has the route, but the
    // running host process loaded its module table before that rebuild. Say so
    // plainly instead of handing back the bare route name.
    const STALE_HOST = '这一栏的路由还不存在 · DSH 还是上一次启动的那个进程，重启后就有了';

    async function unwrap(res) {
      const raw = await res.text();
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = null;
      }
      if (!res.ok || !parsed || parsed.ok !== true) {
        if (res.status === 404) throw new Error(STALE_HOST);
        if (parsed === null) throw new Error('回出来的不是信封：HTTP ' + String(res.status));
        throw new Error(parsed.message || parsed.error || 'HTTP ' + String(res.status));
      }
      return parsed.value;
    }

    function callApi(path) {
      return fetch(API_ROOT + path).then(unwrap);
    }

    function postJson(path, body) {
      return fetch(API_ROOT + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).then(unwrap);
    }
    // A pin is a promise about the next session, so the answer never pretends every
    // pinned entry travels: the opening snapshot takes the most recently touched few.
    function pinNotice(pinned, value) {
      if (pinned !== true) return '已取消置顶';
      const count = Number(value && value.pinnedCount) || 0;
      const limit = Number(value && value.pinnedLimit) || 0;
      if (limit > 0 && count > limit) {
        return '已置顶 · 现在有 ' + String(count) + ' 条，开场只带最近改过的 ' + String(limit) + ' 条';
      }
      return '已置顶 · 下一场开场会带它';
    }

    // Paragraph-level diff by longest common subsequence. The Horizon is a couple of
    // hundred characters, so an honest O(n·m) walk is cheaper than a dependency, and
    // paragraph granularity matches how it is written.
    function diffLines(before, after) {
      const a = String(before || '').split('\n');
      const b = String(after || '').split('\n');
      const n = a.length;
      const m = b.length;
      const table = [];
      for (let i = 0; i <= n; i += 1) table.push(new Array(m + 1).fill(0));
      for (let i = n - 1; i >= 0; i -= 1) {
        for (let j = m - 1; j >= 0; j -= 1) {
          table[i][j] =
            a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
        }
      }
      const out = [];
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (a[i] === b[j]) {
          i += 1;
          j += 1;
        } else if (table[i + 1][j] >= table[i][j + 1]) {
          out.push({ sign: '-', text: a[i] });
          i += 1;
        } else {
          out.push({ sign: '+', text: b[j] });
          j += 1;
        }
      }
      while (i < n) {
        out.push({ sign: '-', text: a[i] });
        i += 1;
      }
      while (j < m) {
        out.push({ sign: '+', text: b[j] });
        j += 1;
      }
      return out.filter((row) => row.text.trim().length > 0);
    }

    function sessionIdFromProps(props) {      const candidates = [
        props && props.scope ? props.scope.sessionId : undefined,
        props && props.params ? props.params.sessionId : undefined,
        props && props.tab && props.tab.params ? props.tab.params.sessionId : undefined,
        props && props.tab && props.tab.meta ? props.tab.meta.sessionId : undefined,
        props ? props.sessionId : undefined,
      ];
      return candidates.find((v) => typeof v === 'string' && v.length > 0);
    }

    function MoreButton(props) {
      if (props.hidden === 0 && props.expanded !== true) return null;
      const expanded = props.expanded === true;
      return h(
        'div',
        { className: 'nm-morewrap' },
        h('span', { className: 'nm-moreline' }),
        h(
          'button',
          { className: 'nm-more', type: 'button', onClick: props.onToggle, 'aria-expanded': expanded },
          expanded ? '收起' : '上面还有 ' + String(props.hidden) + ' 条',
          h('span', { className: 'nm-morearrow' }, expanded ? '⌃' : '⌄'),
        ),
        h('span', { className: 'nm-moreline' }),
      );
    }

    function TabSection(props) {
      const text = typeof props.text === 'string' ? props.text.trim() : '';
      return h(
        'section',
        {
          className: props.collapsed === true ? 'nm-tabsec nm-off' : 'nm-tabsec',
          id: props.anchor,
        },
        h(
          'h2',
          { className: 'nm-h2' },
          h(
            'button',
            {
              className: 'nm-h2btn',
              type: 'button',
              onClick: props.onToggle,
              'aria-expanded': props.collapsed !== true,
            },
            h('span', { className: 'nm-caret' }, '▸'),
            props.roman ? h('span', { className: 'nm-roman' }, props.roman) : null,
            props.title,
          ),
        ),
        text.length > 0
          ? text.split('\n').map((line, i) =>
              line.trim().length > 0
                ? h('p', { className: 'nm-line', key: String(i) }, line)
                : null,
            )
          : h('p', { className: 'nm-line nm-dim nm-quietempty' }, props.emptyHint),
      );
    }

    function Toc(props) {
      const items = props.items || [];
      return h(
        'nav',
        { className: 'nm-toc', 'aria-label': '本场记忆目录' },
        items.map((item) =>
          h(
            'button',
            {
              key: item.anchor,
              className:
                props.active === item.anchor
                  ? 'nm-tocitem nm-tocon'
                  : item.hasContent
                    ? 'nm-tocitem nm-tochas'
                    : 'nm-tocitem',
              type: 'button',
              onClick: () => {
                if (typeof props.onPick === 'function') props.onPick(item.anchor);
                const target = document.getElementById(item.anchor);
                if (target && typeof target.scrollIntoView === 'function') {
                  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              },
            },
            item.hasContent ? h('span', { className: 'nm-tocdot', 'aria-hidden': true }) : null,
            item.label,
          ),
        ),
      );
    }

    function ClaimRow(props) {
      const claim = props.claim || {};
      const status = claim.status || 'valid';
      const voided = status === 'superseded';
      const disputed = status === 'disputed';
      const statClass = voided
        ? 'nm-claimstat nm-stat-void'
        : disputed
          ? 'nm-claimstat nm-stat-disputed'
          : 'nm-claimstat nm-stat-valid';
      return h(
        'div',
        { className: voided ? 'nm-claim nm-superseded' : 'nm-claim' },
        h('span', { className: statClass }, voided ? '已推翻' : disputed ? '有争议' : '现行'),
        h(
          'span',
          { className: 'nm-claimtext' },
          claim.statement || claim.value || '',
          claim.correctionNote
            ? h('span', { className: 'nm-claimnote' }, claim.correctionNote)
            : null,
        ),
        h(
          'button',
          { className: 'nm-leave', type: 'button', onClick: props.onPoint, title: '指着这一条给模型留话' },
          '留给它',
        ),
        // A decision the model itself replaced is not hers to revive here: reviving it
        // would leave two live claims on the same subject.
        voided && claim.supersededBy
          ? null
          : h(
              'button',
              {
                className: 'nm-leave',
                type: 'button',
                onClick: props.onVerdict,
                title: voided ? '撤销作废，回到现行' : '标作废：只改状态，不动判断文本，要写一句理由',
              },
              voided ? '恢复' : '标作废',
            ),
      );
    }

    // One reason box for both ledgers: a verdict without a line saying why is only a
    // missing entry, so the button stays disabled until she writes one.
    function VoidBox(props) {
      const canSubmit = !props.saving && String(props.value).trim().length > 0;
      return h(
        'div',
        { className: 'nm-noteedit nm-inlinepanel' },
        h(
          'div',
          { className: 'nm-pointrow' },
          h('span', { className: 'nm-pointlab' }, '作废理由'),
          h('span', { className: 'nm-pointcue' }, props.cue),
        ),
        h('textarea', {
          className: 'nm-textarea',
          rows: 2,
          value: props.value,
          placeholder: '这条为什么不能再用……',
          onKeyDown: onCtrlEnter(() => {
            if (canSubmit) props.onSubmit();
          }),
          onChange: (event) => props.onChange(event.target.value),
        }),
        h(
          'div',
          { className: 'nm-boxrow' },
          h(
            'button',
            {
              className: 'nm-btn',
              type: 'button',
              disabled: !canSubmit,
              onClick: props.onSubmit,
            },
            props.saving ? '标记中…' : '标作废',
          ),
          h('button', { className: 'nm-btn nm-ghost', type: 'button', onClick: props.onCancel }, '取消'),
        ),
      );
    }

    function MemoryRow(props) {
      const memory = props.memory || {};
      const voided = memory.status === 'superseded';
      const provBadge = voided ? '已作废' : memory.pinned ? '✦ 置顶' : provLabel(memory.provenance);
      return h(
        'div',
        { className: props.expanded ? 'nm-scene nm-scene-open' : 'nm-scene' },
        h(
          'div',
          { className: 'nm-rowline' },
          h(
            'button',
            { className: 'nm-scenerow', type: 'button', onClick: props.onToggle, 'aria-expanded': props.expanded },
            h('span', { className: 'nm-stamp' }, kindLabel(memory.kind)),
            h('span', { className: voided ? 'nm-scenetitle nm-struck' : 'nm-scenetitle' }, memory.title || memory.id || ''),
            provBadge
              ? h('span', { className: memory.pinned && !voided ? 'nm-prov nm-prov-pin' : 'nm-prov' }, provBadge)
              : null,
          ),
          h(
            'button',
            { className: 'nm-leave', type: 'button', onClick: props.onPoint, title: '指着这一条给模型留话' },
            '留给它',
          ),
          h(
            'button',
            {
              className: memory.pinned ? 'nm-leave nm-pinned' : 'nm-leave',
              type: 'button',
              onClick: props.onPin,
              title: memory.pinned
                ? '取消置顶：开场快照不再带它'
                : '置顶：放进之后每一场开场的快照（最多几条，会告诉你）',
            },
            memory.pinned ? '已置顶' : '置顶',
          ),
          h(
            'button',
            {
              className: 'nm-leave',
              type: 'button',
              onClick: props.onVerdict,
              title: voided ? '撤销作废，回到现行' : '标作废：只改状态，不动正文，要写一句理由',
            },
            voided ? '恢复' : '标作废',
          ),
        ),
        props.expanded
          ? h(
              'div',
              { className: 'nm-scenebody' },
              (memory.body || '').split('\n').map((line, i) =>
                line.trim().length > 0 ? h('p', { className: 'nm-line', key: String(i) }, line) : null,
              ),
              voided && memory.supersededBy
                ? h('p', { className: 'nm-line nm-dim nm-voidnote' }, '这条被标作废，换成了 ' + props.refLabel(memory.supersededBy))
                : null,
              voided && memory.supersededReason
                ? h('p', { className: 'nm-line nm-dim nm-voidnote' }, '作废理由：' + memory.supersededReason)
                : null,
            )
          : null,
      );
    }

    function SceneRow(props) {
      const scene = props.scene || {};
      return h(
        'div',
        { className: props.expanded ? 'nm-scene nm-scene-open' : 'nm-scene' },
        h(
          'button',
          { className: 'nm-scenerow', type: 'button', onClick: props.onToggle, 'aria-expanded': props.expanded },
          h('span', { className: 'nm-turn' }, '第 ' + String(scene.turn || 0) + ' 轮'),
          h('span', { className: 'nm-scenetitle' }, scene.title || scene.id || ''),
          h('span', { className: 'nm-prov' }, provLabel(scene.provenance)),
        ),
        props.expanded
          ? h(
              'div',
              { className: 'nm-scenebody' },
              (scene.body || '').split('\n').map((line, i) =>
                line.trim().length > 0 ? h('p', { className: 'nm-line', key: String(i) }, line) : null,
              ),
              scene.quote
                ? h(
                    'blockquote',
                    { className: 'nm-quote' },
                    h('span', { className: 'nm-qmark', 'aria-hidden': true }, '“'),
                    scene.quote,
                  )
                : null,
            )
          : null,
      );
    }

    function TabBody(props) {
      const hostId = sessionIdFromProps(props);
      const [state, setState] = React.useState({ phase: hostId ? 'loading' : 'nosession' });
      const [expanded, setExpanded] = React.useState('');
      const [notes, setNotes] = React.useState([]);
      const [draft, setDraft] = React.useState('');
      const [editing, setEditing] = React.useState(false);
      const [saving, setSaving] = React.useState(false);
      const [notice, setNotice] = React.useState('');
      // A note can point at one thing: the page, Horizon, or one row she is looking
      // at. The pointer is just context written into her line — nothing acts on it.
      const [mailTarget, setMailTarget] = React.useState('page');
      // Her verdict: which entry is waiting for a reason, and what she typed.
      const [voiding, setVoiding] = React.useState('');
      const [voidReason, setVoidReason] = React.useState('');
      // A long session produces hundreds of rows. Show the most recent few of each
      // list and let her pull the rest, instead of rendering the whole vault shadow.
      const [showAll, setShowAll] = React.useState({});
      const LIST_LIMIT = 5;
      const sliceOf = (key, items) =>
        showAll[key] === true || items.length <= LIST_LIMIT ? items : items.slice(-LIST_LIMIT);
      const hiddenIn = (key, items) =>
        showAll[key] === true || items.length <= LIST_LIMIT ? 0 : items.length - LIST_LIMIT;
      const toggleAll = (key) => {
        setShowAll((current) => ({ ...current, [key]: current[key] !== true }));
      };
      // Whole sections fold, so a long report can be walked as headings first.
      const [collapsed, setCollapsed] = React.useState({});
      const foldOf = (key) => collapsed[key] === true;
      const toggleFold = (key) => {
        setCollapsed((current) => ({ ...current, [key]: current[key] !== true }));
      };
      // Trailing hooks only (preserves smoke-test seed order 0..11):
      // two-step delete guard for notes, and active TOC indicator.
      const [confirmDel, setConfirmDel] = React.useState(-1);
      const [activeSec, setActiveSec] = React.useState('nm-sec-notes');

      React.useEffect(() => {
        if (!hostId) {
          setState({ phase: 'nosession' });
          return undefined;
        }
        let alive = true;
        setState({ phase: 'loading' });
        const query = '?hostId=' + encodeURIComponent(hostId);
        Promise.all([
          callApi('/session-page' + query),
          callApi('/scenes' + query),
          callApi('/claims' + query),
          callApi('/memories' + query),
        ])
          .then(([pageValue, scenesValue, claimsValue, memoriesValue]) => {
            if (!alive) return;
            setState({
              phase: 'ok',
              page: pageValue ? pageValue.page : null,
              nsId: (pageValue && pageValue.nsId) || (scenesValue && scenesValue.nsId) || '',
              scenes: (scenesValue && scenesValue.scenes) || [],
              claims: (claimsValue && claimsValue.claims) || [],
              totals: (claimsValue && claimsValue.totals) || { active: 0, superseded: 0 },
              memories: (memoriesValue && memoriesValue.memories) || [],
              climate: (pageValue && pageValue.climate) || null,
              displayTitle: (pageValue && pageValue.displayTitle) || '',
            });
            setNotes((pageValue && pageValue.notes) || []);
          })
          .catch((error) => {
            if (!alive) return;
            setState({ phase: 'error', message: String((error && error.message) || error) });
          });
        return () => {
          alive = false;
        };
      }, [hostId]);

      const head = h(
        'header',
        { className: 'nm-tabhead' },
        h(
          'div',
          { className: 'nm-tabtop' },
          h('span', { className: 'nm-mastbrand' }, 'SESSION FOLIO'),
          state.phase === 'ok' && state.page && state.page.preset
            ? h('span', { className: 'nm-chip' }, presetLabel(state.page.preset))
            : null,
        ),
        h('div', { className: 'nm-drule' }),
        h('div', { className: 'nm-tabname' }, '本场记忆'),
      );

      if (state.phase === 'nosession') {
        return h(
          'div',
          { className: 'nm-tab' },
          head,
          h('p', { className: 'nm-line nm-dim' }, '还没有会话上下文，切到一场会话再看。'),
        );
      }
      if (state.phase === 'loading') {
        return h('div', { className: 'nm-tab' }, head, h('p', { className: 'nm-line nm-dim' }, '正在读这一场……'));
      }
      if (state.phase === 'error') {
        return h(
          'div',
          { className: 'nm-tab' },
          head,
          h('p', { className: 'nm-line' }, '读不到这一场。'),
          h('p', { className: 'nm-line nm-dim' }, state.message),
        );
      }
      if (!state.page) {
        return h(
          'div',
          { className: 'nm-tab' },
          head,
          h('p', { className: 'nm-line nm-dim' }, '这一场还没有此刻页——空白是合法的。'),
          h('div', { className: 'nm-tabfoot' }, Ornament(state.nsId || '留待明日')),
        );
      }

      const sections = state.page.sections || {};
      const scenes = state.scenes || [];
      const claims = state.claims || [];
      const totals = state.totals || { active: 0, superseded: 0 };
      const memories = state.memories || [];
      const climate = state.climate || null;
      // The climate belongs to the whole workspace, not to this session: three
      // columns she writes by hand, shown here so it is not invisible.
      const climateRows = climate
        ? [
            { label: '这里的坑', text: climate.pitfalls },
            { label: (climate.userReferenceLabel || '她') + '的节奏', text: climate.rhythm },
            { label: '我的语气', text: climate.tone },
          ]
        : [];

      const mailTargetName = (target) => {
        if (!target || target === 'page') return '这一段';
        if (target === 'horizon') return 'Horizon';
        const cut = String(target).indexOf(':');
        const kind = cut > 0 ? String(target).slice(0, cut) : String(target);
        if (kind === 'claim') return '这条结论';
        if (kind === 'memory') return '这条记忆';
        return '这一段';
      };

      // A receipt is a pointer, so show what it points at by name rather than by id:
      // the entry it names was produced by this session, so it is already on screen.
      const refLabel = (ref) => {
        if (!ref) return '';
        const cut = String(ref).indexOf(':');
        const kind = cut > 0 ? String(ref).slice(0, cut) : '';
        const id = cut > 0 ? String(ref).slice(cut + 1) : String(ref);
        const pool = kind === 'claim' ? claims : memories;
        const found = (pool || []).filter((entry) => entry.id === id)[0];
        const name = found ? (kind === 'claim' ? found.statement : found.title) : '';
        return name ? '「' + name + '」' : id;
      };

      const saveMail = (text) => {
        const next = typeof text === 'string' ? text : draft;
        if (next.trim().length === 0) return;
        const target = mailTarget;
        setSaving(true);
        setNotice('');
        postJson('/notes', {
          hostId: hostId,
          text: next,
          ...(target === 'page' ? {} : { target: target }),
        })
          .then((value) => {
            const entry = (value && value.entry) || { index: notes.length, text: next.trim(), replies: [] };
            setNotes((current) => [...current, entry]);
            setDraft('');
            setEditing(false);
            setMailTarget('page');
            setNotice('已写进工作记录 · 处理完会在下面写回执');
          })
          .catch((error) => {
            const raw = String((error && error.message) || error);
            const hint = /^POST \/notes/.test(raw)
              ? '宿主还没加载这条写入路由，重启 DSH 后再试'
              : raw;
            setNotice('没写进去：' + hint);
          })
          .finally(() => setSaving(false));
      };

      const patchRow = (listName, id, patch) => {
        setState((current) => ({
          ...current,
          [listName]: (current[listName] || []).map((row) => (row.id === id ? { ...row, ...patch } : row)),
        }));
      };

      // Her verdict is a status change with a reason, never an edit to the text.
      // Memories and decisions answer the same way, so they share this one path.
      const submitVerdict = (kind, row, voided) => {
        const reason = voidReason.trim();
        if (voided && reason.length === 0) return;
        const isClaim = kind === 'claim';
        setSaving(true);
        setNotice('');
        postJson(isClaim ? '/claim-verdict' : '/memory-verdict', {
          ...(isClaim ? {} : { hostId: hostId }),
          id: row.id,
          voided: voided,
          ...(voided ? { reason: reason } : {}),
        })
          .then((value) => {
            const updated = (isClaim ? value && value.claim : value && value.memory) || {};
            const status = updated.status || (voided ? 'superseded' : isClaim ? 'valid' : 'active');
            if (isClaim) {
              patchRow('claims', row.id, {
                status: status,
                ...(voided
                  ? { correctionNote: updated.correctionNote || reason }
                  : { correctionNote: undefined }),
              });
            } else {
              patchRow('memories', row.id, {
                status: status,
                ...(voided ? { supersededReason: reason } : { supersededReason: undefined }),
              });
            }
            setVoiding('');
            setVoidReason('');
            setNotice(
              voided
                ? isClaim
                  ? '已标作废 · 它不再参与召回'
                  : '已标作废 · 正文没动，召回不再带它'
                : '已恢复 · 它回到现行',
            );
          })
          .catch((error) => {
            setNotice('没改成：' + String((error && error.message) || error));
          })
          .finally(() => setSaving(false));
      };

      // Pinning is not a per-session act: it decides what every later session is handed
      // at the start. The host answers with the real count for exactly that reason.
      const pinMemory = (memory, pinned) => {
        setSaving(true);
        setNotice('');
        postJson('/memory-pin', { id: memory.id, pinned: pinned })
          .then((value) => {
            patchRow('memories', memory.id, { pinned: pinned });
            setNotice(pinNotice(pinned, value));
          })
          .catch((error) => setNotice('没改成：' + String((error && error.message) || error)))
          .finally(() => setSaving(false));
      };

      const openMailAt = (target) => {        setMailTarget(target);
        setDraft('');
        setEditing(true);
        setVoiding('');
        setNotice('');
      };

      const mailEditor = (withTargets) =>
        h(
          'div',
          { className: 'nm-noteedit' },
          h(
            'div',
            { className: 'nm-pointrow' },
            h('span', { className: 'nm-pointlab' }, '指向'),
            withTargets
              ? h(
                  'span',
                  { className: 'nm-pointopts' },
                  h(
                    'button',
                    {
                      className: mailTarget === 'page' ? 'nm-pt nm-on' : 'nm-pt',
                      type: 'button',
                      onClick: () => setMailTarget('page'),
                    },
                    '这一段',
                  ),
                  h(
                    'button',
                    {
                      className: mailTarget === 'horizon' ? 'nm-pt nm-on' : 'nm-pt',
                      type: 'button',
                      onClick: () => setMailTarget('horizon'),
                    },
                    'Horizon',
                  ),
                )
              : h('span', { className: 'nm-pointcue' }, mailTargetName(mailTarget)),
          ),
          h('textarea', {
            className: 'nm-textarea',
            rows: 3,
            value: draft,
            placeholder:
              mailTarget === 'page' ? '写给模型的一句话……' : '指着' + mailTargetName(mailTarget) + '说一句……',
            onKeyDown: onCtrlEnter(() => saveMail(draft)),
            onChange: (event) => setDraft(event.target.value),
          }),
          h(
            'div',
            { className: 'nm-boxrow' },
            h(
              'button',
              { className: 'nm-btn', type: 'button', disabled: saving || draft.trim().length === 0, onClick: () => saveMail(draft) },
              saving ? '放下中…' : '放下',
            ),
            h(
              'button',
              {
                className: 'nm-btn nm-ghost',
                type: 'button',
                onClick: () => {
                  setEditing(false);
                  setMailTarget('page');
                },
              },
              '取消',
            ),
            h('span', { className: 'nm-kbdhint' }, 'Ctrl+Enter 放下'),
          ),
        );

      // Deleting one note removes the line and its answers, exactly as she would edit
      // the file herself. Indices are positions in the file, so re-index after a delete.
      const removeNote = (index) => {
        setSaving(true);
        setConfirmDel(-1);
        postJson('/notes/remove', { hostId: hostId, index: index })
          .then((value) => {
            if (value && value.removed === false) {
              setNotice('那一行已经不在了，刷新看看');
              return;
            }
            setNotes((current) =>
              current.filter((_entry, i) => i !== index).map((entry, i) => ({ ...entry, index: i })),
            );
            setNotice('已删掉');
          })
          .catch((error) => setNotice('没删掉：' + String((error && error.message) || error)))
          .finally(() => setSaving(false));
      };

      const openMail = (notes || []).filter((entry) => (entry.replies || []).length === 0);
      const hasClimateText =
        climate !== null &&
        ((climate.pitfalls || '').trim().length > 0 ||
          (climate.rhythm || '').trim().length > 0 ||
          (climate.tone || '').trim().length > 0);

      return h(
        'div',
        { className: 'nm-tab' },
        head,
        h('p', { className: 'nm-line nm-dim nm-sessiontitle' }, state.displayTitle || state.page.title || '未命名'),
        state.displayTitle && state.page.title && state.displayTitle !== state.page.title
          ? h('p', { className: 'nm-line nm-dim nm-storedtitle' }, '库里记的标题：' + state.page.title)
          : null,
        h(Toc, {
          active: activeSec,
          onPick: setActiveSec,
          items: [
            { anchor: 'nm-sec-notes', label: '记录', hasContent: notes.length > 0 },
            { anchor: 'nm-sec-now', label: '此刻', hasContent: String(sections.now || '').trim().length > 0 },
            { anchor: 'nm-sec-facts', label: '更正', hasContent: String(sections.facts || '').trim().length > 0 },
            { anchor: 'nm-sec-open', label: '未完', hasContent: String(sections.open || '').trim().length > 0 },
            { anchor: 'nm-sec-claims', label: '账本', hasContent: claims.length > 0 },
            { anchor: 'nm-sec-scenes', label: '现场', hasContent: scenes.length > 0 },
            { anchor: 'nm-sec-memories', label: '手记', hasContent: memories.length > 0 },
            { anchor: 'nm-sec-climate', label: '气候', hasContent: hasClimateText },
          ],
        }),
        h(
          'section',
          {
            className: foldOf('notes') ? 'nm-tabsec nm-off' : 'nm-tabsec',
            id: 'nm-sec-notes',
          },
          h(
            'h2',
            { className: 'nm-h2' },
            h(
              'button',
              {
                className: 'nm-h2btn',
                type: 'button',
                onClick: () => toggleFold('notes'),
                'aria-expanded': !foldOf('notes'),
              },
              h('span', { className: 'nm-caret' }, '▸'),
              h('span', { className: 'nm-roman' }, 'I'),
              '工作记录',
            ),
            h(
              'span',
              { className: openMail.length > 0 ? 'nm-count nm-count-live' : 'nm-count' },
              openMail.length > 0 ? '未回 ' + openMail.length : notes.length > 0 ? String(notes.length) : '',
            ),
          ),
          notes.length === 0
            ? h('p', { className: 'nm-line nm-dim nm-quietempty' }, '这一场还没留过意见。')
            : sliceOf('notes', notes).map((entry, i) => {
                const at = notes.length - sliceOf('notes', notes).length + i;
                const split = splitNoteTarget(entry.text);
                const replies = entry.replies || [];
                return h(
                  'div',
                  { className: 'nm-ticket nm-noteblock', key: String(at) },
                  split.target
                    ? h(
                        'div',
                        { className: 'nm-tickethead' },
                        h('span', { className: 'nm-tickettag' }, '指向 ' + split.target),
                      )
                    : null,
                  h('p', { className: 'nm-note' }, split.target ? split.body : entry.text),
                  replies.length > 0
                    ? h(
                        'div',
                        { className: 'nm-replybox' },
                        replies.map((reply, r) =>
                          h('p', { className: 'nm-reply', key: String(r) }, '→ ' + reply),
                        ),
                      )
                    : null,
                  h(
                    'div',
                    { className: 'nm-ticketfoot' },
                    replies.length === 0
                      ? h('span', { className: 'nm-mailat' }, '• 它还没回')
                      : h('span', { className: 'nm-mailat nm-mailreplied' }, '✦ 已回'),
                    confirmDel === at
                      ? h(
                          'span',
                          { className: 'nm-confirmrow' },
                          h(
                            'button',
                            {
                              className: 'nm-btn nm-btn-sm',
                              type: 'button',
                              disabled: saving,
                              onClick: () => removeNote(at),
                            },
                            '确认删？',
                          ),
                          h(
                            'button',
                            {
                              className: 'nm-btn nm-ghost nm-btn-sm',
                              type: 'button',
                              onClick: () => setConfirmDel(-1),
                            },
                            '算了',
                          ),
                        )
                      : h(
                          'button',
                          {
                            className: 'nm-btn nm-ghost nm-btn-sm',
                            type: 'button',
                            disabled: saving,
                            onClick: () => setConfirmDel(at),
                          },
                          '删掉',
                        ),
                  ),
                );
              }),
          h(MoreButton, {
            hidden: hiddenIn('notes', notes),
            expanded: showAll.notes === true,
            onToggle: () => toggleAll('notes'),
          }),
          editing && (mailTarget === 'page' || mailTarget === 'horizon')
            ? mailEditor(true)
            : h(
                'button',
                { className: 'nm-noteempty', type: 'button', onClick: () => openMailAt('page') },
                notes.length > 0 ? '— 再留一句给它 —' : '— 读完了，留一句给它 —',
              ),
          notice ? h('p', { className: 'nm-saved' }, notice) : null,
        ),
        h(TabSection, { roman: 'II', title: '此刻在场', anchor: 'nm-sec-now', text: sections.now, emptyHint: '这一节还空着。', collapsed: foldOf('now'), onToggle: () => toggleFold('now') }),
        h(TabSection, { roman: 'III', title: '本场事实与更正', anchor: 'nm-sec-facts', text: sections.facts, emptyHint: '还没有更正。', collapsed: foldOf('facts'), onToggle: () => toggleFold('facts') }),
        h(TabSection, { roman: 'IV', title: '本场未完', anchor: 'nm-sec-open', text: sections.open, emptyHint: '没有悬着的事。', collapsed: foldOf('open'), onToggle: () => toggleFold('open') }),
        h(
          'section',
          {
            className: foldOf('claims') ? 'nm-tabsec nm-off' : 'nm-tabsec',
            id: 'nm-sec-claims',
          },
          h(
            'h2',
            { className: 'nm-h2' },
            h(
              'button',
              {
                className: 'nm-h2btn',
                type: 'button',
                onClick: () => toggleFold('claims'),
                'aria-expanded': !foldOf('claims'),
              },
              h('span', { className: 'nm-caret' }, '▸'),
              h('span', { className: 'nm-roman' }, 'V'),
              '决定账本',
            ),
            h('span', { className: 'nm-count' }, String(claims.length)),
          ),
          claims.length === 0
            ? h('p', { className: 'nm-line nm-dim' }, '这一场还没落下决定。')
            : sliceOf('claims', claims).map((claim) =>
                h(
                  'div',
                  { className: 'nm-claimbox', key: claim.id },
                  h(ClaimRow, {
                    claim,
                    onPoint: () => openMailAt('claim:' + claim.id),
                    onVerdict: () => {
                      setNotice('');
                      if (claim.status === 'superseded') {
                        submitVerdict('claim', claim, false);
                      } else {
                        setEditing(false);
                        setVoidReason('');
                        setVoiding('claim:' + claim.id);
                      }
                    },
                  }),
                  editing && mailTarget === 'claim:' + claim.id ? mailEditor(false) : null,
                  voiding === 'claim:' + claim.id
                    ? h(VoidBox, {
                        cue: '只改状态，不动判断文本',
                        value: voidReason,
                        onChange: setVoidReason,
                        onSubmit: () => submitVerdict('claim', claim, true),
                        onCancel: () => setVoiding(''),
                        saving: saving,
                      })
                    : null,
                ),
              ),
          h(MoreButton, {
            hidden: hiddenIn('claims', claims),
            expanded: showAll.claims === true,
            onToggle: () => toggleAll('claims'),
          }),
          totals && (totals.active > 0 || totals.superseded > 0)
            ? h(
                'p',
                { className: 'nm-line nm-dim nm-totals' },
                '全库另有 ' + String(totals.active) + ' 条现行 · ' + String(totals.superseded) + ' 条已推翻',
              )
            : null,
        ),
        h(
          'section',
          {
            className: foldOf('scenes') ? 'nm-tabsec nm-off' : 'nm-tabsec',
            id: 'nm-sec-scenes',
          },
          h(
            'h2',
            { className: 'nm-h2' },
            h(
              'button',
              {
                className: 'nm-h2btn',
                type: 'button',
                onClick: () => toggleFold('scenes'),
                'aria-expanded': !foldOf('scenes'),
              },
              h('span', { className: 'nm-caret' }, '▸'),
              h('span', { className: 'nm-roman' }, 'VI'),
              '第一现场',
            ),
            h('span', { className: 'nm-count' }, String(scenes.length)),
          ),
          scenes.length === 0
            ? h('p', { className: 'nm-line nm-dim' }, '这一场还没有现场。')
            : sliceOf('scenes', scenes).map((scene, index) =>
                h(SceneRow, { key: scene.id || String(index), scene, expanded: expanded === scene.id, onToggle: () => setExpanded(expanded === scene.id ? '' : scene.id) }),
              ),
          h(MoreButton, {
            hidden: hiddenIn('scenes', scenes),
            expanded: showAll.scenes === true,
            onToggle: () => toggleAll('scenes'),
          }),
        ),
        h(
          'section',
          {
            className: foldOf('memories') ? 'nm-tabsec nm-off' : 'nm-tabsec',
            id: 'nm-sec-memories',
          },
          h(
            'h2',
            { className: 'nm-h2' },
            h(
              'button',
              {
                className: 'nm-h2btn',
                type: 'button',
                onClick: () => toggleFold('memories'),
                'aria-expanded': !foldOf('memories'),
              },
              h('span', { className: 'nm-caret' }, '▸'),
              h('span', { className: 'nm-roman' }, 'VII'),
              '本场手记',
            ),
            h('span', { className: 'nm-count' }, String(memories.length)),
          ),
          memories.length === 0
            ? h('p', { className: 'nm-line nm-dim' }, '这一场还没写出记忆。')
            : sliceOf('memories', memories).map((memory, index) =>
                h(
                  'div',
                  { className: 'nm-membox', key: memory.id || String(index) },
                  h(MemoryRow, {
                    memory,
                    expanded: expanded === memory.id,
                    onToggle: () => setExpanded(expanded === memory.id ? '' : memory.id),
                    onPoint: () => openMailAt('memory:' + memory.id),
                    onPin: () => pinMemory(memory, memory.pinned !== true),
                    onVerdict: () => {
                      setNotice('');
                      if (memory.status === 'superseded') {
                        submitVerdict('memory', memory, false);
                      } else {
                        setEditing(false);
                        setVoidReason('');
                        setVoiding('memory:' + memory.id);
                      }
                    },
                    refLabel: refLabel,
                  }),
                  editing && mailTarget === 'memory:' + memory.id ? mailEditor(false) : null,
                  voiding === 'memory:' + memory.id
                    ? h(VoidBox, {
                        cue: '只改状态，不动正文',
                        value: voidReason,
                        onChange: setVoidReason,
                        onSubmit: () => submitVerdict('memory', memory, true),
                        onCancel: () => setVoiding(''),
                        saving: saving,
                      })
                    : null,
                ),
              ),
          h(MoreButton, {
            hidden: hiddenIn('memories', memories),
            expanded: showAll.memories === true,
            onToggle: () => toggleAll('memories'),
          }),
        ),
        h(
          'section',
          {
            className: foldOf('climate') ? 'nm-tabsec nm-off' : 'nm-tabsec',
            id: 'nm-sec-climate',
          },
          h(
            'h2',
            { className: 'nm-h2' },
            h(
              'button',
              {
                className: 'nm-h2btn',
                type: 'button',
                onClick: () => toggleFold('climate'),
                'aria-expanded': !foldOf('climate'),
              },
              h('span', { className: 'nm-caret' }, '▸'),
              h('span', { className: 'nm-roman' }, 'VIII'),
              '工作区气候',
            ),
            climate ? h('span', { className: 'nm-count' }, climate.projectSlug) : null,
          ),
          climate === null
            ? h('p', { className: 'nm-line nm-dim' }, '这个工作区还没有气候文件。')
            : [
                h(
                  'p',
                  { className: 'nm-line nm-dim nm-climatenote', key: 'note' },
                  '属于整个工作区，不属于这一场；要改只能改文件：Projects/' +
                    climate.projectSlug +
                    '/climate-' +
                    climate.projectSlug +
                    '.md',
                ),
                ...climateRows.map((row) =>
                  h(
                    'div',
                    { className: 'nm-row', key: row.label },
                    h('span', { className: 'nm-lab' }, row.label),
                    h(
                      'span',
                      { className: 'nm-val' },
                      row.text.trim().length > 0 ? row.text : h('span', { className: 'nm-dim' }, '（还空着）'),
                    ),
                  ),
                ),
              ],
        ),
        h('div', { className: 'nm-tabfoot' }, Ornament(state.nsId || '留待明日')),
      );
    }

    function HeaderAction(props) {
      const peer = clientCtx && typeof clientCtx.get === 'function' ? clientCtx.get('betterSidebar') : undefined;
      if (peer) return null;
      return h(
        'button',
        {
          className: 'nm-headerbtn',
          type: 'button',
          onClick: () => {
            if (props && typeof props.openNarrativeTab === 'function') props.openNarrativeTab();
          },
        },
        '本场记忆',
      );
    }

    function openNarrativeTab(sessionId) {
      const ctx = clientCtx;
      if (!ctx || typeof ctx.get !== 'function') return;
      const peer = ctx.get('betterSidebar');
      if (peer && typeof peer.openTab === 'function') {
        try {
          peer.openTab({ type: BETTER_TAB_TYPE });
          return;
        } catch (error) {
          console.warn(`${LOG} better-sidebar openTab failed`, error);
        }
      }
      const right = ctx.get('sidebarRight');
      if (!right) {
        console.warn(`${LOG} no right sidebar surface`);
        return;
      }
      try {
        if (typeof right.openTab === 'function') {
          right.openTab(TAB_KIND, { params: sessionId ? { sessionId } : {} });
          return;
        }
      } catch (error) {
        console.warn(`${LOG} openTab failed`, error);
      }
      if (sessionId && typeof right.openTabIn === 'function') {
        right.openTabIn(sessionId, TAB_KIND, { params: { sessionId } });
      }
    }

    // Paper grain: filtered noise, tiled. Soft-light against the pane's own tint so
    // the texture rides on the host's light or dark theme instead of assuming one.
    const PAPER_SVG =
      "<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'>" +
      "<filter id='g'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/>" +
      "<feColorMatrix type='saturate' values='0'/></filter>" +
      "<rect width='220' height='220' filter='url(#g)' opacity='0.5'/></svg>";
    const PAPER = 'data:image/svg+xml,' + encodeURIComponent(PAPER_SVG);

    const CSS = `
      .nm-page{
        --nm-accent:#A79BC7;
        --nm-accent-deep:#8F83B8;
        --nm-accent-soft:color-mix(in srgb, #A79BC7 14%, transparent);
        --nm-accent-mid:color-mix(in srgb, #A79BC7 26%, transparent);
        --nm-ink:var(--dsw-alias-label-primary);
        --nm-ink2:var(--dsw-alias-label-secondary);
        --nm-line:var(--dsw-alias-border-l1);
        --nm-rule:color-mix(in srgb, var(--dsw-alias-border-l1) 70%, #A79BC7);
        --nm-rule-strong:color-mix(in srgb, var(--dsw-alias-border-l1) 42%, #A79BC7);
        --nm-paper:color-mix(in srgb, var(--dsw-alias-bg-base) 96%, #A79BC7);
        --nm-surface:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 95%, #A79BC7);
        --nm-ticket:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 88%, #A79BC7);
        --nm-hover:color-mix(in srgb, #A79BC7 26%, var(--dsw-alias-label-primary));
        --nm-serif:"Source Han Serif SC","Noto Serif SC","Songti SC","STSong","Georgia",serif;
        --nm-body:"Source Han Serif SC","Noto Serif SC","Songti SC","LXGW WenKai","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",serif;
        --nm-latin:"Georgia","Baskerville","Palatino Linotype","Times New Roman",serif;
        --nm-mono:ui-monospace,"Cascadia Mono","SFMono-Regular",Consolas,monospace;
        box-sizing:border-box;
        height:100%;
        overflow:auto;
        padding:30px 32px 48px;
        color:var(--nm-ink);
        background-color:var(--nm-paper);
        background-image:url("${PAPER}");
        background-repeat:repeat;
        background-size:220px 220px;
        background-blend-mode:soft-light;
        font:400 13.5px/1.8 var(--nm-body);
      }
      .nm-page *{box-sizing:border-box}
      .nm-folio{max-width:760px;margin:0 auto}

      /* Editorial masthead & double-rule (HEIMA ILLUSTRE folio grammar) */
      .nm-masthead{margin-bottom:20px}
      .nm-masttop,.nm-tabtop{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:6px}
      .nm-mastbrand{font:400 10.5px/1.4 var(--nm-latin);letter-spacing:.24em;text-transform:uppercase;color:var(--nm-ink);opacity:.88}
      .nm-mastdate{font:400 10.5px/1.4 var(--nm-body);letter-spacing:.08em;color:var(--nm-ink2)}
      .nm-drule{height:5px;border-top:2px solid var(--nm-rule-strong);border-bottom:1px solid var(--nm-rule);margin-bottom:16px}
      .nm-masttitle{text-align:center;padding:2px 0 4px}
      .nm-eyebrow{display:block;margin-bottom:4px;font:400 10px/1.5 var(--nm-body);letter-spacing:.22em;color:var(--nm-ink2)}
      .nm-title{margin:0;font:600 22px/1.35 var(--nm-serif);letter-spacing:.22em;text-indent:.22em;color:var(--nm-ink)}
      .nm-mastsub{margin-top:8px;display:flex;justify-content:center}

      /* Typographic ornament: — • — */
      .nm-orn{display:inline-flex;align-items:center;gap:6px;color:var(--nm-ink2);font:400 10.5px/1.4 var(--nm-body);letter-spacing:.14em}
      .nm-ornbar{display:inline-block;width:16px;height:1px;background:var(--nm-rule-strong);opacity:.75}
      .nm-orndot{color:var(--nm-accent);font-size:9px;line-height:1}
      .nm-orntext{padding:0 4px;color:var(--nm-ink2)}

      .nm-chip{padding:2px 9px;border-radius:999px;border:1px solid var(--nm-rule);
        background:var(--nm-accent-soft);color:var(--nm-ink2);
        font:400 9.5px/1.5 var(--nm-body);letter-spacing:.1em}

      /* Periodical navigation strip */
      .nm-panes{display:flex;justify-content:center;gap:28px;margin:0 0 20px;padding:8px 0;
        border-top:1px solid var(--nm-rule);border-bottom:1px solid var(--nm-rule)}
      .nm-pane{display:inline-flex;align-items:baseline;gap:6px;padding:3px 4px 4px;border:none;
        border-bottom:2px solid transparent;background:none;cursor:pointer;color:var(--nm-ink2);
        font:400 13px/1.5 var(--nm-serif);letter-spacing:.12em;transition:color .15s ease,border-color .15s ease}
      .nm-pnum{font:400 9.5px/1 var(--nm-latin);letter-spacing:.08em;color:var(--nm-accent);opacity:.72}
      .nm-pane:hover{color:var(--nm-hover)}
      .nm-pane.nm-paneon{color:var(--nm-ink);border-bottom-color:var(--nm-accent)}
      .nm-pane.nm-paneon .nm-pnum{opacity:1}

      /* Museum-print double-hairline card */
      .nm-card{position:relative;background:var(--nm-surface);border:1px solid var(--nm-rule);
        border-radius:10px;padding:20px 24px;margin-bottom:16px;
        box-shadow:inset 0 0 0 3px var(--nm-paper),inset 0 0 0 4px color-mix(in srgb,var(--nm-rule) 42%,transparent)}
      .nm-h2{margin:0 0 12px;padding-bottom:8px;border-bottom:1px solid color-mix(in srgb,var(--nm-rule) 65%,transparent);
        font:600 14px/1.4 var(--nm-serif);letter-spacing:.12em;display:flex;align-items:baseline;gap:8px}
      .nm-en{font:400 9.5px/1.4 var(--nm-latin);letter-spacing:.2em;
        text-transform:uppercase;color:var(--nm-ink2);opacity:.72;font-style:italic}
      .nm-row{display:flex;gap:12px;padding:6px 0;border-top:1px dotted var(--nm-rule)}
      .nm-row:first-of-type{border-top:none}
      .nm-lab{flex:0 0 64px;color:var(--nm-ink2);font:400 10.5px/1.9 var(--nm-body);letter-spacing:.06em}
      .nm-val{flex:1;min-width:0;font:400 13px/1.85 var(--nm-body)}
      .nm-line{margin:0 0 7px;font:400 13.5px/1.85 var(--nm-body)}
      .nm-struck{color:var(--nm-ink2);text-decoration:line-through;opacity:.75}
      .nm-quietempty{font-size:12.5px;opacity:.75;padding:2px 0}
      .nm-emptyhint{margin:14px auto;text-align:center;color:var(--nm-ink2);
        font:400 12.5px/1.8 var(--nm-body);letter-spacing:.04em;opacity:.85}

      /* Colophon footer */
      .nm-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;
        margin-top:22px;padding-top:12px;border-top:2px double var(--nm-rule);
        color:var(--nm-ink2);font:400 10.5px/1.6 var(--nm-mono);letter-spacing:.04em}
      .nm-meta{color:var(--nm-accent);letter-spacing:.1em;font-family:var(--nm-body)}

      /* Botanical catalog workspace rows */
      .nm-wsrow{display:flex;align-items:baseline;gap:10px;width:100%;
        padding:9px 12px;margin:2px 0;border:1px solid transparent;border-radius:7px;background:transparent;
        cursor:pointer;color:inherit;text-align:left;font:inherit;transition:background .15s ease,border-color .15s ease}
      .nm-wsrow:hover{background:var(--nm-accent-soft);border-color:color-mix(in srgb,var(--nm-rule) 55%,transparent)}
      .nm-wsrow.nm-wson{background:var(--nm-accent-soft);border-color:var(--nm-rule);
        box-shadow:inset 3px 0 0 var(--nm-accent)}
      .nm-wsidx{flex:0 0 auto;font:400 10px/1.6 var(--nm-latin);letter-spacing:.1em;color:var(--nm-accent);opacity:.85}
      .nm-wsname{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        font:500 13.5px/1.7 var(--nm-serif);letter-spacing:.04em}
      .nm-wsleader{flex:1 1 20px;border-bottom:1px dotted var(--nm-rule);opacity:.6;transform:translateY(-3px)}
      .nm-wsmeta{flex:0 0 auto;color:var(--nm-ink2);font:400 10.5px/1.6 var(--nm-mono);letter-spacing:.03em}
      .nm-wsstate{font-family:var(--nm-body);letter-spacing:.04em}
      .nm-wsdone{color:var(--nm-accent)}

      /* Fields & paper textareas */
      .nm-field{margin:0 0 14px}
      .nm-fieldlabel{display:inline-flex;align-items:center;gap:6px;margin-bottom:5px;color:var(--nm-ink);
        font:600 11.5px/1.5 var(--nm-serif);letter-spacing:.1em}
      .nm-fieldlabel::before{content:"◆";font-size:6px;color:var(--nm-accent);opacity:.85}
      .nm-climatehelp{font-size:11.5px;margin-bottom:10px;line-height:1.75}
      .nm-wspath{font:400 10px/1.6 var(--nm-mono);margin-top:12px;opacity:.7}

      /* Vault lookup & botanical specimen list */
      .nm-searchwrap{display:flex;align-items:center;gap:8px;margin:2px 0 16px;padding:6px 10px;
        background:var(--nm-ticket);border:1px solid var(--nm-rule);border-radius:7px;transition:border-color .15s ease}
      .nm-searchwrap:focus-within{border-color:var(--nm-accent);box-shadow:0 0 0 3px var(--nm-accent-soft)}
      .nm-searchmark{color:var(--nm-accent);font-size:13px;line-height:1;opacity:.85}
      .nm-search{flex:1;min-width:0;padding:0;background:none;border:none;color:inherit;outline:none;
        font:400 13px/1.6 var(--nm-body)}
      .nm-search::placeholder{color:var(--nm-ink2);opacity:.65}
      .nm-searchclear{padding:0 5px;border:none;background:none;cursor:pointer;color:var(--nm-ink2);
        font-size:14px;line-height:1;opacity:.7}
      .nm-searchclear:hover{color:var(--nm-ink);opacity:1}

      .nm-vhead{display:flex;align-items:baseline;gap:8px;margin:18px 0 4px;padding-bottom:4px;
        border-bottom:1px solid color-mix(in srgb,var(--nm-rule) 55%,transparent);
        color:var(--nm-ink2);font:400 10px/1.6 var(--nm-mono);letter-spacing:.14em;text-transform:uppercase}
      .nm-vhead:first-child{margin-top:4px}
      .nm-vmore{margin-left:auto;letter-spacing:.04em;opacity:.8}
      .nm-vbox{border-top:1px dotted var(--nm-rule);transition:background .15s ease}
      .nm-vbox:first-of-type{border-top:none}
      .nm-vbox-open{background:color-mix(in srgb,var(--nm-accent-soft) 55%,transparent);border-radius:6px;padding:0 8px}
      .nm-vrow{display:flex;align-items:center;gap:10px;width:100%;padding:8px 0;background:none;
        border:none;color:inherit;text-align:left;font:inherit}
      .nm-vnamebtn{flex:1;min-width:0;padding:0;border:none;background:none;color:inherit;
        text-align:left;cursor:pointer;font:inherit}
      .nm-vrow:hover .nm-vname{color:var(--nm-hover)}
      .nm-vname{flex:1;min-width:0;font:400 13.5px/1.85 var(--nm-body)}
      .nm-vmeta{flex:0 0 auto;color:var(--nm-ink2);font:400 10px/1.6 var(--nm-mono);letter-spacing:.03em}

      /* Engraved miniature stamps */
      .nm-stamp{flex:0 0 auto;padding:1px 6px;border-radius:4px;border:1px solid var(--nm-rule);
        background:var(--nm-ticket);color:var(--nm-ink2);
        font:400 10px/1.5 var(--nm-body);letter-spacing:.08em}
      .nm-pinbtn{flex:0 0 auto;padding:1px 8px;border-radius:999px;border:1px solid transparent;
        background:none;cursor:pointer;color:var(--nm-ink2);opacity:.44;
        font:400 10px/1.6 var(--nm-body);letter-spacing:.06em;transition:all .15s ease}
      .nm-vrow:hover .nm-pinbtn,.nm-pinbtn:focus-visible{opacity:.95;border-color:var(--nm-rule)}
      .nm-pinbtn:hover{color:var(--nm-hover);border-color:var(--nm-accent)}
      .nm-pinbtn.nm-pinned{opacity:1;color:var(--nm-accent);border-color:color-mix(in srgb,var(--nm-accent) 55%,transparent);
        background:var(--nm-accent-soft)}

      .nm-pinhelp{font-size:11.5px;margin:-4px 0 12px}
      .nm-usseason{margin-top:20px;padding-top:16px;border-top:2px double var(--nm-rule)}

      /* Proofreader diff block & history snapshot switcher */
      .nm-diff{margin-top:16px;padding:14px 16px;border-top:2px double var(--nm-rule);
        background:var(--nm-ticket);border-radius:8px;border:1px solid var(--nm-rule)}
      .nm-diffhead{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
      .nm-diffhead .nm-vhead{margin:0;border:none;padding:0}
      .nm-histstrip{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
      .nm-diffblock + .nm-diffblock{margin-top:12px}
      .nm-diffrow{display:flex;gap:8px;margin:0 0 5px;padding:2px 6px;border-radius:4px;
        font:400 12.5px/1.8 var(--nm-body)}
      .nm-diffsign{flex:0 0 12px;color:var(--nm-ink2);font:600 11px/1.9 var(--nm-mono)}
      .nm-diffrow.nm-add{color:var(--nm-hover);background:var(--nm-accent-soft)}
      .nm-diffrow.nm-del{color:var(--nm-ink2);text-decoration:line-through;opacity:.78}

      /* Right sidebar: Session Folio */
      .nm-tab{
        --nm-ink:var(--dsw-alias-label-primary);
        --nm-ink2:var(--dsw-alias-label-secondary);
        --nm-line:var(--dsw-alias-border-l1);
        --nm-accent:#A79BC7;
        --nm-accent-soft:color-mix(in srgb, #A79BC7 14%, transparent);
        --nm-accent-mid:color-mix(in srgb, #A79BC7 26%, transparent);
        --nm-rule:color-mix(in srgb, var(--dsw-alias-border-l1) 70%, #A79BC7);
        --nm-rule-strong:color-mix(in srgb, var(--dsw-alias-border-l1) 42%, #A79BC7);
        --nm-paper:color-mix(in srgb, var(--dsw-alias-bg-base) 96%, #A79BC7);
        --nm-surface:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 95%, #A79BC7);
        --nm-ticket:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 88%, #A79BC7);
        --nm-hover:color-mix(in srgb, #A79BC7 26%, var(--dsw-alias-label-primary));
        --nm-serif:"Source Han Serif SC","Noto Serif SC","Songti SC","STSong","Georgia",serif;
        --nm-body:"Source Han Serif SC","Noto Serif SC","Songti SC","LXGW WenKai","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",serif;
        --nm-latin:"Georgia","Baskerville","Palatino Linotype","Times New Roman",serif;
        --nm-mono:ui-monospace,"Cascadia Mono","SFMono-Regular",Consolas,monospace;
        box-sizing:border-box;height:100%;overflow:auto;padding:18px 20px 28px;
        color:var(--nm-ink);
        background-color:var(--nm-paper);
        background-image:url("${PAPER}");
        background-repeat:repeat;background-size:220px 220px;background-blend-mode:soft-light;
        font:400 13.5px/1.8 var(--nm-body);
      }
      .nm-tab *{box-sizing:border-box}
      .nm-tabhead{margin-bottom:10px}
      .nm-tabhead .nm-drule{margin-bottom:10px}
      .nm-tabname{font:600 17px/1.35 var(--nm-serif);letter-spacing:.18em;color:var(--nm-ink)}
      .nm-sessiontitle{margin:2px 0 8px;font-size:13px;letter-spacing:.02em}
      .nm-storedtitle{font-size:10.5px;opacity:.62;margin:-4px 0 10px}

      /* Sticky index strip with content dots */
      .nm-toc{position:sticky;top:-18px;z-index:3;display:flex;flex-wrap:wrap;gap:4px 10px;
        margin:0 0 12px;padding:9px 0 8px;
        background:var(--nm-paper);
        border-top:1px solid color-mix(in srgb,var(--nm-rule) 55%,transparent);
        border-bottom:1px solid var(--nm-rule)}
      .nm-tocitem{display:inline-flex;align-items:center;gap:4px;padding:1px 2px;border:none;
        border-bottom:1.5px solid transparent;background:none;cursor:pointer;
        color:var(--nm-ink2);font:400 10.5px/1.6 var(--nm-body);letter-spacing:.08em;
        opacity:.72;transition:color .15s ease,opacity .15s ease,border-color .15s ease}
      .nm-tocitem.nm-tochas{opacity:.95;color:var(--nm-ink)}
      .nm-tocitem:hover{color:var(--nm-accent);opacity:1}
      .nm-tocitem.nm-tocon{color:var(--nm-accent);border-bottom-color:var(--nm-accent);opacity:1}
      .nm-tocdot{width:4px;height:4px;border-radius:999px;background:var(--nm-accent);display:inline-block}
      .nm-tocitem:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);
        outline-offset:2px;border-radius:3px}

      /* Numbered editorial sections */
      .nm-tabsec{scroll-margin-top:46px;padding:16px 0 8px;border-top:1px solid var(--nm-rule)}
      .nm-tabsec:first-of-type{border-top:none;padding-top:6px}
      .nm-tabsec .nm-h2{font-size:13.5px;margin:0 0 10px;padding-bottom:0;border-bottom:none}
      .nm-tabsec .nm-line{font-size:13.5px;line-height:1.92;margin:0 0 7px}
      .nm-h2btn{display:inline-flex;align-items:center;gap:6px;padding:0;border:none;background:none;
        cursor:pointer;color:inherit;font:inherit;letter-spacing:inherit;text-align:left}
      .nm-h2btn:hover{color:var(--nm-hover)}
      .nm-h2btn:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);
        outline-offset:2px;border-radius:3px}
      .nm-roman{font:400 10.5px/1 var(--nm-latin);letter-spacing:.08em;color:var(--nm-accent);min-width:16px}
      .nm-caret{display:inline-block;font-size:9px;line-height:1;color:var(--nm-ink2);
        transform:rotate(90deg);transition:transform .16s ease;opacity:.75}
      .nm-off .nm-caret{transform:rotate(0)}
      .nm-off>.nm-h2{margin-bottom:0;opacity:.72}
      .nm-off>*:not(.nm-h2){display:none}
      .nm-count{margin-left:auto;color:var(--nm-ink2);font:400 9.5px/1.4 var(--nm-mono);letter-spacing:.04em}
      .nm-count-live{padding:1px 7px;border-radius:999px;background:var(--nm-accent-soft);
        border:1px solid color-mix(in srgb,var(--nm-accent) 45%,transparent);color:var(--nm-accent)}

      .nm-climatenote{font-size:11px;line-height:1.7;margin-bottom:8px;max-width:62ch}
      .nm-dim{color:var(--nm-ink2)}
      .nm-tabfoot{margin-top:20px;padding-top:12px;border-top:2px double var(--nm-rule);
        display:flex;justify-content:center;color:var(--nm-ink2)}
      .nm-tabtitle{font:400 11px/1.3 system-ui,sans-serif;letter-spacing:0;white-space:nowrap}
      .nm-headerbtn{padding:4px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);
        background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}
      .nm-headerbtn:hover{color:var(--dsw-alias-label-primary)}

      /* Collector letter-slip (Working Record / Inbox) */
      .nm-ticket{position:relative;margin-bottom:12px;padding:12px 14px 10px;max-width:62ch;
        background:var(--nm-ticket);border:1px solid var(--nm-rule);border-radius:8px;
        box-shadow:inset 3px 0 0 var(--nm-accent),inset 0 0 0 2px color-mix(in srgb,var(--nm-paper) 75%,transparent)}
      .nm-tickethead{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
      .nm-tickettag{padding:1px 7px;border-radius:4px;border:1px solid color-mix(in srgb,var(--nm-accent) 45%,transparent);
        background:var(--nm-accent-soft);color:var(--nm-accent);
        font:400 9.5px/1.5 var(--nm-mono);letter-spacing:.03em}
      .nm-note{margin:0;max-width:62ch;font:400 13.5px/1.85 var(--nm-body);color:var(--nm-ink)}
      .nm-usseason .nm-note{padding:12px 16px;border-radius:7px;background:var(--nm-ticket);
        border:1px solid var(--nm-rule);border-left:3px solid var(--nm-accent)}
      .nm-replybox{margin-top:10px;padding:8px 0 2px 12px;border-top:1px dotted var(--nm-rule);
        border-left:1.5px solid color-mix(in srgb,var(--nm-accent) 40%,transparent)}
      .nm-reply{margin:0 0 4px;color:var(--nm-ink2);font:400 12px/1.8 var(--nm-body);max-width:62ch}
      .nm-reply:last-child{margin-bottom:0}
      .nm-ticketfoot{display:flex;align-items:center;justify-content:space-between;gap:8px;
        margin-top:9px;padding-top:7px;border-top:1px dotted color-mix(in srgb,var(--nm-rule) 65%,transparent)}
      .nm-mailat{color:var(--nm-ink2);font:400 10px/1.5 var(--nm-body);letter-spacing:.06em}
      .nm-mailreplied{color:var(--nm-accent);opacity:.9}
      .nm-confirmrow{display:inline-flex;gap:6px;align-items:center}

      /* Editors, buttons & feedback banners */
      .nm-noteedit{display:flex;flex-direction:column;gap:8px}
      .nm-inlinepanel{padding:10px 12px;border-radius:8px;background:var(--nm-ticket);border:1px solid var(--nm-rule)}
      .nm-textarea{width:100%;max-width:62ch;box-sizing:border-box;resize:vertical;
        background:var(--nm-ticket);color:var(--nm-ink);border:1px solid var(--nm-rule);border-radius:7px;
        padding:9px 12px;font:400 13.5px/1.85 var(--nm-body);transition:border-color .15s ease,box-shadow .15s ease}
      .nm-textarea:focus{outline:none;border-color:var(--nm-accent);box-shadow:0 0 0 3px var(--nm-accent-soft)}
      .nm-noteempty{display:block;width:100%;max-width:62ch;text-align:center;cursor:pointer;
        padding:10px 12px;border:1px dashed var(--nm-rule-strong);border-radius:8px;background:transparent;
        color:var(--nm-ink2);font:400 12.5px/1.6 var(--nm-serif);letter-spacing:.1em;
        transition:border-color .15s ease,color .15s ease,background .15s ease}
      .nm-noteempty:hover{border-color:var(--nm-accent);color:var(--nm-hover);background:var(--nm-accent-soft)}
      .nm-boxrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .nm-btn{padding:5px 14px;border-radius:999px;border:1px solid var(--nm-accent);cursor:pointer;
        background:var(--nm-accent-soft);color:var(--nm-ink);
        font:400 12px/1.5 var(--nm-body);letter-spacing:.06em;transition:background .15s ease,border-color .15s ease}
      .nm-btn:hover{background:var(--nm-accent-mid)}
      .nm-btn:disabled{opacity:.45;cursor:default}
      .nm-btn.nm-ghost{border-color:var(--nm-rule);background:transparent;color:var(--nm-ink2)}
      .nm-btn.nm-ghost:hover{border-color:var(--nm-accent);color:var(--nm-hover)}
      .nm-btn-sm{padding:2px 10px;font-size:11px}
      .nm-kbdhint{margin-left:auto;color:var(--nm-ink2);opacity:.62;font:400 10px/1.5 var(--nm-mono);letter-spacing:.02em}
      .nm-saved{margin:10px 0 2px;padding:6px 11px;max-width:62ch;border-radius:6px;
        border:1px solid color-mix(in srgb,var(--nm-accent) 42%,transparent);
        background:var(--nm-accent-soft);color:var(--nm-ink);
        font:400 11.5px/1.65 var(--nm-body);letter-spacing:.04em}
      .nm-saved::before{content:"✦ ";color:var(--nm-accent)}

      /* Expand-older divider */
      .nm-morewrap{display:flex;align-items:center;gap:10px;margin:12px 0 6px}
      .nm-moreline{flex:1;height:1px;background:var(--nm-rule);opacity:.55}
      .nm-more{display:inline-flex;align-items:center;gap:5px;padding:1px 4px;background:none;border:none;
        cursor:pointer;color:var(--nm-ink2);font:400 10.5px/1.7 var(--nm-body);
        letter-spacing:.06em;transition:color .15s ease}
      .nm-more:hover{color:var(--nm-accent)}
      .nm-morearrow{font-size:11px;line-height:1;opacity:.8;transform:translateY(-1px)}
      .nm-more:focus-visible,.nm-scenerow:focus-visible,.nm-headerbtn:focus-visible{
        outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);outline-offset:2px;border-radius:4px}

      /* Target picker & row action verbs */
      .nm-pointrow{display:flex;align-items:center;gap:6px;
        color:var(--nm-ink2);font:400 10px/1.6 var(--nm-body);letter-spacing:.06em}
      .nm-pointlab{opacity:.72}
      .nm-pointopts{display:inline-flex;gap:5px}
      .nm-pt{padding:1px 9px;border-radius:999px;border:1px solid var(--nm-rule);background:transparent;
        cursor:pointer;color:var(--nm-ink2);font:inherit;letter-spacing:inherit;transition:all .15s ease}
      .nm-pt:hover{color:var(--nm-hover);border-color:var(--nm-accent)}
      .nm-pt.nm-on{color:var(--nm-ink);border-color:var(--nm-accent);background:var(--nm-accent-soft)}
      .nm-pt:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);outline-offset:1px}
      .nm-pointcue{color:var(--nm-accent);opacity:.95}
      .nm-leave{flex:0 0 auto;padding:1px 4px;border:none;border-bottom:1px dotted var(--nm-rule);
        background:none;cursor:pointer;opacity:.52;color:var(--nm-ink2);
        font:400 10px/1.6 var(--nm-body);letter-spacing:.05em;transition:opacity .15s ease,color .15s ease,border-color .15s ease}
      .nm-claim .nm-leave{margin-left:auto;align-self:center;border-bottom:none}
      .nm-claim .nm-leave + .nm-leave{margin-left:4px}
      .nm-claimbox:hover .nm-leave,.nm-rowline:hover .nm-leave,.nm-leave:focus-visible{opacity:1}
      .nm-leave.nm-pinned{opacity:.95;color:var(--nm-accent);border-bottom-color:var(--nm-accent)}
      .nm-leave:hover{color:var(--nm-hover);border-bottom-color:var(--nm-accent)}

      /* Scenes, memories & decision ledger rows */
      .nm-rowline{display:flex;align-items:center;gap:8px}
      .nm-rowline .nm-scenerow{flex:1;min-width:0}
      .nm-claimbox{border-top:1px dotted var(--nm-rule)}
      .nm-claimbox:first-of-type{border-top:none}
      .nm-claimbox .nm-noteedit,.nm-membox .nm-noteedit{margin:6px 0 12px 14px}
      .nm-voidnote{font-size:11.5px;letter-spacing:.02em;margin-top:4px}
      .nm-scene{border-top:1px dotted var(--nm-rule);transition:background .15s ease}
      .nm-scene:first-of-type{border-top:none}
      .nm-scene-open{background:color-mix(in srgb,var(--nm-accent-soft) 50%,transparent);border-radius:6px;padding:0 8px}
      .nm-scenerow{display:flex;align-items:center;gap:8px;width:100%;padding:7px 0;background:none;
        border:none;color:inherit;text-align:left;cursor:pointer;font:inherit}
      .nm-scenerow:hover .nm-scenetitle{color:var(--nm-hover)}
      .nm-turn{flex:0 0 auto;padding:1px 6px;border-radius:4px;border:1px solid var(--nm-rule);
        background:var(--nm-ticket);color:var(--nm-ink2);font:400 9.5px/1.5 var(--nm-mono)}
      .nm-scenetitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        font:400 13.5px/1.75 var(--nm-body)}
      .nm-prov{flex:0 0 auto;color:var(--nm-ink2);font:400 9.5px/1.5 var(--nm-body);letter-spacing:.05em;opacity:.75}
      .nm-prov-pin{color:var(--nm-accent);opacity:1}
      .nm-scenebody{padding:4px 0 12px 12px;border-left:1.5px solid var(--nm-rule-strong);margin:0 0 4px 4px}
      .nm-scenebody .nm-line{font-size:13px;line-height:1.9;margin:0 0 6px}
      .nm-quote{position:relative;margin:8px 0 2px;padding:8px 12px 8px 14px;border-radius:6px;
        border-left:2px solid var(--nm-accent);background:var(--nm-ticket);
        color:var(--nm-ink2);font:400 12.5px/1.85 var(--nm-body)}
      .nm-qmark{margin-right:3px;color:var(--nm-accent);font:700 16px/1 var(--nm-latin);vertical-align:-2px;opacity:.8}

      .nm-claim{display:flex;align-items:baseline;gap:8px;padding:8px 0;font:400 13.5px/1.85 var(--nm-body)}
      .nm-claimstat{flex:0 0 auto;padding:1px 6px;border-radius:4px;border:1px solid var(--nm-rule);
        font:400 9.5px/1.5 var(--nm-body);letter-spacing:.06em;color:var(--nm-ink2)}
      .nm-stat-valid{border-color:color-mix(in srgb,var(--nm-accent) 45%,transparent);
        background:var(--nm-accent-soft);color:var(--nm-accent)}
      .nm-stat-disputed{border-color:color-mix(in srgb,#C9975B 55%,transparent);
        background:color-mix(in srgb,#C9975B 14%,transparent);color:var(--nm-ink)}
      .nm-stat-void{border-style:dotted;opacity:.72}
      .nm-claimtext{flex:1;min-width:0}
      .nm-superseded .nm-claimtext{text-decoration:line-through;color:var(--nm-ink2);opacity:.78}
      .nm-claimnote{display:block;text-decoration:none;font:400 11.5px/1.75 var(--nm-body);
        color:var(--nm-ink2);opacity:.85;margin-top:3px;padding-left:8px;border-left:1px dotted var(--nm-rule)}
      .nm-totals{margin-top:10px;font-size:11px;opacity:.8}

      /* Reading text width cap */
      .nm-tab .nm-line,
      .nm-tab .nm-claimtext,
      .nm-tab .nm-scenetitle,
      .nm-tab .nm-scenebody .nm-line{
        font-family:var(--nm-body);
        font-weight:400;
        letter-spacing:.01em;
        max-width:62ch;
      }
    `;

    return {
      inject: ['slots'],
      apply(ctx) {
        clientCtx = ctx;

        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-narrative-memory', 'client');
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => style.remove();
        }, 'narrative-memory: client styles');

        if (typeof ctx.inject === 'function') {
          // The tab-type registry may arrive after this factory applies, so watch
          // for it instead of a one-shot read that can miss permanently.
          ctx.effect(
            () =>
              ctx.inject(['sidebarRightTabs'], (injected) => {
                const tabs = injected.get('sidebarRightTabs');
                if (tabs && typeof tabs.register === 'function') {
                  return tabs.register({ id: TAB_ID, kind: TAB_KIND, title: () => '本场记忆' });
                }
                return undefined;
              }),
            'narrative-memory: session tab type',
          );
          // Optional peer: when Better Sidebar hosts tabs, register there too and
          // let its start-page card be the entry (the header button hides).
          ctx.effect(
            () =>
              ctx.inject(['betterSidebar'], (injected) => {
                const peer = injected.get('betterSidebar');
                if (peer && typeof peer.registerTab === 'function') {
                  return peer.registerTab({
                    id: BETTER_TAB_TYPE,
                    title: () => '本场记忆',
                    description: () => '这一场的此刻页与第一现场',
                    icon: (size) => Icon({ size }),
                    order: 60,
                    single: true,
                    component: TabBody,
                  });
                }
                return undefined;
              }),
            'narrative-memory: better-sidebar tab',
          );
        }

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => '叙事记忆' },
            Icon,
          ),
        );

        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID }, Page),
        );

        ctx.slots.inject('sidebar.right.pane.tab', () =>
          ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, TabBody),
        );

        ctx.slots.inject('sidebar.right.pane.tab.title', () =>
          ctx.slots.register({ name: 'sidebar.right.pane.tab.title', key: TAB_ID }, TabTitle),
        );

        ctx.slots.inject('conversation.session.header.utilities', () =>
          ctx.slots.register(
            {
              name: 'conversation.session.header.utilities',
              id: 'narrative-session-tab',
              order: -5,
              inject: (sessionId) => ({
                openNarrativeTab: () => openNarrativeTab(sessionId),
              }),
            },
            HeaderAction,
          ),
        );

        console.log(`${LOG} client half mounted`);
      },
    };
  },
});
