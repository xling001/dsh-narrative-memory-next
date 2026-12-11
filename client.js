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

      const showVault = () => {
        setPane('vault');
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
      // showing. Only its two sections are compared, since that is what she edits.
      const openSnapshot = () => {
        const history = (horizon.data && horizon.data.history) || [];
        const name = history.length === 0 ? '' : history[history.length - 1];
        setHOpen(true);
        if (name.length === 0) {
          setHSnap({ phase: 'none', name: '', standing: '', season: '', message: '' });
          return;
        }
        setHSnap({ phase: 'loading', name: name, standing: '', season: '', message: '' });
        callApi('/horizon-snapshot?name=' + encodeURIComponent(name))
          .then((value) => {
            const snapshot = (value && value.snapshot) || {};
            setHSnap({
              phase: 'ok',
              name: snapshot.name || name,
              standing: snapshot.standing || '',
              season: snapshot.season || '',
              message: '',
            });
          })
          .catch((error) =>
            setHSnap({
              phase: 'error',
              name: name,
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
      const vaultRow = (key, name, meta, text, voided, pin) =>
        h(
          'div',
          { className: 'nm-vbox', key: key },
          h(
            'div',
            { className: 'nm-vrow' },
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
                    className: pin.pinned ? 'nm-leave nm-pinned' : 'nm-leave',
                    type: 'button',
                    onClick: () => pinVault(pin, pin.pinned !== true),
                    title: pin.pinned
                      ? '取消置顶：开场快照不再带它'
                      : '置顶：放进之后每一场开场的快照',
                  },
                  pin.pinned ? '已置顶' : '置顶',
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
        h('input', {
          className: 'nm-search',
          type: 'search',
          value: query,
          placeholder: '搜标题、正文、判断……',
          onChange: (event) => setQuery(event.target.value),
        }),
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
                        memory.kind ? memory.kind + ' · ' + (memory.title || memory.id) : memory.title || memory.id,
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
                    { className: 'nm-btn nm-ghost', type: 'button', onClick: openSnapshot },
                    '看上一次',
                  ),
                ),
              ),
        notice ? h('p', { className: 'nm-line nm-dim nm-saved' }, notice) : null,
        hopen === true
          ? h(
              'div',
              { className: 'nm-diff' },
              h(
                'p',
                { className: 'nm-vhead' },
                hsnap.phase === 'ok' ? '上一次 · ' + hsnap.name : '上一次',
              ),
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
        notice ? h('p', { className: 'nm-line nm-dim nm-saved' }, notice) : null,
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
          'header',
          { className: 'nm-head' },
          h('span', { className: 'nm-mark' }),
          h('h1', { className: 'nm-title' }, '叙事记忆'),
          h('span', { className: 'nm-chip' }, '全局面板'),
        ),
        h(
          'nav',
          { className: 'nm-panes' },
          h(
            'button',
            {
              className: pane === 'workspaces' ? 'nm-pane nm-paneon' : 'nm-pane',
              type: 'button',
              onClick: () => setPane('workspaces'),
            },
            '工作区',
          ),
          h(
            'button',
            {
              className: pane === 'vault' ? 'nm-pane nm-paneon' : 'nm-pane',
              type: 'button',
              onClick: showVault,
            },
            '全库',
          ),
          h(
            'button',
            {
              className: pane === 'horizon' ? 'nm-pane nm-paneon' : 'nm-pane',
              type: 'button',
              onClick: showHorizon,
            },
            '视界',
          ),
          h(
            'button',
            {
              className: pane === 'us' ? 'nm-pane nm-paneon' : 'nm-pane',
              type: 'button',
              onClick: showUs,
            },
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
                : state.items.map((workspace) =>
                    h(
                      'button',
                      {
                        key: workspace.slug,
                        className: workspace.slug === selected ? 'nm-wsrow nm-wson' : 'nm-wsrow',
                        type: 'button',
                        onClick: () => pick(workspace),
                      },
                      h('span', { className: 'nm-wsname' }, workspace.slug),
                      h(
                        'span',
                        { className: 'nm-wsmeta' },
                        workspace.sessionCount + ' 场会话',
                        ' · ',
                        workspace.pitfalls || workspace.rhythm || workspace.tone
                          ? '气候写过'
                          : '气候还空着',
                      ),
                    ),
                  ),
        ),
        current === undefined
          ? h(
              'p',
              { className: 'nm-line nm-dim' },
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
              ),
              notice ? h('p', { className: 'nm-line nm-dim nm-saved' }, notice) : null,
              h('p', { className: 'nm-line nm-dim nm-wspath' }, current.climatePath),
            ),
          ),
        h(
          'footer',
          { className: 'nm-foot' },
          h('span', null, footLeft),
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
            props.title,
          ),
        ),
        text.length > 0
          ? text.split('\n').map((line, i) =>
              line.trim().length > 0
                ? h('p', { className: 'nm-line', key: String(i) }, line)
                : null,
            )
          : h('p', { className: 'nm-line nm-dim' }, props.emptyHint),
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
              className: 'nm-tocitem',
              type: 'button',
              onClick: () => {
                const target = document.getElementById(item.anchor);
                if (target && typeof target.scrollIntoView === 'function') {
                  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
              },
            },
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
      return h(
        'div',
        { className: voided ? 'nm-claim nm-superseded' : 'nm-claim' },
        h('span', { className: 'nm-claimstat' }, voided ? '已推翻' : disputed ? '有争议' : '现行'),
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
      return h(
        'div',
        { className: 'nm-noteedit' },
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
              disabled: props.saving || String(props.value).trim().length === 0,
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
      return h(
        'div',
        { className: 'nm-scene' },
        h(
          'div',
          { className: 'nm-rowline' },
          h(
            'button',
            { className: 'nm-scenerow', type: 'button', onClick: props.onToggle, 'aria-expanded': props.expanded },
            h('span', { className: 'nm-kind' }, memory.kind || ''),
            h('span', { className: voided ? 'nm-scenetitle nm-struck' : 'nm-scenetitle' }, memory.title || memory.id || ''),
            h(
              'span',
              { className: 'nm-prov' },
              voided ? '已作废' : memory.pinned ? '置顶' : memory.provenance || '',
            ),
          ),
          h(
            'button',
            { className: 'nm-leave', type: 'button', onClick: props.onPoint, title: '指着这一条给模型留话' },
            '留给它',
          ),
          h(
            'button',
            {
              className: 'nm-leave',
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
        { className: 'nm-scene' },
        h(
          'button',
          { className: 'nm-scenerow', type: 'button', onClick: props.onToggle, 'aria-expanded': props.expanded },
          h('span', { className: 'nm-turn' }, '第 ' + String(scene.turn || 0) + ' 轮'),
          h('span', { className: 'nm-scenetitle' }, scene.title || scene.id || ''),
          h('span', { className: 'nm-prov' }, scene.provenance || ''),
        ),
        props.expanded
          ? h(
              'div',
              { className: 'nm-scenebody' },
              (scene.body || '').split('\n').map((line, i) =>
                line.trim().length > 0 ? h('p', { className: 'nm-line', key: String(i) }, line) : null,
              ),
              scene.quote ? h('blockquote', { className: 'nm-quote' }, scene.quote) : null,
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
        'div',
        { className: 'nm-tabhead' },
        h('span', { className: 'nm-mark' }),
        h('span', { className: 'nm-tabname' }, '本场记忆'),
        state.phase === 'ok' && state.page
          ? h('span', { className: 'nm-chip' }, state.page.preset || '')
          : null,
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
          h('div', { className: 'nm-tabfoot' }, state.nsId || ''),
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
            onChange: (event) => setDraft(event.target.value),
          }),
          h(
            'div',
            { className: 'nm-boxrow' },
            h(
              'button',
              { className: 'nm-btn', type: 'button', disabled: saving, onClick: () => saveMail(draft) },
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
          ),
        );

      // Deleting one note removes the line and its answers, exactly as she would edit
      // the file herself. Indices are positions in the file, so re-index after a delete.
      const removeNote = (index) => {
        setSaving(true);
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

      return h(
        'div',
        { className: 'nm-tab' },
        head,
        h('p', { className: 'nm-line nm-dim nm-sessiontitle' }, state.displayTitle || state.page.title || '未命名'),
        state.displayTitle && state.page.title && state.displayTitle !== state.page.title
          ? h('p', { className: 'nm-line nm-dim nm-storedtitle' }, '库里记的标题：' + state.page.title)
          : null,
        h(Toc, {
          items: [
            { anchor: 'nm-sec-notes', label: '记录' },
            { anchor: 'nm-sec-now', label: '此刻' },
            { anchor: 'nm-sec-facts', label: '更正' },
            { anchor: 'nm-sec-open', label: '未完' },
            { anchor: 'nm-sec-claims', label: '账本' },
            { anchor: 'nm-sec-scenes', label: '现场' },
            { anchor: 'nm-sec-memories', label: '手记' },
            { anchor: 'nm-sec-climate', label: '气候' },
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
              '工作记录',
            ),
            h('span', { className: 'nm-count' }, openMail.length > 0 ? '未回 ' + openMail.length : ''),
          ),
          notes.length === 0
            ? h('p', { className: 'nm-line nm-dim' }, '这一场还没留过意见。')
            : sliceOf('notes', notes).map((entry, i) => {
                const at = notes.length - sliceOf('notes', notes).length + i;
                return h(
                  'div',
                  { className: 'nm-noteedit nm-noteblock', key: String(at) },
                  h('p', { className: 'nm-note' }, entry.text),
                  (entry.replies || []).map((reply, r) =>
                    h('p', { className: 'nm-reply', key: String(r) }, '→ ' + reply),
                  ),
                  h(
                    'div',
                    { className: 'nm-boxrow' },
                    (entry.replies || []).length === 0
                      ? h('span', { className: 'nm-mailat' }, '它还没回')
                      : null,
                    h(
                      'button',
                      {
                        className: 'nm-btn nm-ghost',
                        type: 'button',
                        disabled: saving,
                        onClick: () => removeNote(at),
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
                notes.length > 0 ? '再留一句……' : '读完了，留一句……',
              ),
          notice ? h('p', { className: 'nm-line nm-dim nm-saved' }, notice) : null,
        ),
        h(TabSection, { title: '此刻在场', anchor: 'nm-sec-now', text: sections.now, emptyHint: '这一节还空着。', collapsed: foldOf('now'), onToggle: () => toggleFold('now') }),
        h(TabSection, { title: '本场事实与更正', anchor: 'nm-sec-facts', text: sections.facts, emptyHint: '还没有更正。', collapsed: foldOf('facts'), onToggle: () => toggleFold('facts') }),
        h(TabSection, { title: '本场未完', anchor: 'nm-sec-open', text: sections.open, emptyHint: '没有悬着的事。', collapsed: foldOf('open'), onToggle: () => toggleFold('open') }),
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
        h('div', { className: 'nm-tabfoot' }, state.nsId || ''),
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
        --nm-accent:#8F83B8;
        --nm-accent-soft:color-mix(in srgb, #8F83B8 18%, transparent);
        --nm-ink:var(--dsw-alias-label-primary);
        --nm-ink2:var(--dsw-alias-label-secondary);
        --nm-line:var(--dsw-alias-border-l1);
        --nm-surface:var(--dsw-alias-bg-layer-1);
        box-sizing:border-box;
        height:100%;
        overflow:auto;
        padding:28px 32px 40px;
        color:var(--nm-ink);
        background:var(--dsw-alias-bg-base);
        font:400 13px/1.7 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
      }
      .nm-page *{box-sizing:border-box}
      .nm-head{display:flex;align-items:center;gap:10px;margin-bottom:22px}
      .nm-mark{width:4px;height:16px;border-radius:1px;background:var(--nm-accent)}
      .nm-title{margin:0;font:600 15px/1.4 "Songti SC","Source Han Serif SC",serif;letter-spacing:.12em}
      .nm-chip{margin-left:auto;padding:3px 9px;border-radius:999px;border:1px solid var(--nm-line);
        color:var(--nm-ink2);font:400 10px/1.4 ui-monospace,Consolas,monospace;letter-spacing:.06em}
      .nm-card{background:var(--nm-surface);border:1px solid var(--nm-line);border-radius:12px;
        padding:16px 18px;margin-bottom:14px;max-width:720px}
      .nm-h2{margin:0 0 10px;font:600 12.5px/1.4 "Songti SC","Source Han Serif SC",serif;
        letter-spacing:.1em;display:flex;align-items:baseline;gap:8px}
      .nm-en{font:400 9px/1.4 ui-monospace,Consolas,monospace;letter-spacing:.16em;
        text-transform:uppercase;color:var(--nm-ink2);opacity:.7;font-style:normal}
      .nm-row{display:flex;gap:10px;padding:5px 0;border-top:1px dotted var(--nm-line)}
      .nm-row:first-of-type{border-top:none}
      .nm-lab{flex:0 0 34px;color:var(--nm-ink2);font:400 10px/1.8 ui-monospace,Consolas,monospace}
      .nm-val{font:400 13px/1.8 "Songti SC","Source Han Serif SC",serif}
      .nm-line{margin:0 0 6px;font:400 13px/1.8 "Songti SC","Source Han Serif SC",serif}
      .nm-struck{color:var(--nm-ink2);text-decoration:line-through}
      .nm-foot{display:flex;justify-content:space-between;gap:12px;max-width:720px;
        margin-top:18px;padding-top:12px;border-top:1px solid var(--nm-line);
        color:var(--nm-ink2);font:400 11px/1.6 ui-monospace,Consolas,monospace}
      .nm-meta{color:var(--nm-accent);letter-spacing:.08em}
      /* Left panel: workspaces and the climate she writes by hand. */
      .nm-wsrow{display:flex;align-items:baseline;gap:10px;width:100%;max-width:720px;
        padding:7px 10px;margin:2px 0;border:none;border-radius:6px;background:transparent;
        cursor:pointer;color:inherit;text-align:left;font:inherit}
      .nm-wsrow:hover{background:var(--nm-accent-soft)}
      .nm-wsrow.nm-wson{background:var(--nm-accent-soft);box-shadow:inset 2px 0 0 var(--nm-accent)}
      .nm-wsname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        font:400 13px/1.7 "Songti SC","Source Han Serif SC",serif}
      .nm-wsmeta{flex:0 0 auto;color:var(--nm-ink2);font:400 10px/1.6 ui-monospace,Consolas,monospace;
        letter-spacing:.04em}
      .nm-field{margin:0 0 10px}
      .nm-fieldlabel{display:block;margin-bottom:4px;color:var(--nm-ink2);
        font:400 9.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.06em}
      .nm-climatehelp{font-size:11px;margin-bottom:12px}
      .nm-wspath{font-size:10px;margin-top:10px}
      /* Two panes under the title: the workspaces, and the whole vault. */
      .nm-panes{display:flex;gap:18px;max-width:720px;margin:0 0 14px;padding:0 2px}
      .nm-pane{padding:0 0 3px;border:none;border-bottom:1px solid transparent;background:none;
        cursor:pointer;color:var(--nm-ink2);font:400 12.5px/1.6 "Songti SC","Source Han Serif SC",serif;
        letter-spacing:.1em}
      .nm-pane:hover{color:var(--nm-hover)}
      .nm-pane.nm-paneon{color:var(--nm-accent);border-bottom-color:var(--nm-accent)}
      .nm-search{display:block;width:100%;box-sizing:border-box;margin:2px 0 14px;padding:5px 0;
        background:none;border:none;border-bottom:1px solid var(--nm-rule);color:inherit;outline:none;
        font:400 13px/1.7 "Songti SC","Source Han Serif SC",serif}
      .nm-search::placeholder{color:var(--nm-ink2);opacity:.6}
      .nm-search:focus{border-bottom-color:var(--nm-accent)}
      .nm-vhead{display:flex;align-items:baseline;gap:8px;margin:14px 0 2px;color:var(--nm-ink2);
        font:400 9.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.1em}
      .nm-vhead:first-child{margin-top:2px}
      .nm-vmore{margin-left:auto;letter-spacing:.04em;opacity:.8}
      .nm-vbox{border-top:1px dotted var(--nm-rule)}
      .nm-vbox:first-of-type{border-top:none}
      .nm-vrow{display:flex;align-items:baseline;gap:10px;width:100%;padding:6px 0;background:none;
        border:none;color:inherit;text-align:left;font:inherit}
      .nm-vnamebtn{flex:1;min-width:0;padding:0;border:none;background:none;color:inherit;
        text-align:left;cursor:pointer;font:inherit}
      .nm-vrow:hover .nm-vname{color:var(--nm-hover)}
      .nm-vname{flex:1;min-width:0;font:400 13px/1.9 "Songti SC","Source Han Serif SC",serif}
      .nm-vmeta{flex:0 0 auto;color:var(--nm-ink2);font:400 9.5px/1.6 ui-monospace,Consolas,monospace;
        letter-spacing:.04em}
      .nm-pinhelp{font-size:11px;margin:-6px 0 12px}
      .nm-usseason{margin-top:18px;padding-top:14px;border-top:1px dotted var(--nm-rule)}
      /* What changed between the previous version and the box she is looking at. */
      .nm-diff{margin-top:14px;padding-top:12px;border-top:1px dotted var(--nm-rule)}
      .nm-diffblock + .nm-diffblock{margin-top:10px}
      .nm-diffrow{display:flex;gap:8px;margin:0 0 4px;font:400 12.5px/1.8 "Songti SC","Source Han Serif SC",serif}
      .nm-diffsign{flex:0 0 auto;color:var(--nm-ink2);font:400 10px/2 ui-monospace,Consolas,monospace}
      .nm-diffrow.nm-add{color:var(--nm-hover)}
      .nm-diffrow.nm-del{color:var(--nm-ink2);text-decoration:line-through;opacity:.85}
      .nm-tab{--nm-ink:var(--dsw-alias-label-primary);--nm-ink2:var(--dsw-alias-label-secondary);
        --nm-line:var(--dsw-alias-border-l1);--nm-surface:var(--dsw-alias-bg-layer-1);
        --nm-accent:#A79BC7;
        --nm-rule:color-mix(in srgb, var(--dsw-alias-border-l1) 74%, #A79BC7);
        --nm-hover:color-mix(in srgb, #A79BC7 22%, var(--dsw-alias-label-primary));
        box-sizing:border-box;height:100%;overflow:auto;padding:16px 18px 24px;
        color:var(--nm-ink);
        background-color:color-mix(in srgb, var(--dsw-alias-bg-base) 96%, #A79BC7);
        background-image:url("${PAPER}");
        background-repeat:repeat;background-size:220px 220px;background-blend-mode:soft-light;
        font:400 13.5px/1.75 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
      .nm-tab *{box-sizing:border-box}
      /* The report is long; a strip of section names beats hiding anything behind
         a fold, because reading it means moving around inside it. */
      .nm-toc{position:sticky;top:-16px;z-index:3;display:flex;flex-wrap:wrap;gap:0 9px;
        margin:0 0 10px;padding:9px 0 7px;
        background:color-mix(in srgb, var(--dsw-alias-bg-base) 96%, #A79BC7);
        border-bottom:1px solid var(--nm-rule)}
      .nm-tocitem{padding:0;border:none;background:none;cursor:pointer;
        color:var(--nm-ink2);font:400 10px/1.7 ui-monospace,Consolas,monospace;letter-spacing:.06em}
      .nm-tocitem:hover{color:var(--nm-accent)}
      .nm-tocitem:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);
        outline-offset:2px;border-radius:3px}
      .nm-tabsec{scroll-margin-top:42px}
      .nm-climatenote{font-size:11px;line-height:1.7;margin-bottom:8px;max-width:62ch}
      /* A section folds from its own heading: the report is walkable as a list of
         headings first, then opened piece by piece. */
      .nm-h2btn{display:inline-flex;align-items:center;gap:6px;padding:0;border:none;background:none;
        cursor:pointer;color:inherit;font:inherit;letter-spacing:inherit;text-align:left}
      .nm-h2btn:hover{color:var(--nm-hover)}
      .nm-h2btn:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);
        outline-offset:2px;border-radius:3px}
      .nm-caret{display:inline-block;font-size:9px;line-height:1;color:var(--nm-ink2);
        transform:rotate(90deg);transition:transform .16s ease;opacity:.8}
      .nm-off .nm-caret{transform:rotate(0)}
      .nm-off>.nm-h2{margin-bottom:0;opacity:.75}
      .nm-off>*:not(.nm-h2){display:none}
      .nm-tabhead{display:flex;align-items:center;gap:10px;margin-bottom:18px}
      .nm-tabname{font:600 15px/1.4 "Songti SC","Source Han Serif SC",serif;letter-spacing:.1em}
      .nm-tabsec{padding:16px 0 6px;border-top:1px solid var(--nm-rule)}
      .nm-tabsec:first-of-type{border-top:none;padding-top:4px}
      .nm-tabsec .nm-h2::before{content:"";width:3px;height:12px;border-radius:1px;
        background:var(--nm-accent);opacity:.75;display:inline-block;margin-right:2px}
      .nm-scenerow:focus-visible,.nm-headerbtn:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);
        outline-offset:2px;border-radius:4px}
      .nm-tabsec .nm-h2{font-size:13px;margin-bottom:8px}
      .nm-tabsec .nm-line{font-size:13.5px;line-height:1.95;margin:0 0 6px}
      .nm-dim{color:var(--nm-ink2)}
      .nm-tabfoot{margin-top:14px;padding-top:8px;border-top:1px solid var(--nm-line);
        color:var(--nm-ink2);font:400 10.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.08em}
      .nm-tabtitle{font:400 11px/1.3 system-ui,sans-serif;letter-spacing:0;white-space:nowrap}
      .nm-headerbtn{padding:4px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);
        background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;cursor:pointer}
      .nm-headerbtn:hover{color:var(--dsw-alias-label-primary)}
      .nm-sessiontitle{margin:-6px 0 12px;font-size:13px}
      .nm-storedtitle{font-size:10.5px;opacity:.6;margin-top:-6px}
      .nm-noteedit{display:flex;flex-direction:column;gap:8px}
      .nm-textarea{width:100%;max-width:62ch;box-sizing:border-box;resize:vertical;
        background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, #A79BC7);
        color:var(--nm-ink);border:1px solid var(--nm-rule);border-radius:6px;
        padding:8px 10px;font:400 13px/1.8 "Songti SC","Source Han Serif SC","Noto Serif CJK SC","SimSun",serif}
      .nm-textarea:focus{outline:none;border-color:var(--nm-accent);
        box-shadow:0 0 0 3px color-mix(in srgb,#A79BC7 22%,transparent)}
      .nm-note{margin:0;max-width:62ch;padding:8px 12px;border-left:2px solid var(--nm-accent);
        background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 90%, #A79BC7);
        font:400 13px/1.85 "Songti SC","Source Han Serif SC","Noto Serif CJK SC","SimSun",serif}
      .nm-noteempty{display:block;width:100%;max-width:62ch;text-align:left;cursor:text;
        padding:9px 12px;border:1px dashed var(--nm-rule);border-radius:6px;background:transparent;
        color:var(--nm-ink2);font:400 12.5px/1.6 "Songti SC","Source Han Serif SC",serif}
      .nm-noteempty:hover{border-color:var(--nm-accent);color:var(--nm-hover)}
      .nm-boxrow{display:flex;gap:8px;align-items:center}
      .nm-btn{padding:4px 12px;border-radius:999px;border:1px solid var(--nm-accent);cursor:pointer;
        background:color-mix(in srgb,#A79BC7 18%,transparent);color:var(--nm-ink);font-size:12px}
      .nm-btn:hover{background:color-mix(in srgb,#A79BC7 30%,transparent)}
      .nm-btn:disabled{opacity:.5;cursor:default}
      .nm-btn.nm-ghost{border-color:var(--nm-rule);background:transparent;color:var(--nm-ink2)}
      .nm-btn.nm-ghost:hover{border-color:var(--nm-accent);color:var(--nm-hover)}
      .nm-saved{font-size:10.5px;margin-top:6px}
      .nm-mailat{color:var(--nm-ink2);font:400 9.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.04em}
      /* Long sessions run to hundreds of rows; the tail is the part she just wrote. */
      .nm-morewrap{display:flex;align-items:center;gap:10px;margin:12px 0 4px}
      .nm-moreline{flex:1;height:1px;background:var(--nm-rule);opacity:.55}
      .nm-more{display:inline-flex;align-items:center;gap:5px;padding:1px 2px;background:none;border:none;
        cursor:pointer;color:var(--nm-ink2);font:400 10px/1.7 ui-monospace,Consolas,monospace;
        letter-spacing:.05em;transition:color .15s ease}
      .nm-more:hover{color:var(--nm-accent)}
      .nm-morearrow{font-size:11px;line-height:1;opacity:.8;transform:translateY(-1px)}
      .nm-more:hover .nm-morearrow{opacity:1}
      .nm-more:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);
        outline-offset:2px;border-radius:3px}
      /* Her line, then the model's answers under it, the way the file reads. */
      .nm-noteblock{margin-bottom:10px}
      .nm-reply{margin:2px 0 0;padding-left:14px;color:var(--nm-ink2);
        font:400 11.5px/1.8 "Songti SC","Source Han Serif SC",serif;max-width:62ch}
      .nm-count{margin-left:6px;color:var(--nm-ink2);font:400 9px/1.4 ui-monospace,Consolas,monospace}
      /* Pointing a letter at a row: quiet until hovered, never in the way. */
      .nm-pointrow{display:flex;align-items:center;gap:6px;
        color:var(--nm-ink2);font:400 9.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.04em}
      .nm-pointlab{opacity:.65}
      .nm-pointopts{display:inline-flex;gap:4px}
      .nm-pt{padding:0 8px;border-radius:999px;border:1px solid var(--nm-rule);background:transparent;
        cursor:pointer;color:var(--nm-ink2);font:inherit;letter-spacing:inherit}
      .nm-pt:hover{color:var(--nm-hover);border-color:var(--nm-accent)}
      .nm-pt.nm-on{color:var(--nm-ink);border-color:var(--nm-accent);
        background:color-mix(in srgb,#A79BC7 16%,transparent)}
      .nm-pt:focus-visible{outline:2px solid color-mix(in srgb,#A79BC7 55%,transparent);outline-offset:1px}
      .nm-pointcue{color:var(--nm-accent);opacity:.9}
      .nm-leave{flex:0 0 auto;padding:0;border:none;border-bottom:1px dotted var(--nm-rule);
        background:none;cursor:pointer;opacity:.32;color:var(--nm-ink2);
        font:400 9.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.04em}
      .nm-claim .nm-leave{margin-left:auto;align-self:center;border-bottom:none}
      /* Two verbs on one decision read as one cluster at the right edge. */
      .nm-claim .nm-leave + .nm-leave{margin-left:0}
      .nm-claimbox:hover .nm-leave,.nm-rowline:hover .nm-leave,.nm-leave:focus-visible{opacity:.9}
      /* Twice-pinned is a state and stays legible; the act of pinning only surfaces
         under the pointer, so twenty rows do not read as twenty verbs. */
      .nm-vrow .nm-leave:not(.nm-pinned){opacity:0}
      .nm-vrow:hover .nm-leave:not(.nm-pinned){opacity:.4}
      .nm-vrow .nm-leave.nm-pinned{opacity:.55}
      .nm-vrow:hover .nm-leave.nm-pinned{opacity:.9}
      .nm-leave:hover{color:var(--nm-hover);border-bottom-color:var(--nm-accent)}
      .nm-rowline{display:flex;align-items:center;gap:8px}
      .nm-rowline .nm-scenerow{flex:1;min-width:0}
      .nm-claimbox .nm-noteedit,.nm-membox .nm-noteedit{margin:4px 0 10px 42px}
      .nm-voidnote{font-size:11px;letter-spacing:.02em}
      .nm-scene{border-top:1px dotted var(--nm-rule)}
      .nm-scene:first-of-type{border-top:none}
      .nm-scenerow{display:flex;align-items:baseline;gap:8px;width:100%;padding:6px 0;background:none;
        border:none;color:inherit;text-align:left;cursor:pointer;font:inherit}
      .nm-scenerow:hover .nm-scenetitle{color:var(--nm-hover)}
      .nm-turn{flex:0 0 auto;color:var(--nm-ink2);font:400 9.5px/1.6 ui-monospace,Consolas,monospace}
      .nm-scenetitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
        font:400 13px/1.7 "Songti SC","Source Han Serif SC",serif}
      .nm-kind{flex:0 0 auto;color:var(--nm-ink2);font:400 9.5px/1.6 ui-monospace,Consolas,monospace;letter-spacing:.06em;opacity:.8}
      .nm-prov{flex:0 0 auto;color:var(--nm-ink2);font:400 8.5px/1.6 ui-monospace,Consolas,monospace;opacity:.7}
      .nm-scenebody{padding:2px 0 10px 2px;border-left:1px solid var(--nm-line);margin-left:2px;padding-left:10px}
      .nm-scenebody .nm-line{font-size:13px;line-height:1.95;margin:0 0 5px}
      .nm-quote{margin:6px 0 0;padding-left:10px;border-left:2px solid var(--dsw-alias-brand-primary);
        color:var(--nm-ink2);font:400 12.5px/1.85 "Songti SC","Source Han Serif SC",serif}
      .nm-claim{display:flex;gap:8px;padding:6px 0;font:400 13px/1.9 "Songti SC","Source Han Serif SC",serif}
      .nm-claimstat{flex:0 0 34px;color:var(--nm-ink2);font:400 9px/1.9 ui-monospace,Consolas,monospace}
      .nm-claimtext{flex:1;min-width:0}
      .nm-superseded .nm-claimtext{text-decoration:line-through;color:var(--nm-ink2);opacity:.8}
      .nm-claimnote{display:block;text-decoration:none;font:400 11.5px/1.8 ui-monospace,Consolas,monospace;
        color:var(--nm-ink2);opacity:.85;margin-top:2px}
      .nm-totals{margin-top:8px;font-size:10.5px}
      /* Reading text: one serif stack, weight pinned, line length capped. */
      .nm-tab .nm-line,
      .nm-tab .nm-claimtext,
      .nm-tab .nm-scenetitle,
      .nm-tab .nm-scenebody .nm-line{
        font-family:"Songti SC","Source Han Serif SC","Noto Serif CJK SC","SimSun",serif;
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
