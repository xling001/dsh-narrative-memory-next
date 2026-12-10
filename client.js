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
      return h(
        'div',
        { className: 'nm-page' },
        h(
          'header',
          { className: 'nm-head' },
          h('span', { className: 'nm-mark' }),
          h('h1', { className: 'nm-title' }, '叙事记忆'),
          h('span', { className: 'nm-chip' }, '探针 · 占位数据'),
        ),
        h(
          'section',
          { className: 'nm-card' },
          h('h2', { className: 'nm-h2' }, '此刻在场', h('em', { className: 'nm-en' }, 'now')),
          h(Row, { label: '主线', value: '把前端从零起一根探针，先让左边亮起来。' }),
          h(Row, { label: '分岔', value: '右栏页签的类型注册参数还没核实。' }),
          h(Row, { label: '搁置', value: '批注落盘的锚点格式。' }),
        ),
        h(
          'section',
          { className: 'nm-card' },
          h('h2', { className: 'nm-h2' }, '决定账本', h('em', { className: 'nm-en' }, 'decisions')),
          h('p', { className: 'nm-line' }, '先行做会话侧栏；全局面板后补。'),
          h('p', { className: 'nm-line nm-struck' }, '原计划先做全局面板四页签 —— 已推翻，理由：重心在本场。'),
        ),
        h(
          'footer',
          { className: 'nm-foot' },
          h('span', null, '这一页还没接数据。'),
          h('span', { className: 'nm-meta' }, 'probe-1'),
        ),
      );
    }

    function TabTitle() {
      return h('span', { className: 'nm-tabtitle' }, '本场记忆');
    }

    const API_ROOT = '/dsh-narrative-memory/api';

    async function callApi(path) {
      const res = await fetch(API_ROOT + path);
      const text = await res.text();
      let parsed = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        throw new Error('bad-json-' + String(res.status));
      }
      if (!res.ok || !parsed || parsed.ok !== true) {
        throw new Error((parsed && (parsed.message || parsed.error)) || 'HTTP ' + String(res.status));
      }
      return parsed.value;
    }

    async function postJson(path, body) {
      const res = await fetch(API_ROOT + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const raw = await res.text();
      let parsed = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        throw new Error('bad-json-' + String(res.status));
      }
      if (!res.ok || !parsed || parsed.ok !== true) {
        throw new Error((parsed && (parsed.message || parsed.error)) || 'HTTP ' + String(res.status));
      }
      return parsed.value;
    }
    function sessionIdFromProps(props) {
      const candidates = [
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
      return h(
        'div',
        { className: props.superseded ? 'nm-claim nm-superseded' : 'nm-claim' },
        h('span', { className: 'nm-claimstat' }, props.superseded ? '已推翻' : '现行'),
        h(
          'span',
          { className: 'nm-claimtext' },
          claim.statement || claim.value || '',
          props.superseded && claim.correctionNote
            ? h('span', { className: 'nm-claimnote' }, claim.correctionNote)
            : null,
        ),
        h(
          'button',
          { className: 'nm-leave', type: 'button', onClick: props.onPoint, title: '指着这一条给模型留话' },
          '留给它',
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

      const patchMemory = (id, patch) => {
        setState((current) => ({
          ...current,
          memories: (current.memories || []).map((memory) =>
            memory.id === id ? { ...memory, ...patch } : memory,
          ),
        }));
      };

      // Her verdict is a status change with a reason, never an edit to the text.
      const submitVerdict = (memory, voided) => {
        const reason = voidReason.trim();
        if (voided && reason.length === 0) return;
        setSaving(true);
        setNotice('');
        postJson('/memory-verdict', {
          hostId: hostId,
          id: memory.id,
          voided: voided,
          ...(voided ? { reason: reason } : {}),
        })
          .then((value) => {
            const updated = (value && value.memory) || {};
            patchMemory(memory.id, {
              status: updated.status || (voided ? 'superseded' : 'active'),
              ...(voided ? { supersededReason: reason } : { supersededReason: undefined }),
            });
            setVoiding('');
            setVoidReason('');
            setNotice(voided ? '已标作废 · 正文没动，召回不再带它' : '已恢复 · 它回到现行');
          })
          .catch((error) => {
            setNotice('没改成：' + String((error && error.message) || error));
          })
          .finally(() => setSaving(false));
      };

      const openMailAt = (target) => {
        setMailTarget(target);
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
                    superseded: claim.status === 'superseded',
                    onPoint: () => openMailAt('claim:' + claim.id),
                  }),
                  editing && mailTarget === 'claim:' + claim.id ? mailEditor(false) : null,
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
                    onVerdict: () => {
                      setNotice('');
                      if (memory.status === 'superseded') {
                        submitVerdict(memory, false);
                      } else {
                        setEditing(false);
                        setVoidReason('');
                        setVoiding(memory.id);
                      }
                    },
                    refLabel: refLabel,
                  }),
                  editing && mailTarget === 'memory:' + memory.id ? mailEditor(false) : null,
                  voiding === memory.id
                    ? h(
                        'div',
                        { className: 'nm-noteedit' },
                        h(
                          'div',
                          { className: 'nm-pointrow' },
                          h('span', { className: 'nm-pointlab' }, '作废理由'),
                          h('span', { className: 'nm-pointcue' }, '只改状态，不动正文'),
                        ),
                        h('textarea', {
                          className: 'nm-textarea',
                          rows: 2,
                          value: voidReason,
                          placeholder: '这条为什么不能再用……',
                          onChange: (event) => setVoidReason(event.target.value),
                        }),
                        h(
                          'div',
                          { className: 'nm-boxrow' },
                          h(
                            'button',
                            {
                              className: 'nm-btn',
                              type: 'button',
                              disabled: saving || voidReason.trim().length === 0,
                              onClick: () => submitVerdict(memory, true),
                            },
                            saving ? '标记中…' : '标作废',
                          ),
                          h(
                            'button',
                            { className: 'nm-btn nm-ghost', type: 'button', onClick: () => setVoiding('') },
                            '取消',
                          ),
                        ),
                      )
                    : null,
                ),
              ),
          h(MoreButton, {
            hidden: hiddenIn('memories', memories),
            expanded: showAll.memories === true,
            onToggle: () => toggleAll('memories'),
          }),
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

    // One pressed iris, cut from the flora sheet and knocked out to transparency.
    // A literal so the panel ships no asset file and needs no static route; the
    // base64 is long and boring on purpose, don't reformat it.
    const IRIS_B64 =
      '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';
    const IRIS = 'data:image/png;base64,' + IRIS_B64;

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
      .nm-tab{--nm-ink:var(--dsw-alias-label-primary);--nm-ink2:var(--dsw-alias-label-secondary);
        --nm-line:var(--dsw-alias-border-l1);--nm-surface:var(--dsw-alias-bg-layer-1);
        --nm-accent:#A79BC7;
        --nm-rule:color-mix(in srgb, var(--dsw-alias-border-l1) 74%, #A79BC7);
        --nm-hover:color-mix(in srgb, #A79BC7 22%, var(--dsw-alias-label-primary));
        box-sizing:border-box;height:100%;overflow:auto;padding:16px 18px 24px;
        color:var(--nm-ink);
        background-color:color-mix(in srgb, var(--dsw-alias-bg-base) 96%, #A79BC7);
        background-image:url("${PAPER}"),url("${IRIS}");
        background-repeat:repeat,no-repeat;
        background-position:0 0,right bottom;background-size:220px 220px,130px auto;
        background-blend-mode:soft-light,normal;background-attachment:scroll,local;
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
      .nm-claimbox:hover .nm-leave,.nm-rowline:hover .nm-leave,.nm-leave:focus-visible{opacity:.9}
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
