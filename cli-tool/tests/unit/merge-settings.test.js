const fs = require('fs-extra');
const os = require('os');
const path = require('path');
const { mergeSettingsFileFromContent } = require('../../src/file-operations');

describe('mergeSettingsFileFromContent', () => {
  let tempDir;
  let destPath;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cct-merge-settings-'));
    destPath = path.join(tempDir, '.claude', 'settings.json');
  });

  afterEach(async () => {
    await fs.remove(tempDir);
  });

  const existingGroup = {
    matcher: 'Bash',
    hooks: [{ type: 'command', command: 'echo existing' }]
  };
  const templateGroup = {
    matcher: 'Bash',
    hooks: [{ type: 'command', command: 'echo template' }]
  };
  const postGroup = {
    matcher: 'Write',
    hooks: [{ type: 'command', command: 'echo post' }]
  };

  it('appends hook groups per event and preserves the top-level merge behavior', async () => {
    await fs.outputJson(destPath, {
      model: 'existing-model',
      permissions: { allow: ['Bash'] },
      env: { EXISTING: '1' },
      hooks: { PreToolUse: [existingGroup] }
    });
    const template = {
      model: 'template-model',
      env: { TEMPLATE: '1' },
      hooks: { PreToolUse: [templateGroup], PostToolUse: [postGroup] }
    };

    await mergeSettingsFileFromContent(JSON.stringify(template), destPath, {});

    expect(await fs.readJson(destPath)).toEqual({
      model: 'template-model',
      permissions: { allow: ['Bash'] },
      env: { TEMPLATE: '1' },
      hooks: {
        PreToolUse: [existingGroup, templateGroup],
        PostToolUse: [postGroup]
      }
    });

    await mergeSettingsFileFromContent(JSON.stringify(template), destPath, {});

    expect((await fs.readJson(destPath)).hooks).toEqual({
      PreToolUse: [existingGroup, templateGroup],
      PostToolUse: [postGroup]
    });
  });

  it('skips deep-equal groups even when object keys have a different order', async () => {
    await fs.outputJson(destPath, { hooks: { PreToolUse: [existingGroup] } });
    const duplicate = {
      hooks: [{ command: 'echo existing', type: 'command' }],
      matcher: 'Bash'
    };

    await mergeSettingsFileFromContent(JSON.stringify({
      hooks: { PreToolUse: [duplicate, templateGroup, templateGroup] }
    }), destPath, {});

    expect((await fs.readJson(destPath)).hooks.PreToolUse).toEqual([
      existingGroup, templateGroup
    ]);
  });

  it('preserves existing hooks when the template has none', async () => {
    await fs.outputJson(destPath, { hooks: { PreToolUse: [existingGroup] } });

    await mergeSettingsFileFromContent('{}', destPath, {});

    expect((await fs.readJson(destPath)).hooks).toEqual({ PreToolUse: [existingGroup] });
  });

  it('creates settings with template hooks when the destination does not exist', async () => {
    const template = { hooks: { PreToolUse: [templateGroup] } };

    await mergeSettingsFileFromContent(JSON.stringify(template), destPath, {});

    expect(await fs.readJson(destPath)).toEqual(template);
  });

  it('keeps the existing empty hooks behavior when neither side has hooks', async () => {
    await fs.outputJson(destPath, { model: 'existing-model' });

    await mergeSettingsFileFromContent('{"model":"template-model"}', destPath, {});

    expect(await fs.readJson(destPath)).toEqual({ model: 'template-model', hooks: {} });
  });
});
