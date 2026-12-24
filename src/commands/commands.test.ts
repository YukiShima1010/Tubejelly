import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { CONTEXT_BOT_DM, CONTEXT_GUILD, checkCommandScope } from '../utils/commandScope.js';
import { buildHelpMessages } from './help.js';

/**
 * 全コマンドの定義（表示先・名前・説明・オプション）の検査（S-03 / R-07）
 */

const here = dirname(fileURLToPath(import.meta.url));

interface CommandData {
  name: string;
  description: string;
  contexts?: number[];
  integration_types?: number[];
  dm_permission?: boolean;
  options?: Array<{ name: string; description: string; options?: unknown[] }>;
}

async function loadAll(): Promise<CommandData[]> {
  const files = (await fs.readdir(here)).filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
  const loaded: CommandData[] = [];
  for (const file of files) {
    const module = (await import(pathToFileURL(join(here, file)).href)) as {
      data?: CommandData;
      execute?: unknown;
    };
    assert.ok(module.data, `${file} に data がない`);
    assert.equal(typeof module.execute, 'function', `${file} に execute がない`);
    loaded.push(module.data);
  }
  return loaded;
}

/** BotとのDMだけに出す（サーバーには出さない）ライブラリ系 */
const DM_ONLY_COMMANDS = [
  'add',
  'add_list',
  'artists',
  'delete',
  'edit',
  'link',
  'list',
  'video',
  'video_delete',
  'video_list',
];

/** サーバーだけに出すVC系 */
const GUILD_ONLY_COMMANDS = [
  'autoplay',
  'clear',
  'jump',
  'leave',
  'loop',
  'nowplaying',
  'pause',
  'play',
  'playnext',
  'previous',
  'queue',
  'remove',
  'resume',
  'save',
  'search',
  'seek',
  'shuffle',
  'skip',
  'stop',
];

describe('コマンドの表示先', () => {
  it('ライブラリ系はDMだけ、VC系はサーバーだけ、/help は両方', async () => {
    const commands = await loadAll();
    const byScope = (contexts: number[]) =>
      commands
        .filter((c) => JSON.stringify(c.contexts) === JSON.stringify(contexts))
        .map((c) => c.name)
        .sort();

    assert.deepEqual(byScope([CONTEXT_BOT_DM]), DM_ONLY_COMMANDS);
    assert.deepEqual(byScope([CONTEXT_GUILD]), GUILD_ONLY_COMMANDS);
    assert.deepEqual(byScope([CONTEXT_GUILD, CONTEXT_BOT_DM]), ['help']);
    assert.equal(commands.length, DM_ONLY_COMMANDS.length + GUILD_ONLY_COMMANDS.length + 1);
  });

  it('すべてサーバーにインストールしたBotとして登録し、非推奨の dm_permission は使わない', async () => {
    for (const command of await loadAll()) {
      assert.deepEqual(command.integration_types, [0], command.name);
      assert.equal(command.dm_permission, undefined, command.name);
    }
  });
});

describe('コマンドの定義（Discordの制限）', () => {
  it('名前は一意で、1〜32文字の小文字・数字・_ だけ', async () => {
    const names = (await loadAll()).map((c) => c.name);
    assert.equal(new Set(names).size, names.length);
    for (const name of names) assert.match(name, /^[a-z0-9_]{1,32}$/);
  });

  it('説明は1〜100文字、オプションは25個まで', async () => {
    for (const command of await loadAll()) {
      assert.ok(command.description.length >= 1 && command.description.length <= 100, command.name);
      const options = command.options ?? [];
      assert.ok(options.length <= 25, command.name);
      for (const option of options) {
        assert.match(option.name, /^[a-z0-9_]{1,32}$/, `${command.name}.${option.name}`);
        assert.ok(option.description.length <= 100, `${command.name}.${option.name}`);
      }
    }
  });
});

describe('checkCommandScope', () => {
  it('表示先と実行場所が合えば null', () => {
    assert.equal(checkCommandScope([CONTEXT_GUILD], true), null);
    assert.equal(checkCommandScope([CONTEXT_BOT_DM], false), null);
    assert.equal(checkCommandScope([CONTEXT_GUILD, CONTEXT_BOT_DM], true), null);
    assert.equal(checkCommandScope(undefined, true), null);
  });

  it('DM専用をサーバーで、サーバー専用をDMで実行したら案内を返す', () => {
    assert.match(checkCommandScope([CONTEXT_BOT_DM], true) ?? '', /DM/);
    assert.match(checkCommandScope([CONTEXT_GUILD], false) ?? '', /サーバー内/);
  });
});

describe('/help', () => {
  it('どのメッセージもDiscordの上限（2000文字）に収まる', () => {
    for (const inGuild of [true, false]) {
      for (const message of buildHelpMessages(inGuild)) {
        assert.ok(message.length <= 2000, `${inGuild ? 'サーバー' : 'DM'}: ${message.length}文字`);
      }
    }
  });

  it('サーバーではVC再生、DMではライブラリの操作を説明する', () => {
    const guild = buildHelpMessages(true).join('\n');
    const dm = buildHelpMessages(false).join('\n');
    assert.match(guild, /`\/play`/);
    assert.match(guild, /`\/previous`/);
    // もう一方の場所のコマンドは「どこで使えるか」の案内だけにし、使い方は書かない
    assert.equal(guild.includes('`/add_list`'), false);
    assert.equal(guild.includes('`/edit`'), false);
    assert.match(dm, /`\/add`/);
    assert.match(dm, /`\/list`/);
    assert.equal(dm.includes('`/playnext`'), false);
    assert.equal(dm.includes('`/skip`'), false);
  });

  it('説明に載せたコマンドは実在する', async () => {
    const names = new Set((await loadAll()).map((c) => c.name));
    const mentioned = buildHelpMessages(true)
      .concat(buildHelpMessages(false))
      .join('\n')
      .matchAll(/`\/([a-z_]+)[` ]/g);
    for (const [, name] of mentioned) {
      assert.ok(names.has(name), `/help に存在しないコマンド: /${name}`);
    }
  });
});
