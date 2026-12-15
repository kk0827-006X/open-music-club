const assert = require('node:assert/strict');
const fs = require('node:fs');
const { it } = require('node:test');
const { readCss } = require('./helpers/frontendSource');
const postcss = require(
  require.resolve('postcss', {
    paths: [require.resolve('../frontend/node_modules/vite/package.json')],
  }),
);
it('登录 2FA 弹窗使用独立响应式尺寸，保持居中并使用共享弹窗的进退场过渡', () => {
  const rules = new Map();
  const motion = new Map();
  postcss.parse(readCss()).walkRules((rule) => {
    const parent = rule.parent;
    const animated =
      parent.type === 'atrule' &&
      parent.name === 'media' &&
      parent.params === '(prefers-reduced-motion: no-preference)';
    if (parent.type !== 'root' && !animated) return;
    const target = animated ? motion : rules;
    for (const selector of rule.selectors) {
      if (!target.has(selector)) target.set(selector, new Map());
      rule.walkDecls(({ prop, value }) => target.get(selector).set(prop, value));
    }
  });
  assert.equal(
    rules.get('.login-factor-dialog.is-challenge').get('width'),
    'min(420px, calc(100vw - 32px))',
  );
  assert.equal(rules.get('.login-factor-dialog.is-challenge').get('scale'), undefined);
  assert.equal(rules.get('.login-factor-dialog').get('margin'), 'auto');
  assert.equal(rules.get('.login-factor-dialog.is-challenge').get('transform'), undefined);
  // 共享 Modal 用原生顶层的起始状态触发过渡，退场结束后才关闭。
  const dialog = 'dialog[data-modal]';
  for (const suffix of ['', '::backdrop']) {
    const property = (state, key) => motion.get(dialog + state + suffix)?.get(key);
    assert.match(property('[open]', 'transition'), /opacity 220ms/);
    assert.equal(property("[data-modal-motion='enter']", 'transition'), 'none');
    assert.equal(property("[data-modal-motion='exit']", 'transition-duration'), '180ms');
    assert.equal(property('[data-modal-motion]', 'opacity'), '0');
  }
  assert.equal(motion.get(dialog + '[open]')?.get('transition-property'), 'opacity, transform');
  assert.match(motion.get(dialog + '[data-modal-motion]')?.get('transform'), /translateY.*scale/);
});
it('全部页面与主题样式文件可解析，入口导入也可完整解析', () => {
  const files = [
    'frontend/public/theme.css',
    'frontend/src/style.css',
    ...fs
      .readdirSync('frontend/src/styles')
      .filter((name) => name.endsWith('.css'))
      .map((name) => `frontend/src/styles/${name}`),
  ].sort();
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotThrow(() => postcss.parse(source, { from: file }), `${file} 应为合法 CSS`);
  }
  assert.doesNotThrow(() => postcss.parse(readCss()), '入口导入的样式必须存在且可解析');
  assert.match(fs.readFileSync('frontend/src/style.css', 'utf8'), /^@import/);
});
