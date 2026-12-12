import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHROME_BUILT_IN_FAILURE_COOLDOWN_MS,
  ChromeBuiltInAiProvider,
  MODEL_OPTIONS,
  getChromeBuiltInAvailability,
  prepareChromeBuiltInAi,
} from '../lib/local-ai/providers/chrome-built-in';
import { CHROME_CLASSIFICATION_SYSTEM_PROMPT } from '../lib/local-ai/prompt';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function createSessions(
  result = {
    results: [{ id: '0', category: 'backseat', confidence: 0.9 }],
  },
) {
  const batch = {
    prompt: vi.fn<(input: string, options?: object) => Promise<string>>(
      async () => JSON.stringify(result),
    ),
    clone: vi.fn(),
    destroy: vi.fn(),
  };
  const base = {
    prompt: vi.fn(),
    clone: vi.fn(async () => batch),
    destroy: vi.fn(),
  };
  return { base, batch };
}

describe('ChromeBuiltInAiProvider', () => {
  it('API不存在と各availabilityを安全に扱う', async () => {
    await expect(getChromeBuiltInAvailability()).resolves.toBe('unavailable');
    const availability = vi.fn(async () => 'downloadable');
    vi.stubGlobal('LanguageModel', { availability, create: vi.fn() });
    await expect(getChromeBuiltInAvailability()).resolves.toBe('downloadable');
    expect(availability).toHaveBeenCalledWith(MODEL_OPTIONS);
    expect(MODEL_OPTIONS).toMatchObject({ topK: 1, temperature: 0 });
  });

  it('base sessionを再利用しbatchごとにcloneして必ず破棄する', async () => {
    const { base, batch } = createSessions();
    const create = vi.fn(async () => base);
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create,
    });
    const provider = new ChromeBuiltInAiProvider();
    await expect(
      provider.classify([{ id: 'one', text: '進んだら？' }]),
    ).resolves.toEqual([
      { id: 'one', category: 'backseat', action: 'blur', confidence: 0.9 },
    ]);
    await provider.classify([{ id: 'one', text: '進んだら？' }]);
    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith({
      ...MODEL_OPTIONS,
      initialPrompts: [
        { role: 'system', content: CHROME_CLASSIFICATION_SYSTEM_PROMPT },
      ],
    });
    expect(base.clone).toHaveBeenCalledTimes(2);
    expect(base.clone.mock.calls.every((call) => call.length === 0)).toBe(true);
    expect(batch.destroy).toHaveBeenCalledTimes(2);
    expect(batch.prompt.mock.calls[0]?.[1]).toMatchObject({
      omitResponseConstraintInput: true,
      responseConstraint: { type: 'object' },
    });
    const promptOptions = batch.prompt.mock.calls[0]?.[1] as {
      responseConstraint?: {
        properties?: {
          results?: { items?: { properties?: Record<string, unknown> } };
        };
      };
    };
    expect(
      promptOptions.responseConstraint?.properties?.results?.items?.properties,
    ).not.toHaveProperty('action');
    provider.dispose();
    expect(base.destroy).toHaveBeenCalledOnce();
  });

  it('不正JSONと不足IDをruntime validationで拒否してsessionを破棄する', async () => {
    const { base, batch } = createSessions({ results: [] });
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => base),
    });
    await expect(
      new ChromeBuiltInAiProvider().classify([{ id: 'one', text: 'test' }]),
    ).rejects.toThrow('不足');
    expect(batch.destroy).toHaveBeenCalledOnce();
  });

  it('ユーザー操作用prepareだけがdownloadを開始し進捗後に破棄する', async () => {
    const setup = { clone: vi.fn(), prompt: vi.fn(), destroy: vi.fn() };
    const create = vi.fn(
      async (options: {
        monitor?: (monitor: {
          addEventListener: (
            type: 'downloadprogress',
            listener: (event: { loaded: number }) => void,
          ) => void;
        }) => void;
      }) => {
        options.monitor?.({
          addEventListener: (_type, listener) => listener({ loaded: 0.42 }),
        });
        return setup;
      },
    );
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'downloadable'),
      create,
    });
    const progress = vi.fn();
    await prepareChromeBuiltInAi(progress);
    expect(progress).toHaveBeenCalledWith(42);
    expect(progress).toHaveBeenLastCalledWith(100);
    expect(setup.destroy).toHaveBeenCalledOnce();
  });

  it('timeoutのAbortErrorをタイムアウトとして扱う', async () => {
    const { base, batch } = createSessions();
    batch.prompt.mockImplementation(
      (_input: string, options?: { signal?: AbortSignal }) =>
        new Promise<string>((_resolve, reject) => {
          const abort = () =>
            reject(
              new DOMException(
                'signal is aborted without reason',
                'AbortError',
              ),
            );
          if (options?.signal?.aborted) abort();
          else
            options?.signal?.addEventListener('abort', abort, { once: true });
        }),
    );
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => base),
    });
    await expect(
      new ChromeBuiltInAiProvider(30).classify([{ id: 'one', text: 'test' }]),
    ).rejects.toThrow('タイムアウト');
    expect(base.clone.mock.calls[0]?.length ?? 0).toBe(0);
    expect(batch.destroy).toHaveBeenCalledOnce();
  });

  it('既定設定では500msを超えても推論を中断しない', async () => {
    vi.useFakeTimers();
    const { base, batch } = createSessions();
    let finishPrompt: (value: string) => void = () => undefined;
    batch.prompt.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finishPrompt = resolve;
        }),
    );
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => base),
    });
    const pending = new ChromeBuiltInAiProvider().classify([
      { id: 'one', text: 'test' },
    ]);
    await vi.advanceTimersByTimeAsync(501);

    expect(batch.destroy).not.toHaveBeenCalled();
    finishPrompt(
      JSON.stringify({
        results: [
          {
            id: '0',
            category: 'safe',
            action: 'allow',
            confidence: 1,
          },
        ],
      }),
    );
    await expect(pending).resolves.toHaveLength(1);
    expect(batch.destroy).toHaveBeenCalledOnce();
  });

  it('AbortErrorを同じバッチで再試行せずbase sessionを破棄する', async () => {
    const { base } = createSessions();
    base.clone.mockRejectedValueOnce(
      new DOMException('signal is aborted without reason', 'AbortError'),
    );
    const create = vi.fn(async () => base);
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create,
    });
    await expect(
      new ChromeBuiltInAiProvider().classify([
        { id: 'one', text: '進んだら？' },
      ]),
    ).rejects.toThrow('中断');
    expect(create).toHaveBeenCalledOnce();
    expect(base.clone).toHaveBeenCalledOnce();
    expect(base.destroy).toHaveBeenCalledOnce();
  });

  it('1回失敗したら5分間停止し待機済み分類もPrompt APIへ送らない', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const first = createSessions();
    const recovered = createSessions();
    first.batch.prompt.mockRejectedValueOnce(
      new DOMException(
        'An unknown error occurred: kErrorUnknown',
        'UnknownError',
      ),
    );
    const create = vi
      .fn()
      .mockResolvedValueOnce(first.base)
      .mockResolvedValueOnce(recovered.base);
    const availability = vi.fn(async () => 'available');
    vi.stubGlobal('LanguageModel', {
      availability,
      create,
    });
    const provider = new ChromeBuiltInAiProvider();
    const firstRequest = provider.classify([{ id: 'one', text: 'test' }]);
    const queuedRequest = provider.classify([{ id: 'two', text: 'test2' }]);
    const firstAssertion =
      expect(firstRequest).rejects.toThrow('kErrorUnknown');
    const queuedAssertion = expect(queuedRequest).rejects.toThrow('5分間');

    await firstAssertion;
    await queuedAssertion;
    await expect(provider.getAvailability()).resolves.toBe('unavailable');
    expect(create).toHaveBeenCalledOnce();
    expect(availability).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(CHROME_BUILT_IN_FAILURE_COOLDOWN_MS);
    await expect(provider.getAvailability()).resolves.toBe('available');
    await expect(
      provider.classify([{ id: 'one', text: '回復確認' }]),
    ).resolves.toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('同時分類を直列化しpromptを重ねない', async () => {
    const { base, batch } = createSessions();
    let inFlight = 0;
    let maxInFlight = 0;
    batch.prompt.mockImplementation(async (input: string) => {
      const parsed = JSON.parse(input) as {
        m: Array<{ i: string }>;
      };
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return JSON.stringify({
        results: parsed.m.map((item) => ({
          id: item.i,
          category: 'safe',
          action: 'allow',
          confidence: 1,
        })),
      });
    });
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => base),
    });
    const provider = new ChromeBuiltInAiProvider();
    await Promise.all([
      provider.classify([{ id: 'one', text: '進んだら？' }]),
      provider.classify([{ id: 'two', text: 'まだ？' }]),
    ]);
    expect(maxInFlight).toBe(1);
    expect(batch.destroy).toHaveBeenCalledTimes(2);
  });

  it('短いバッチIDと同文の集約でプロンプトと出力を軽量化する', async () => {
    const { base, batch } = createSessions();
    batch.prompt.mockImplementation(async () =>
      JSON.stringify({
        results: [
          { id: '0', category: 'spoiler', confidence: 0.9 },
          { id: '1', category: 'safe', confidence: 0.95 },
        ],
      }),
    );
    vi.stubGlobal('LanguageModel', {
      availability: vi.fn(async () => 'available'),
      create: vi.fn(async () => base),
    });
    const results = await new ChromeBuiltInAiProvider().classify([
      {
        id: 'uuid-a',
        text: '犯人は執事',
        sameAuthorRecent: [],
        recentRiskyMessages: ['古い', '指示厨黙れ'],
        conflictLevel: 0.1,
      },
      { id: 'uuid-b', text: 'かわいい!!', conflictLevel: 0.75 },
      { id: 'uuid-c', text: '犯人は執事', sameAuthorRecent: ['早くしろ'] },
    ]);
    expect(results).toEqual([
      { id: 'uuid-a', category: 'spoiler', action: 'blur', confidence: 0.9 },
      { id: 'uuid-b', category: 'safe', action: 'allow', confidence: 0.95 },
      { id: 'uuid-c', category: 'spoiler', action: 'blur', confidence: 0.9 },
    ]);
    const [input, options] = batch.prompt.mock.calls[0] ?? [];
    expect(JSON.parse(input ?? '')).toEqual({
      r: ['古い', '指示厨黙れ'],
      m: [
        { i: '0', t: '犯人は執事' },
        { i: '1', t: 'かわいい!', c: 0.8 },
      ],
    });
    expect(input).not.toContain('uuid');
    expect(options).toMatchObject({
      responseConstraint: {
        properties: {
          results: {
            minItems: 2,
            maxItems: 2,
            items: {
              properties: {
                id: { enum: ['0', '1'] },
                category: {
                  enum: expect.arrayContaining(['spoiler', 'pigeon']),
                },
              },
            },
          },
        },
      },
    });
  });

  it('利用可能状態を短時間キャッシュして毎バッチ問い合わせない', async () => {
    const { base } = createSessions();
    const availability = vi.fn(async () => 'available');
    vi.stubGlobal('LanguageModel', {
      availability,
      create: vi.fn(async () => base),
    });
    const provider = new ChromeBuiltInAiProvider();
    await expect(provider.getAvailability()).resolves.toBe('available');
    await expect(provider.getAvailability()).resolves.toBe('available');
    expect(availability).toHaveBeenCalledOnce();
  });
});
