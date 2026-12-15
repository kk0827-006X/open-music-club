const assert = require('node:assert/strict');
const { it } = require('node:test');
const { withReactHarness } = require('./helpers/reactHarness');
const { validateConfig } = require('../src/services/avatarStudio.service');
const load = () => import('../frontend/src/features/avatar/model.ts');
const response = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
function mockClient(model, overrides = {}) {
  return {
    read: async () => ({ viewerId: 1, context: 'session-A', outfits: [] }),
    save: async (context, name, config) => ({
      outfit: { id: 1, name, config, current: false, createdAt: '', updatedAt: '' },
    }),
    rename: async () => ({}),
    remove: async () => {},
    select: async () => ({}),
    ...overrides,
  };
}

it('所有像素部件和预设可用，自动搭配遵守锁定与配色，渲染不污染原配置', async () => {
  const { defaultConfig, catalog, slots, avatarPixels, randomOutfit } = await load();
  const original = { ...defaultConfig };
  for (const slot of slots)
    for (const part of catalog.parts[slot]) {
      const config = { ...defaultConfig, [slot]: part.id };
      assert.ok(validateConfig(config));
      assert.ok(avatarPixels(config).length > 10);
    }
  for (const preset of [...catalog.presets.map((item) => item.id), 'random']) {
    const next = randomOutfit(defaultConfig, preset, ['top', 'body'], true, () => 0.75);
    assert.equal(next.top, defaultConfig.top);
    assert.equal(next.body, defaultConfig.body);
    assert.equal(next.theme, defaultConfig.theme);
    assert.ok(catalog.hair.some((item) => item.id === next.hair));
    assert.ok(validateConfig(next));
    assert.ok(validateConfig(randomOutfit(defaultConfig, preset, [], false, () => 0.4)));
  }
  assert.deepEqual(defaultConfig, original);
});

it('工坊客户端逐次取 CSRF，携带会话上下文，错误不暴露服务端内部信息', async () => {
  const { createAvatarClient } = await import('../frontend/src/services/avatar-studio.ts');
  const { defaultConfig } = await load();
  const calls = [];
  const client = createAvatarClient(async (url, init) => {
    calls.push({ url, init });
    return response(url.includes('csrf-token') ? { csrfToken: 'fresh-token' } : { outfit: {} });
  });
  const signal = new AbortController().signal;
  await client.save('owner-session', '我的', defaultConfig, signal);
  assert.equal(calls[1].init.headers['X-CSRF-Token'], 'fresh-token');
  assert.equal(JSON.parse(calls[1].init.body).context, 'owner-session');
  assert.equal(calls[1].init.credentials, 'same-origin');
  await client.remove('owner-session', 1, signal);
  assert.equal(calls.filter((item) => item.url.includes('csrf-token')).length, 2);
  const failed = createAvatarClient(async () =>
    response({ message: '/private/internal SECRET=value' }, 500),
  );
  await assert.rejects(
    failed.read(signal),
    (error) => error.status === 500 && !/private|SECRET/.test(error.message),
  );
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(client.read(aborted.signal), { name: 'AbortError' });
  await assert.rejects(
    createAvatarClient(async () => response({ success: true })).read(signal),
    /服务器响应异常/,
  );
});

it('手动换装与形象保存使用受控数据，用户名称不会作为 HTML 执行', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    let saved;
    const client = mockClient(model, {
      save: async (context, name, config) => {
        saved = { context, name, config };
        return { outfit: { id: 4, name, config, current: false, createdAt: '', updatedAt: '' } };
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('[data-avatar-part="top-shirt"]');
    await h.click('.avatar-save-open');
    await h.input('[aria-label="形象名称"]', '<img src=x onerror=alert(1)>');
    await h.submit('.avatar-save');
    assert.equal(saved.context, 'session-A');
    assert.equal(saved.config.top, 'top-shirt');
    await h.click('[data-avatar-tab="saved"]');
    assert.match(h.require('.saved-grid').textContent, /<img src=x/);
    assert.equal(h.query('.saved-grid img'), null);
    assert.equal(h.query('audio'), null);
  });
});

it('登录失效会清除旧形象；重新验证身份后只显示新账号数据，离页取消读取', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    const { AvatarError } = await import('../frontend/src/services/avatar-studio.ts');
    let next = {
      viewerId: 1,
      context: 'A',
      outfits: [
        {
          id: 1,
          name: 'A的私有形象',
          config: model.defaultConfig,
          current: true,
          createdAt: '',
          updatedAt: '',
        },
      ],
    };
    let expired = false,
      hold = false,
      signal;
    const client = mockClient(model, {
      read: async (value) => {
        signal = value;
        if (hold) return new Promise(() => {});
        if (expired) throw new AvatarError('登录已失效', 401);
        return next;
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('[data-avatar-tab="saved"]');
    assert.match(h.document.body.textContent, /A的私有形象/);
    expired = true;
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    assert.doesNotMatch(h.document.body.textContent, /A的私有形象/);
    assert.equal(h.query('.saved-grid'), null);
    expired = false;
    next = { viewerId: 2, context: 'B', outfits: [] };
    await h.click('.avatar-studio > button');
    await h.click('[data-avatar-tab="saved"]');
    assert.match(h.document.body.textContent, /还没有保存的形象/);
    hold = true;
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    await h.render(h.React.createElement(AvatarStudio, { active: false, client }));
    assert.equal(signal.aborted, true);
    assert.equal(h.query('[data-avatar-studio]'), null);
  });
});

it('旧会话写入返回 409 时清除草稿和形象，绝不继续用新会话静默重试', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    const { AvatarError } = await import('../frontend/src/services/avatar-studio.ts');
    let writes = 0;
    const client = mockClient(model, {
      save: async () => {
        writes++;
        throw new AvatarError('工坊会话已变化', 409);
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('.avatar-save-open');
    await h.input('[aria-label="形象名称"]', '旧账号草稿');
    await h.submit('.avatar-save');
    assert.equal(writes, 1);
    assert.equal(h.query('.avatar-save'), null);
    assert.doesNotMatch(h.document.body.textContent, /旧账号草稿/);
    assert.match(h.require('[data-avatar-status]').textContent, /会话已变化/);
  });
});

it('切换身份后的迟到保存响应不更新新形象库', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    let resolve,
      pendingSignal,
      reads = 0;
    const client = mockClient(model, {
      read: async () => ({ viewerId: ++reads, context: `session-${reads}`, outfits: [] }),
      save: async (context, name, config, signal) => {
        pendingSignal = signal;
        return new Promise((done) => {
          resolve = () => done({ outfit: { id: 6, name, config } });
        });
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('.avatar-save-open');
    await h.input('[aria-label="形象名称"]', 'A的迟到结果');
    await h.submit('.avatar-save');
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    assert.equal(pendingSignal.aborted, true);
    resolve();
    await h.wait();
    await h.click('[data-avatar-tab="saved"]');
    assert.doesNotMatch(h.document.body.textContent, /A的迟到结果/);
  });
});

it('原版保存弹窗失败时保留草稿，取消向宿主报告；删除使用两次点击确认', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    const { AvatarError } = await import('../frontend/src/services/avatar-studio.ts');
    const events = [];
    let removed = 0;
    const outfit = {
      id: 1,
      name: '旧名称',
      config: model.defaultConfig,
      current: false,
      createdAt: '',
      updatedAt: '',
    };
    const client = mockClient(model, {
      read: async () => ({ viewerId: 1, context: 'A', outfits: [outfit] }),
      save: async () => {
        throw new AvatarError('保存失败', 500);
      },
      remove: async () => {
        removed++;
      },
    });
    await h.render(
      h.React.createElement(AvatarStudio, {
        active: true,
        client,
        onDialogChange: (open) => events.push(open),
      }),
    );
    await h.click('.avatar-save-open');
    await h.input('[aria-label="形象名称"]', '保留的草稿');
    await h.submit('.avatar-save');
    assert.equal(h.require('.avatar-source-dialog').open, true);
    assert.equal(h.require('[aria-label="形象名称"]').value, '保留的草稿');
    assert.ok(events.includes(true));
    await h.click('.avatar-source-dialog button[type="button"]');
    assert.equal(events.at(-1), false);
    await h.click('[data-avatar-tab="saved"]');
    await h.click('.saved-actions button:last-child');
    assert.equal(removed, 0);
    assert.equal(h.require('.saved-actions button:last-child').textContent, '确认删除');
    await h.click('.saved-actions button:last-child');
    assert.equal(removed, 1);
    assert.equal(h.query('[data-avatar-outfit]'), null);
  });
});

it('zyr 原版八套渐变色板、四套肤色、六组选择与清除行为；原版没有独立发色选择器', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    let saved;
    const client = mockClient(model, {
      save: async (context, name, config) => {
        saved = config;
        return { outfit: { id: 2, name, config, current: false, createdAt: '', updatedAt: '' } };
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    assert.equal(h.document.querySelectorAll('.palette-chip').length, 8);
    assert.equal(h.document.querySelectorAll('.skin-chip').length, 4);
    assert.equal(h.document.querySelectorAll('.slot-card').length, 6);
    assert.equal(h.document.querySelectorAll('[data-avatar-part]').length, 59);
    assert.equal(h.document.querySelectorAll('.preview-column .palette-chip').length, 8);
    assert.equal(h.document.querySelectorAll('.preview-column .skin-chip').length, 4);
    assert.equal(h.query('.preview-colors h2, .preview-colors .hint'), null);
    assert.equal(h.query('.studio-status'), null);
    assert.doesNotMatch(h.document.body.textContent, /仅你可见|仅当前账号可见|Connected/);
    assert.equal(h.query('[aria-label="发色"]'), null);
    await h.click('[aria-label="灰粉主题色"]');
    assert.equal(h.require('[aria-label="灰粉主题色"]').getAttribute('aria-checked'), 'true');
    assert.match(h.require('[aria-label="灰粉主题色"]').style.background, /linear-gradient/);
    await h.click('[data-clear-slot="head"]');
    await h.click('.avatar-save-open');
    await h.submit('.avatar-save');
    assert.equal(saved.head, null);
    assert.equal(saved.theme, 'rose');
    await h.click('[data-avatar-tab="auto"]');
    await h.click('[data-lock="head"]');
    assert.equal(h.require('[data-lock="head"]').getAttribute('aria-pressed'), 'true');
  });
});

it('我的形象只显示一个大标题与数量，不再显示说明和刷新/保存当前形象按钮', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    const outfit = {
      id: 1,
      name: '我的形象一号',
      config: model.defaultConfig,
      current: false,
      createdAt: '',
      updatedAt: '',
    };
    const client = mockClient(model, {
      read: async () => ({ viewerId: 1, context: 'A', outfits: [outfit] }),
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('[data-avatar-tab="saved"]');
    assert.equal(h.document.querySelectorAll('.page h1').length, 1);
    assert.equal(h.require('.page h1').textContent, '我的形象');
    assert.equal(h.require('.saved-count').textContent, '1 / 50');
    assert.equal(h.query('.saved-head, .brand-sub, .studio-status, .page-footer'), null);
    assert.doesNotMatch(
      h.require('.page').textContent,
      /刷新列表|保存当前形象|仅你可见|仅当前账号|所有保存过/,
    );
    h.require('[data-avatar-outfit="1"]');
  });
});

it('原版保持配色只锁主题，头部锁定保护肤色发色；预设配饰允许留空', async () => {
  const { defaultConfig, randomOutfit } = await load();
  const kept = randomOutfit(defaultConfig, 'street', ['head'], false, () => 0.8);
  assert.equal(kept.head, defaultConfig.head);
  assert.equal(kept.hair, defaultConfig.hair);
  assert.equal(kept.skin, defaultConfig.skin);
  const changed = randomOutfit(defaultConfig, 'street', [], true, () => 0.8);
  assert.equal(changed.theme, defaultConfig.theme);
  assert.notEqual(changed.hair, defaultConfig.hair);
  assert.notEqual(changed.skin, defaultConfig.skin);
  const cleared = randomOutfit(defaultConfig, 'street', [], true, () => 0);
  assert.equal(cleared.accessory, null);
  assert.ok(validateConfig(cleared));
  const random = randomOutfit(defaultConfig, 'random', ['head'], true, () => 0.8);
  assert.equal(random.head, defaultConfig.head);
  assert.notEqual(random.hair, defaultConfig.hair);
});

it('点击风格立即生成对应搭配，保持锁定部件并记录最近方案', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    let saved;
    const client = mockClient(model, {
      save: async (context, name, config) => {
        saved = config;
        return { outfit: { id: 2, name, config, current: false, createdAt: '', updatedAt: '' } };
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('[data-avatar-tab="auto"]');
    await h.click('[data-lock="top"]');
    await h.click('[data-preset="stage"]');
    assert.equal(h.require('[data-preset="stage"]').getAttribute('aria-pressed'), 'true');
    assert.match(h.require('.auto-caption').textContent, /舞台演出/);
    assert.equal(h.document.querySelectorAll('.recent-row').length, 1);
    await h.click('.avatar-save-open');
    await h.submit('.avatar-save');
    assert.equal(saved.top, model.defaultConfig.top);
    assert.equal(saved.theme, model.defaultConfig.theme);
    assert.ok(model.catalog.presets.find((item) => item.id === 'stage').head.includes(saved.head));
    assert.notEqual(saved.head, model.defaultConfig.head);
  });
});

it('同会话切到其他标签再返回不重建工坊、取消草稿或重置预设与最近方案', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    let reads = 0,
      release;
    const state = { viewerId: 1, context: 'A', outfits: [] };
    const client = mockClient(model, {
      read: async () => {
        if (++reads === 1) return state;
        return new Promise((done) => {
          release = () => done(state);
        });
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('[data-avatar-tab="auto"]');
    await h.click('[data-lock="top"]');
    await h.click('[data-preset="stage"]');
    await h.click('.auto-check input');
    await h.click('.avatar-save-open');
    await h.input('[aria-label="形象名称"]', '未提交的搭配');
    const workroom = h.require('[data-avatar-view]');
    const dialog = h.require('.avatar-source-dialog');
    workroom.scrollTop = 123;
    let hidden = true;
    Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => hidden });
    h.document.dispatchEvent(new h.window.Event('visibilitychange'));
    await h.wait();
    assert.equal(h.require('[data-avatar-view]'), workroom);
    hidden = false;
    h.document.dispatchEvent(new h.window.Event('visibilitychange'));
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    assert.equal(reads, 2, '返页事件合并为一次后台校验');
    assert.equal(h.require('.avatar-source-dialog'), dialog);
    assert.equal(dialog.open, true);
    release();
    await h.wait();
    assert.equal(h.require('[data-avatar-view]'), workroom);
    assert.equal(workroom.scrollTop, 123);
    assert.equal(h.require('[aria-label="形象名称"]').value, '未提交的搭配');
    assert.equal(h.require('[data-preset="stage"]').getAttribute('aria-pressed'), 'true');
    assert.equal(h.require('[data-lock="top"]').getAttribute('aria-pressed'), 'true');
    assert.equal(h.require('.auto-check input').checked, false);
    assert.equal(h.document.querySelectorAll('.recent-row').length, 1);
  });
});

it('同会话后台校验不会取消保存，也不会用旧列表覆盖刚保存的形象', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    let reads = 0,
      releaseRead,
      releaseSave,
      savingSignal;
    const state = { viewerId: 1, context: 'A', outfits: [] };
    const client = mockClient(model, {
      read: async () =>
        ++reads === 1
          ? state
          : new Promise((done) => {
              releaseRead = () => done(state);
            }),
      save: async (context, name, config, signal) => {
        savingSignal = signal;
        return new Promise((done) => {
          releaseSave = () =>
            done({ outfit: { id: 3, name, config, current: false, createdAt: '', updatedAt: '' } });
        });
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    await h.click('.avatar-save-open');
    await h.input('[aria-label="形象名称"]', '保存不能丢失');
    await h.submit('.avatar-save');
    const workroom = h.require('[data-avatar-view]');
    assert.equal(savingSignal.aborted, false);
    releaseSave();
    await h.wait();
    releaseRead();
    await h.wait();
    assert.equal(h.require('[data-avatar-view]'), workroom);
    await h.click('[data-avatar-tab="saved"]');
    assert.match(h.require('.saved-grid').textContent, /保存不能丢失/);
  });
});

it('后台验证短暂断网保留草稿并提示，恢复后同一会话不丢失页面状态', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    const { AvatarError } = await import('../frontend/src/services/avatar-studio.ts');
    let offline = false;
    const client = mockClient(model, {
      read: async () => {
        if (offline) throw new AvatarError('无法连接服务器', 0);
        return { viewerId: 1, context: 'A', outfits: [] };
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    await h.click('[data-avatar-tab="auto"]');
    await h.click('[data-preset="stage"]');
    const workroom = h.require('[data-avatar-view]');
    offline = true;
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    assert.equal(h.require('[data-avatar-view]'), workroom);
    assert.match(h.require('[data-avatar-status]').textContent, /无法连接服务器/);
    offline = false;
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    assert.equal(h.require('[data-avatar-view]'), workroom);
    assert.equal(h.query('[data-avatar-status]'), null);
    assert.equal(h.require('[data-preset="stage"]').getAttribute('aria-pressed'), 'true');
  });
});

it('保存已确认旧会话失效后，迟到的后台读取不能恢复旧工坊', async () => {
  await withReactHarness(async (h) => {
    const model = await load();
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    const { AvatarError } = await import('../frontend/src/services/avatar-studio.ts');
    let reads = 0,
      release;
    const state = { viewerId: 1, context: 'A', outfits: [] };
    const client = mockClient(model, {
      read: async () =>
        ++reads === 1
          ? state
          : new Promise((done) => {
              release = () => done(state);
            }),
      save: async () => {
        throw new AvatarError('工坊会话已变化', 409);
      },
    });
    await h.render(h.React.createElement(AvatarStudio, { active: true, client }));
    h.window.dispatchEvent(new h.window.Event('focus'));
    await h.wait();
    await h.click('.avatar-save-open');
    await h.submit('.avatar-save');
    assert.equal(h.query('[data-avatar-view]'), null);
    release();
    await h.wait();
    assert.equal(h.query('[data-avatar-view]'), null);
    assert.match(h.require('[data-avatar-status]').textContent, /会话已变化/);
  });
});

it('音乐小人对合成音频提取特征，十二种风格的穿搭符合保存协议并遵守锁定', async () => {
  const { musicOutfit } = await import('../frontend/src/features/avatar/music/outfit.js');
  const { generateOutfit } = await import('../frontend/src/features/avatar/music/generator.js');
  const { applyMusicOutfit } =
    await import('../frontend/src/features/avatar/music/use-song-outfit.ts');
  const { defaultConfig } = await load();
  const knowledge = require('../frontend/src/features/avatar/music/knowledge.json');
  const weights = require('../frontend/src/features/avatar/music/weights.json');
  assert.deepEqual(weights.featureOrder, knowledge.featureOrder);
  assert.equal(weights.classes.length, 12);
  const samples = Float32Array.from({ length: 44100 }, (_, i) => Math.sin(i * 0.1) * 0.4);
  const result = musicOutfit(samples, 22050, 1);
  assert.ok(weights.classes.some((item) => item.name === result.label));
  assert.deepEqual(Object.keys(result.features), weights.featureOrder);
  assert.ok(Object.values(result.features).every((n) => n >= 0 && n <= 1));
  assert.equal(result.probabilities.length, 12);
  assert.ok(
    Math.abs(result.probabilities.reduce((sum, item) => sum + item.probability, 0) - 1) < 1e-8,
  );
  assert.equal(result.fallback, result.probabilities[0].probability < 0.3);
  const final = new Map(result.decisions.map((decision) => [decision.key, decision.value]));
  assert.equal(final.size, 6);
  for (const [key, value] of final) assert.equal(result.avatar[key], value);
  assert.throws(() => musicOutfit(new Float32Array(44100), 22050, 1));
  for (const entry of knowledge.entries) {
    const { avatar } = generateOutfit(entry.features, entry.style, { salt: 2 });
    const next = applyMusicOutfit(defaultConfig, avatar, [], false);
    assert.ok(validateConfig(next));
    const locked = applyMusicOutfit(defaultConfig, avatar, ['head', 'top'], true);
    for (const key of ['head', 'hair', 'skin', 'top', 'theme'])
      assert.equal(locked[key], defaultConfig[key]);
    assert.equal(locked.head, defaultConfig.head);
  }
});

it('未播放时音乐换装保留草稿且不请求音频', async () => {
  await withReactHarness(async (h) => {
    const { AvatarStudio } = await import('../frontend/src/features/avatar/AvatarStudio.tsx');
    const song = { player: { analysisSource: () => null }, read: assert.fail };
    await h.render(
      h.React.createElement(AvatarStudio, { active: true, client: mockClient(await load()), song }),
    );
    await h.click('[data-avatar-tab="auto"]');
    await h.click('.auto-stage-card button');
    assert.match(h.require('[role="alert"]').textContent, /先在播放器/);
    assert.equal(h.query('.recent-row'), null);
    await h.click('[data-avatar-tab="music"]');
    await h.click('.music-avatar button');
    assert.match(h.require('[role="alert"]').textContent, /先在播放器/);
    assert.equal(h.query('.music-bar'), null);
  });
});

it('音乐小人调节复用原种子，保留锁定部件并可精确恢复原分析', async () => {
  const { outfitFromFeatures } = await import('../frontend/src/features/avatar/music/outfit.js');
  const { adjustAnalysis, applyMusicOutfit } =
    await import('../frontend/src/features/avatar/music/use-song-outfit.ts');
  const { defaultConfig } = await load();
  const { featureOrder } = require('../frontend/src/features/avatar/music/weights.json');
  const features = Object.fromEntries(featureOrder.map((key) => [key, key === 'mode' ? 0 : 0.5]));
  const result = outfitFromFeatures(features, 42);
  const config = applyMusicOutfit(defaultConfig, result.avatar, [], false);
  const original = { ...result, title: '测试曲目', config, locks: [], keepTheme: false };
  const snapshot = structuredClone(original);
  const adjust = (values) => adjustAnalysis(original, values, config, ['top', 'head'], true);
  for (const key of featureOrder) {
    const values = { ...features, [key]: 1 };
    const next = adjust(values);
    assert.deepEqual(next, adjust(values));
    assert.notDeepEqual(next.probabilities, result.probabilities);
    assert.equal(next.bpm, key === 'bpm' ? 180 : 120);
    assert.equal(next.salt, 42);
    assert.ok(validateConfig(next.config));
    for (const field of ['top', 'hair', 'skin', 'theme'])
      assert.equal(next.config[field], config[field]);
  }
  for (const energy of [-1, 2, NaN, Infinity]) assert.throws(() => adjust({ ...features, energy }));
  assert.equal(adjust({ ...features }), original);
  assert.deepEqual(original, snapshot);
});

it('本地助手区分建议和调整，解释回退、实际锁定和全部风格', async () => {
  const { answer } = await import('../frontend/src/features/avatar/music/assistant.ts');
  const { outfitFromFeatures } = await import('../frontend/src/features/avatar/music/outfit.js');
  const { defaultConfig } = await load();
  const { featureOrder, styles } = require('../frontend/src/features/avatar/music/knowledge.json');
  const features = Object.fromEntries(featureOrder.map((key) => [key, key === 'mode' ? 1 : 0.5]));
  const a = {
    ...outfitFromFeatures(features, 10),
    config: defaultConfig,
    locks: ['top'],
    keepTheme: true,
    title: '测试歌曲',
  };
  const ask = (text) => answer(text, a);
  assert.match(ask('为什么这么搭？').reply, /已锁定/);
  assert.match(ask('为什么这么搭？').reply, /已保留原配色/);
  assert.match(answer('什么风格？', { ...a, fallback: true }).reply, /最相近/);
  for (const { name } of styles) {
    assert.ok(ask(name + '概率多少？').reply.startsWith(name + '概率'));
    assert.equal(ask('怎么更像' + name + '？').values, undefined);
    const target = ask('变成' + name).values;
    assert.deepEqual(Object.keys(target), featureOrder);
    assert.ok([0, 1].includes(target.mode));
    assert.equal(outfitFromFeatures(target, 10).probabilities.length, 12);
    assert.equal(outfitFromFeatures(target, 10).label, name);
  }
  for (const text of [
    '不要换一套',
    '恢复原样？',
    '把能量调到-1',
    '能量调到1.2',
    '切换到未知风格',
    '提高亮度并降低低频',
    '<img src=x>',
    'constructor',
    '把速度调到220 BPM',
  ]) {
    assert.equal(ask(text).values, undefined, text);
  }
  assert.match(ask('当前能量是多少？').reply, /0.500/);
  assert.equal(ask('把能量调到 80%').values.energy, 0.8);
  assert.equal(ask('BPM调到 150').values.bpm, 0.75);
  assert.equal(ask('切换到小调').values.mode, 0);
  assert.equal(ask('提高亮度').values.brightness, 0.6);
  assert.equal(ask('降低低频').values.lowRatio, 0.4);
  assert.equal(ask('恢复原样').values, null);
  assert.equal(ask('换一套').reroll, true);
  assert.equal(ask('打开换装工坊').workshop, true);
  assert.equal(features.energy, 0.5);
});
