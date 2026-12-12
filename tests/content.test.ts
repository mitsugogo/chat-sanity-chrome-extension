import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/settings';
import { MAX_VISIBLE_CHAT_ITEMS } from '../lib/youtube/chat-retention';
import type { RuntimeMessage, RuntimeResponse, SettingsV1 } from '../lib/types';

const mocks = vi.hoisted(() => ({
  loadSettings: vi.fn<() => Promise<SettingsV1>>(),
  subscribeSettings:
    vi.fn<(listener: (settings: SettingsV1) => void) => () => void>(),
  sendMessage: vi.fn<(message: RuntimeMessage) => Promise<RuntimeResponse>>(),
  connect: vi.fn(),
  fingerprintText: vi.fn<(text: string) => Promise<string>>(),
  safeFingerprints: [] as string[],
  feedbackMessageListeners: [] as Array<(message: unknown) => void>,
  safeMemoryMessageListeners: [] as Array<(message: unknown) => void>,
}));
vi.mock('../lib/storage', () => ({
  loadSettings: mocks.loadSettings,
  subscribeSettings: mocks.subscribeSettings,
}));
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: { sendMessage: mocks.sendMessage, connect: mocks.connect },
  },
}));
vi.mock('../lib/local-ai/safe-memory', () => ({
  AI_SAFE_MEMORY_PORT_NAME: 'chat-sanity-ai-safe-memory',
  fingerprintText: mocks.fingerprintText,
  isAiSafeMemoryPortMessage: (message: unknown) =>
    typeof message === 'object' && message !== null && 'kind' in message,
}));

type Context = { onInvalidated: (callback: () => void) => void };
let main: (context: Context) => Promise<void>;
let invalidate: (() => void) | undefined;
let settings: SettingsV1;
const requests: Array<{
  request: Extract<RuntimeMessage, { type: 'local-ai:classify' }>;
  resolve: (response: RuntimeResponse) => void;
}> = [];

beforeAll(async () => {
  vi.stubGlobal('defineContentScript', (definition: { main: typeof main }) => {
    main = definition.main;
    return definition;
  });
  await import('../entrypoints/content');
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  requests.length = 0;
  mocks.safeFingerprints.length = 0;
  mocks.feedbackMessageListeners.length = 0;
  mocks.safeMemoryMessageListeners.length = 0;
  mocks.fingerprintText.mockImplementation(async (text) => {
    let value = 2_166_136_261;
    for (const character of text) {
      value ^= character.codePointAt(0) ?? 0;
      value = Math.imul(value, 16_777_619);
    }
    return (value >>> 0).toString(16).padStart(8, '0').repeat(8);
  });
  settings = structuredClone(DEFAULT_SETTINGS);
  settings.lmStudio.enabled = true;
  settings.lmStudio.model = 'local-test';
  settings.localAiMode = 'lm-studio';
  mocks.loadSettings.mockResolvedValue(settings);
  mocks.subscribeSettings.mockReturnValue(vi.fn());
  mocks.sendMessage.mockImplementation((message) => {
    if (message.type === 'safe-memory:list')
      return Promise.resolve({
        ok: true,
        safeFingerprints: [...mocks.safeFingerprints],
      });
    if (message.type === 'local-ai:classify')
      return new Promise((resolve) =>
        requests.push({ request: message, resolve }),
      );
    return Promise.resolve({ ok: true });
  });
  mocks.connect.mockImplementation((options?: { name?: string }) => {
    const listeners =
      options?.name === 'chat-sanity-ai-safe-memory'
        ? mocks.safeMemoryMessageListeners
        : mocks.feedbackMessageListeners;
    return {
      onMessage: {
        addListener: (listener: (message: unknown) => void) =>
          listeners.push(listener),
      },
      onDisconnect: { addListener: vi.fn() },
      disconnect: vi.fn(),
    };
  });
  document.body.innerHTML =
    '<yt-live-chat-item-list-renderer><div id="items"></div></yt-live-chat-item-list-renderer>';
});
afterEach(() => {
  invalidate?.();
  invalidate = undefined;
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
function append(
  id: string,
  text = '回復した方がいい',
  tagName:
    | 'yt-live-chat-text-message-renderer'
    | 'yt-live-chat-paid-message-renderer' = 'yt-live-chat-text-message-renderer',
) {
  const element = document.createElement(tagName);
  element.id = id;
  const author = document.createElement('span');
  author.id = 'author-name';
  author.textContent = `private-author-${id}`;
  const message = document.createElement('span');
  message.id = 'message';
  message.textContent = text;
  element.append(author, message);
  document.querySelector('#items')?.append(element);
  return element;
}
async function start() {
  await main({
    onInvalidated: (callback) => {
      invalidate = callback;
    },
  });
}
function resolveRequest(index: number, score: number) {
  const pending = requests[index];
  if (!pending) throw new Error('AI request missing');
  pending.resolve({
    ok: true,
    providerId: 'lm-studio',
    latencyMs: 50,
    results: pending.request.items.map((item) => ({
      id: item.id,
      category: 'backseat',
      score,
    })),
  });
}
function changeSettings(next: SettingsV1) {
  const callback = mocks.subscribeSettings.mock.calls[0]?.[0];
  if (!callback) throw new Error('settings listener missing');
  callback(next);
}

describe('content integration', () => {
  it('起動時と追加時にチャット一覧を直近500行へ抑える', async () => {
    settings.lmStudio.enabled = false;
    const container = document.querySelector('#items');
    if (!container) throw new Error('chat container missing');
    for (let index = 0; index <= MAX_VISIBLE_CHAT_ITEMS; index += 1) {
      const item = document.createElement(
        'yt-live-chat-viewer-engagement-message-renderer',
      );
      item.id = `old-${index}`;
      container.append(item);
    }

    await start();
    expect(container.children).toHaveLength(MAX_VISIBLE_CHAT_ITEMS);
    expect(container.querySelector('#old-0')).toBeNull();
    expect(container.querySelector('#old-1')).not.toBeNull();

    const newest = append('newest', 'こんにちは');
    await Promise.resolve();
    expect(container.children).toHaveLength(MAX_VISIBLE_CHAT_ITEMS);
    expect(container.querySelector('#old-1')).toBeNull();
    expect(newest).toHaveAttribute('data-chatsanity-action', 'allow');
  });

  it('監視開始後にチャット一覧が生成されても上限を適用する', async () => {
    settings.lmStudio.enabled = false;
    document.body.innerHTML = '';
    await start();

    const container = document.createElement('div');
    container.id = 'items';
    for (let index = 0; index <= MAX_VISIBLE_CHAT_ITEMS; index += 1) {
      const item = document.createElement(
        'yt-live-chat-viewer-engagement-message-renderer',
      );
      item.id = `late-${index}`;
      container.append(item);
    }
    const panel = document.createElement('yt-live-chat-item-list-renderer');
    panel.append(container);
    document.body.append(panel);
    await Promise.resolve();

    expect(container.children).toHaveLength(MAX_VISIBLE_CHAT_ITEMS);
    expect(container.querySelector('#late-0')).toBeNull();
  });

  it('モード切り替えで一覧が置き換わっても新着の判定と上限を維持する', async () => {
    settings.lmStudio.enabled = false;
    const oldItem = append('before-switch', 'こんにちは');
    await start();
    const oldContainer = document.querySelector('#items');
    if (!oldContainer) throw new Error('chat container missing');
    const replacement = document.createElement('div');
    replacement.id = 'items';
    oldContainer.replaceWith(replacement);
    const first = append('after-switch', '死ね');
    await Promise.resolve();
    await Promise.resolve();
    expect(oldItem.isConnected).toBe(false);
    expect(first).toHaveClass('chatsanity-hidden');
    for (let index = 0; index < MAX_VISIBLE_CHAT_ITEMS; index += 1) {
      append(`after-${index}`, 'こんにちは');
    }
    await Promise.resolve();
    expect(replacement.children).toHaveLength(MAX_VISIBLE_CHAT_ITEMS);
    expect(first.isConnected).toBe(false);
    expect(replacement.lastElementChild).toHaveAttribute(
      'data-chatsanity-action',
      'allow',
    );
    invalidate?.();
    const afterStop = append('after-stop', '死ね');
    await Promise.resolve();
    expect(afterStop).not.toHaveAttribute('data-chatsanity-action');
  });

  it('フィルターのDOM更新をチャット新着として再判定しない', async () => {
    settings.lmStudio.enabled = false;
    const item = append('stable-list', '死ね');
    await start();
    const updates = mocks.sendMessage.mock.calls.filter(
      ([message]) => message.type === 'session:update',
    ).length;
    item.append(document.createElement('span'));
    await Promise.resolve();
    await Promise.resolve();
    expect(
      mocks.sendMessage.mock.calls.filter(
        ([message]) => message.type === 'session:update',
      ),
    ).toHaveLength(updates);
  });

  it('Flow Chat連携は安全な行もfilteredで確定し危険な行を除外する', async () => {
    settings.flowChat.enabled = true;
    settings.lmStudio.enabled = false;
    const safe = append('flow-safe', 'こんにちは');
    const risky = append('flow-risk', '死ね');
    await start();

    expect(document.documentElement).toHaveClass('ylcfr-active');
    expect(safe).toHaveClass('ylcfr-filtered-message');
    expect(safe).not.toHaveClass('ylcfr-deleted-message');
    expect(risky).toHaveClass(
      'ylcfr-filtered-message',
      'ylcfr-deleted-message',
    );
  });

  it('Flow Chat連携は非チャット要素もfail-openで確定する', async () => {
    settings.flowChat.enabled = true;
    settings.lmStudio.enabled = false;
    const placeholder = document.createElement('div');
    placeholder.textContent = 'loading';
    document.querySelector('#items')?.append(placeholder);
    await start();

    expect(placeholder).toHaveClass('ylcfr-filtered-message');
    expect(placeholder).not.toHaveClass('ylcfr-deleted-message');
  });

  it('本文を解析できないrendererもfail-openで確定する', async () => {
    settings.flowChat.enabled = true;
    settings.lmStudio.enabled = false;
    const renderer = document.createElement(
      'yt-live-chat-membership-item-renderer',
    );
    document.querySelector('#items')?.append(renderer);
    await start();

    expect(renderer).toHaveClass('ylcfr-filtered-message');
    expect(renderer).not.toHaveClass('ylcfr-deleted-message');
  });

  it('有効化後に追加されたFlow Chat観測要素も即時確定する', async () => {
    settings.flowChat.enabled = true;
    settings.lmStudio.enabled = false;
    await start();
    const placeholder = document.createElement('div');
    document.querySelector('#items')?.append(placeholder);
    await Promise.resolve();

    expect(placeholder).toHaveClass('ylcfr-filtered-message');
  });

  it('同じDOM行が更新された場合はFlow Chat判定も再実行する', async () => {
    settings.flowChat.enabled = true;
    settings.lmStudio.enabled = false;
    const item = append('flow-reused', '死ね');
    await start();
    expect(item).toHaveClass('ylcfr-deleted-message');

    item.querySelector('#message')!.textContent = 'こんにちは';
    await Promise.resolve();

    expect(item).toHaveClass('ylcfr-filtered-message');
    expect(item).not.toHaveClass('ylcfr-deleted-message');
  });

  it('Flow Chat連携OFFではprotocolクラスを書き込まない', async () => {
    settings.flowChat.enabled = false;
    settings.lmStudio.enabled = false;
    document.documentElement.classList.add('ylcfr-active');
    const item = append('flow-off', '死ね');
    await start();

    expect(document.documentElement).not.toHaveClass('ylcfr-active');
    expect(item).not.toHaveClass(
      'ylcfr-filtered-message',
      'ylcfr-deleted-message',
    );
    expect(item).toHaveClass('chatsanity-hidden');
  });

  it('Flow Chat連携のON/OFF連打でpendingとprotocol状態をリセットする', async () => {
    settings.flowChat.enabled = true;
    const item = append('flow-toggle', '回復した方がいい');
    await start();
    expect(item).toHaveClass('ylcfr-filtered-message');

    const off = structuredClone(settings);
    off.flowChat.enabled = false;
    changeSettings(off);
    expect(document.documentElement).not.toHaveClass('ylcfr-active');
    expect(item).toHaveClass('ylcfr-filtered-message');

    const on = structuredClone(off);
    on.flowChat.enabled = true;
    changeSettings(on);
    expect(document.documentElement).toHaveClass('ylcfr-active');
    expect(item).toHaveClass('ylcfr-filtered-message');
  });

  it('遅れて届くAI判定がぼかしになったらFlow Chatから除外する', async () => {
    settings.flowChat.enabled = true;
    const item = append('flow-late-ai');
    await start();
    expect(item).toHaveClass('ylcfr-filtered-message');
    expect(item).not.toHaveClass('ylcfr-deleted-message');

    await vi.advanceTimersByTimeAsync(200);
    resolveRequest(0, 0.8);
    await vi.advanceTimersByTimeAsync(0);

    expect(item).toHaveClass('chatsanity-blur');
    expect(item).toHaveClass('ylcfr-filtered-message', 'ylcfr-deleted-message');
  });

  it('デバッグ時はスコアを表示して対応理由を履歴へ送る', async () => {
    settings.debugMode = true;
    settings.lmStudio.enabled = false;
    const item = append('debug-item', '死ね');
    await start();
    expect(item.querySelector('.chatsanity-debug-score')).toHaveTextContent(
      '0.98',
    );
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'debug:add',
        entry: expect.objectContaining({
          text: '死ね',
          action: 'hide',
          reasons: expect.arrayContaining(['人格を攻撃する表現']),
        }),
      }),
    );
  });

  it('デバッグ中のNGをカテゴリ選択なしで未分類保存できる', async () => {
    settings.debugMode = true;
    settings.lmStudio.enabled = false;
    const item = append('feedback-item', 'こんにちは');
    await start();

    const report = Array.from(item.querySelectorAll('button')).find(
      (button) => button.textContent === 'NG',
    );
    if (!report) throw new Error('missed feedback button missing');
    expect(report).toHaveAttribute('aria-label', 'NGとして記録');
    report.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(mocks.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'feedback:add',
        entry: expect.objectContaining({
          text: 'こんにちは',
          normalizedText: 'こんにちは',
          judgement: 'pending',
        }),
      }),
    );
    const feedbackRequest = mocks.sendMessage.mock.calls.find(
      ([message]) => message.type === 'feedback:add',
    )?.[0];
    expect(feedbackRequest).toBeDefined();
    if (feedbackRequest?.type === 'feedback:add')
      expect(feedbackRequest.entry).not.toHaveProperty('correctCategory');
    expect(item.querySelector('fieldset')).not.toBeInTheDocument();
    expect(item).toHaveTextContent('✓');
  });

  it('モデレーター・本人・スーパーチャットは判定せずNGボタンも表示しない', async () => {
    settings.debugMode = true;
    settings.lmStudio.zeroScoreAudit.checkAllUnmatched = true;
    const moderator = append('excluded-moderator', '死ね');
    moderator.querySelector('#author-name')?.setAttribute('is-moderator', '');
    const self = append('excluded-self', '死ね');
    self.setAttribute('is-highlighted', '');
    const paid = append(
      'excluded-paid',
      '死ね',
      'yt-live-chat-paid-message-renderer',
    );

    await start();
    await vi.advanceTimersByTimeAsync(200);

    expect(requests).toHaveLength(0);
    for (const item of [moderator, self, paid]) {
      expect(item).toHaveAttribute('data-chatsanity-action', 'allow');
      expect(item).not.toHaveClass('chatsanity-pending', 'chatsanity-hidden');
      expect(
        Array.from(item.querySelectorAll('button')).some(
          (button) => button.textContent === 'NG',
        ),
      ).toBe(false);
    }
    expect(moderator).toHaveClass(
      'chatsanity-moderator-sticky',
      'chatsanity-moderator-sticky-latest',
    );
    expect(self).not.toHaveClass('chatsanity-moderator-sticky');
    expect(paid).not.toHaveClass('chatsanity-moderator-sticky');
  });

  it('複数のモデレーター投稿では最後の投稿を前面にする', async () => {
    settings.lmStudio.enabled = false;
    const first = append('moderator-first', '最初のお知らせ');
    first.querySelector('#author-name')?.setAttribute('is-moderator', '');
    const latest = append('moderator-latest', '最新のお知らせ');
    latest.querySelector('#author-name')?.setAttribute('is-moderator', '');

    await start();

    expect(first).toHaveClass('chatsanity-moderator-sticky');
    expect(first).not.toHaveClass('chatsanity-moderator-sticky-latest');
    expect(latest).toHaveClass(
      'chatsanity-moderator-sticky',
      'chatsanity-moderator-sticky-latest',
    );
    expect(document.documentElement).toHaveClass(
      'chatsanity-moderator-sticky-active',
    );

    const next = structuredClone(settings);
    next.stickyModeratorMessages = false;
    changeSettings(next);

    expect(first).not.toHaveClass('chatsanity-moderator-sticky');
    expect(latest).not.toHaveClass(
      'chatsanity-moderator-sticky',
      'chatsanity-moderator-sticky-latest',
    );
    expect(document.documentElement).not.toHaveClass(
      'chatsanity-moderator-sticky-active',
    );
  });

  it('フィードバック記憶の更新と消去を現在のチャットへ反映する', async () => {
    settings.lmStudio.enabled = false;
    await start();
    const receive = mocks.feedbackMessageListeners[0];
    if (!receive) throw new Error('feedback memory listener missing');

    receive({
      kind: 'update',
      memory: {
        normalizedText: '死ね',
        categoryCounts: { safe: 1 },
        sampleCount: 1,
        updatedAt: 1,
      },
    });
    const next = structuredClone(settings);
    next.debugMode = true;
    changeSettings(next);
    const corrected = append('feedback-corrected', '死ね');
    await Promise.resolve();
    expect(corrected).toHaveAttribute('data-chatsanity-action', 'allow');

    receive({ kind: 'clear' });
    const restored = append('feedback-cleared', '死ね');
    await Promise.resolve();
    expect(restored).toHaveClass('chatsanity-hidden');
  });

  it('500msでルールへ戻し遅れて成功したAI結果を反映する', async () => {
    const item = append('youtube-id');
    await start();
    expect(item).toHaveClass('chatsanity-pending');
    await vi.advanceTimersByTimeAsync(500);
    expect(requests).toHaveLength(1);
    expect(item).not.toHaveClass('chatsanity-pending', 'chatsanity-hidden');
    const payload = requests[0]?.request.items[0];
    expect(payload).toEqual({
      id: expect.any(String),
      text: '回復した方がいい',
      sameAuthorRecent: [],
      recentRiskyMessages: [],
      conflictLevel: 0,
    });
    expect(payload?.id).not.toBe('youtube-id');
    resolveRequest(0, 0.95);
    await vi.advanceTimersByTimeAsync(0);
    expect(item).toHaveClass('chatsanity-hidden');
    expect(item.querySelector('#message')).toHaveTextContent(
      '回復した方がいい',
    );
  });
  it('デバッグ時もAI待機ラベルを表示せず、遅い結果でスコアを更新する', async () => {
    settings.debugMode = true;
    const item = append('slow-ai');
    await start();
    expect(item.textContent).not.toContain('AI検閲中');
    await vi.advanceTimersByTimeAsync(500);
    expect(item.textContent).not.toContain('AI検閲中');
    expect(item.querySelector('.chatsanity-debug-score')).toHaveTextContent(
      '0.42',
    );
    resolveRequest(0, 0.4);
    await vi.advanceTimersByTimeAsync(0);
    expect(item.textContent).not.toContain('AI検閲中');
    expect(item.querySelector('.chatsanity-debug-score')).toHaveTextContent(
      '0.40',
    );
  });
  it('設定変更後は古いAI応答を無視して新モデルと新しい一時IDを使う', async () => {
    const item = append('youtube-id');
    await start();
    await vi.advanceTimersByTimeAsync(200);
    const next = structuredClone(settings);
    next.lmStudio.model = 'new-local';
    changeSettings(next);
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.request.items[0]?.id).not.toBe(
      requests[0]?.request.items[0]?.id,
    );
    resolveRequest(0, 0.95);
    await vi.advanceTimersByTimeAsync(0);
    expect(item).not.toHaveClass('chatsanity-hidden');
    resolveRequest(1, 0.4);
    await vi.advanceTimersByTimeAsync(0);
    expect(item).not.toHaveClass('chatsanity-hidden', 'chatsanity-pending');
  });
  it('AI待機列の混雑時は最古コメントをルールへ戻して最新を待機させる', async () => {
    settings.debugMode = true;
    settings.lmStudio.batchSize = 1;
    const first = append('queue-running', '回復した方がいい');
    await start();
    expect(requests).toHaveLength(1);

    const oldest = append('queue-oldest', 'セーブした方がいい');
    await vi.advanceTimersByTimeAsync(0);
    expect(oldest).toHaveClass('chatsanity-pending');
    const latest = append('queue-latest', '確認した方がいい');
    await vi.advanceTimersByTimeAsync(0);

    expect(oldest).not.toHaveClass('chatsanity-pending');
    expect(latest).toHaveClass('chatsanity-pending');
    expect(requests).toHaveLength(1);
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'debug:add',
        entry: expect.objectContaining({
          source: 'fallback',
          aiSkipReason: 'overloaded',
          reasons: expect.arrayContaining(['AIスキップ: 混雑']),
        }),
      }),
    );

    resolveRequest(0, 0.4);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toHaveLength(2);
    expect(first).not.toHaveClass('chatsanity-pending');
    expect(latest).toHaveClass('chatsanity-pending');
    resolveRequest(1, 0.4);
    await vi.advanceTimersByTimeAsync(0);
    expect(latest).not.toHaveClass('chatsanity-pending');
  });
  it('AI待機期限を超えたコメントは送信せずProvider状態を障害扱いしない', async () => {
    settings.debugMode = true;
    settings.lmStudio.batchSize = 1;
    append('queue-running', '回復した方がいい');
    await start();
    expect(requests).toHaveLength(1);

    const expired = append('queue-expired', 'セーブした方がいい');
    await vi.advanceTimersByTimeAsync(1_251);
    expect(expired.textContent).not.toContain('AI検閲中');

    resolveRequest(0, 0.4);
    await vi.advanceTimersByTimeAsync(0);

    expect(requests).toHaveLength(1);
    expect(expired).not.toHaveClass('chatsanity-pending');
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'debug:add',
        entry: expect.objectContaining({
          source: 'fallback',
          aiSkipReason: 'expired',
          reasons: expect.arrayContaining(['AIスキップ: 期限切れ']),
        }),
      }),
    );
    const sessionUpdates = mocks.sendMessage.mock.calls
      .map(([message]) => message)
      .filter((message) => message.type === 'session:update');
    expect(sessionUpdates.at(-1)).toMatchObject({
      summary: { localAi: { status: 'ready' } },
    });
  });
  it('学習済みの同文は追加送信せず設定変更で学習とキャッシュを消す', async () => {
    const first = append('first');
    await start();
    await vi.advanceTimersByTimeAsync(200);
    resolveRequest(0, 0.95);
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveClass('chatsanity-hidden');
    const second = append('second');
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(1);
    expect(second).toHaveClass('chatsanity-hidden');
    expect(second.querySelector('#message')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('指示'),
    );
    changeSettings(structuredClone(settings));
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(2);
    // Both rows share one in-flight request for the identical text.
    expect(requests[1]?.request.items).toHaveLength(1);
    expect(first).toHaveClass('chatsanity-pending');
    expect(second).toHaveClass('chatsanity-pending');
    resolveRequest(1, 0.95);
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveClass('chatsanity-hidden');
    expect(second).toHaveClass('chatsanity-hidden');
  });
  it('AI結果の本文キャッシュはTTL内だけ再利用する', async () => {
    const first = append('cache-first');
    await start();
    await vi.advanceTimersByTimeAsync(200);
    resolveRequest(0, 0.4);
    await vi.advanceTimersByTimeAsync(0);
    expect(first).not.toHaveClass('chatsanity-pending');

    const second = append('cache-second');
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(1);
    expect(second).not.toHaveClass('chatsanity-pending');

    await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
    const third = append('cache-third');
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(2);
    expect(third).toHaveClass('chatsanity-pending');
  });
  it('前の配信でAIがsafeにした完全一致本文はAIへ送らず許可する', async () => {
    const text = '回復した方がいい';
    mocks.safeFingerprints.push(await mocks.fingerprintText(text));
    settings.localAiMode = 'disabled';
    settings.lmStudio.enabled = false;
    settings.debugMode = true;
    const item = append('persistent-safe', text);

    await start();

    expect(requests).toHaveLength(0);
    expect(item).toHaveAttribute('data-chatsanity-action', 'allow');
    expect(item.querySelector('.chatsanity-debug-score')).toHaveTextContent(
      '0.00',
    );
  });
  it('別のチャットフレームで増えたAI safe記憶を即時反映する', async () => {
    settings.localAiMode = 'disabled';
    settings.lmStudio.enabled = false;
    await start();
    const listener = mocks.safeMemoryMessageListeners[0];
    if (!listener) throw new Error('safe memory listener missing');
    const text = '配信をまたぐ安全コメント';
    listener({
      kind: 'update',
      fingerprint: await mocks.fingerprintText(text),
    });

    const item = append('safe-memory-live-update', text);
    await Promise.resolve();
    await Promise.resolve();

    expect(requests).toHaveLength(0);
    expect(item).toHaveAttribute('data-chatsanity-action', 'allow');
  });
  it('0点のルール未一致を抽選で監査し同文はキャッシュから再利用する', async () => {
    settings.debugMode = true;
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const first = append('audit-first', 'さっさと進んだら？');
    await start();
    expect(first).toHaveClass('chatsanity-pending');

    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(1);
    resolveRequest(0, 0.95);
    await vi.advanceTimersByTimeAsync(0);
    expect(first).toHaveClass('chatsanity-hidden');
    expect(mocks.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'debug:add',
        entry: expect.objectContaining({
          source: 'local-ai',
          aiProvider: 'lm-studio',
          aiReason: 'zero-score-audit',
          reasons: expect.arrayContaining(['Zero-score Audit', '急かす表現']),
        }),
      }),
    );

    const second = append('audit-second', 'さっさと進んだら？');
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toHaveLength(1);
    expect(second).toHaveClass('chatsanity-hidden');
  });

  it('監査抽選から外れた0点コメントは待機表示せず許可する', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const item = append('audit-skip', 'さっさと進んだら？');
    await start();
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(0);
    expect(item).not.toHaveClass('chatsanity-pending', 'chatsanity-hidden');
  });

  it('全件AIチェックでは抽選から外れる0点のルール未一致も監査する', async () => {
    settings.lmStudio.zeroScoreAudit.checkAllUnmatched = true;
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    const item = append('audit-all', '未知の本文です');
    await start();

    expect(item).toHaveClass('chatsanity-pending');
    await vi.advanceTimersByTimeAsync(500);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.request.items).toEqual([
      expect.objectContaining({ text: '未知の本文です' }),
    ]);
  });

  it('許可語句に一致した0点コメントは監査しない', async () => {
    settings.allowedWords = ['さっさと進んだら？'];
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const item = append('audit-safe', 'さっさと進んだら？');
    await start();
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(0);
    expect(item).not.toHaveClass('chatsanity-pending', 'chatsanity-hidden');
  });
  it('監査通信の失敗はルール表示へ戻し30秒間再試行しない', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const first = append('audit-failure', 'さっさと進んだら？');
    await start();
    await vi.advanceTimersByTimeAsync(200);
    requests[0]?.resolve({ ok: false, error: 'offline' });
    await vi.advanceTimersByTimeAsync(0);
    expect(first).not.toHaveClass('chatsanity-pending', 'chatsanity-hidden');

    const second = append('audit-cooldown', 'いい加減気づいて');
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toHaveLength(1);
    expect(second).not.toHaveClass('chatsanity-pending', 'chatsanity-hidden');
  });
  it('AI無効化後に遅い応答が届いてもルール表示を維持する', async () => {
    const item = append('youtube-id');
    await start();
    await vi.advanceTimersByTimeAsync(200);
    const next = structuredClone(settings);
    next.lmStudio.enabled = false;
    changeSettings(next);
    resolveRequest(0, 0.95);
    await vi.advanceTimersByTimeAsync(500);
    expect(item).not.toHaveClass('chatsanity-hidden', 'chatsanity-pending');
    expect(requests).toHaveLength(1);
  });
});
