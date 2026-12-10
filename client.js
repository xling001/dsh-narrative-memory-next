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
    const LOG = '[narrative-memory]';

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
    `;

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style');
          style.setAttribute('data-narrative-memory', 'client');
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => style.remove();
        }, 'narrative-memory: client styles');

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 40, label: () => '叙事记忆' },
            Icon,
          ),
        );

        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID }, Page),
        );

        console.log(`${LOG} client half mounted`);
      },
    };
  },
});
