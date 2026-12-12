import type { LmClassificationItem, LmClassificationResult } from '../../types';
import { normalizeText } from '../../filter/normalize';
import {
  CHROME_CLASSIFICATION_SYSTEM_PROMPT,
  CHROME_TEXT_LIMIT,
  createChromeClassificationInput,
  createChromeClassificationSchema,
} from '../prompt';
import type { LocalAiAvailability, LocalAiProvider } from '../types';
import { CHROME_BUILT_IN_MAX_BATCH_SIZE } from '../load-policy';
import { validateResults } from '../validation';

interface LanguageModelSessionLike {
  clone(options?: { signal?: AbortSignal }): Promise<LanguageModelSessionLike>;
  prompt(
    input: string,
    options?: {
      responseConstraint?: object;
      omitResponseConstraintInput?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<string>;
  destroy(): void;
}

interface LanguageModelApiLike {
  availability(options: typeof MODEL_OPTIONS): Promise<string>;
  create(
    options: typeof MODEL_OPTIONS & {
      initialPrompts?: Array<{ role: 'system'; content: string }>;
      signal?: AbortSignal;
      monitor?: (monitor: {
        addEventListener(
          type: 'downloadprogress',
          listener: (event: { loaded: number; total?: number }) => void,
        ): void;
      }) => void;
    },
  ): Promise<LanguageModelSessionLike>;
}

export const CHROME_BUILT_IN_INFERENCE_TIMEOUT_MS = 10_000;
export const CHROME_BUILT_IN_FAILURE_COOLDOWN_MS = 5 * 60_000;
/** `LanguageModel.availability()` is not free; a ready model stays ready. */
export const CHROME_BUILT_IN_AVAILABILITY_CACHE_MS = 30_000;
export const MODEL_OPTIONS = {
  topK: 1,
  temperature: 0,
  expectedInputs: [{ type: 'text', languages: ['en', 'ja'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
} as const;

function languageModelApi(): LanguageModelApiLike | undefined {
  return (
    globalThis as typeof globalThis & { LanguageModel?: LanguageModelApiLike }
  ).LanguageModel;
}

export async function getChromeBuiltInAvailability(): Promise<LocalAiAvailability> {
  const api = languageModelApi();
  if (!api) return 'unavailable';
  try {
    const availability = await api.availability(MODEL_OPTIONS);
    if (availability === 'available' || availability === 'readily')
      return 'available';
    if (availability === 'downloadable' || availability === 'after-download')
      return 'downloadable';
    if (availability === 'downloading') return 'downloading';
    if (availability === 'unavailable') return 'unavailable';
    return 'error';
  } catch {
    return 'error';
  }
}

export async function prepareChromeBuiltInAi(
  onProgress?: (progress: number) => void,
): Promise<void> {
  const api = languageModelApi();
  if (!api) throw new Error('このChromeでは内蔵AIを利用できません。');
  const availability = await getChromeBuiltInAvailability();
  if (availability === 'unavailable' || availability === 'error') {
    throw new Error('この端末ではChrome内蔵AIを準備できません。');
  }
  const session = await api.create({
    ...MODEL_OPTIONS,
    initialPrompts: [
      { role: 'system', content: CHROME_CLASSIFICATION_SYSTEM_PROMPT },
    ],
    monitor(monitor) {
      monitor.addEventListener('downloadprogress', (event) => {
        const ratio =
          event.total && event.total > 0
            ? event.loaded / event.total
            : event.loaded;
        onProgress?.(Math.round(Math.min(1, Math.max(0, ratio)) * 100));
      });
    },
  });
  session.destroy();
  onProgress?.(100);
}

const TIMEOUT_MESSAGE = 'Chrome内蔵AIの応答がタイムアウトしました。';
const ABORTED_MESSAGE = 'Chrome内蔵AIの実行が中断されました。';
const COOLDOWN_MESSAGE =
  'Chrome内蔵AIで異常が発生したため、5分間ルール判定を使用します。';

export class ChromeBuiltInAiProvider implements LocalAiProvider {
  readonly id = 'chrome-built-in' as const;
  readonly maxBatchSize = CHROME_BUILT_IN_MAX_BATCH_SIZE;
  private baseSession: LanguageModelSessionLike | undefined;
  private baseSessionPromise: Promise<LanguageModelSessionLike> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private suspendedUntil = 0;
  private availableUntil = 0;

  constructor(
    private readonly timeoutMs = CHROME_BUILT_IN_INFERENCE_TIMEOUT_MS,
  ) {}

  async getAvailability(): Promise<LocalAiAvailability> {
    if (this.isSuspended()) return 'unavailable';
    if (this.availableUntil > Date.now()) return 'available';
    const availability = await getChromeBuiltInAvailability();
    this.availableUntil =
      availability === 'available'
        ? Date.now() + CHROME_BUILT_IN_AVAILABILITY_CACHE_MS
        : 0;
    return availability;
  }

  async classify(
    items: LmClassificationItem[],
    options?: { signal?: AbortSignal },
  ): Promise<LmClassificationResult[]> {
    if (items.length === 0 || items.length > this.maxBatchSize) {
      throw new Error(
        `Chrome内蔵AIの分類バッチは1〜${this.maxBatchSize}件です。`,
      );
    }
    return this.enqueue(() => this.classifyExclusive(items, options));
  }

  dispose(): void {
    this.resetBaseSession();
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work, work);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async classifyExclusive(
    items: LmClassificationItem[],
    options?: { signal?: AbortSignal },
  ): Promise<LmClassificationResult[]> {
    if (this.isSuspended()) throw new Error(COOLDOWN_MESSAGE);
    const { signal, cleanup } = timeoutSignal(this.timeoutMs, options?.signal);
    try {
      return await this.classifyWithSession(items, signal);
    } catch (error) {
      if (!options?.signal?.aborted) {
        this.suspendedUntil = Date.now() + CHROME_BUILT_IN_FAILURE_COOLDOWN_MS;
        this.availableUntil = 0;
        this.resetBaseSession();
      }
      throw toChromeAiError(error, signal.aborted && !options?.signal?.aborted);
    } finally {
      cleanup();
    }
  }

  private async classifyWithSession(
    items: LmClassificationItem[],
    signal: AbortSignal,
  ): Promise<LmClassificationResult[]> {
    // Identical texts in one burst are classified once, and every unique text
    // gets a one-character batch ID that the model echoes instead of a UUID.
    const slots = new Map<string, string>();
    const wireItems: LmClassificationItem[] = [];
    const slotOf = items.map((item) => {
      const key = normalizeText(item.text).slice(0, CHROME_TEXT_LIMIT);
      const existing = slots.get(key);
      if (existing !== undefined) return existing;
      const slot = String(wireItems.length);
      slots.set(key, slot);
      wireItems.push({ ...item, id: slot });
      return slot;
    });
    let session: LanguageModelSessionLike | undefined;
    try {
      throwIfAborted(signal);
      const base = await this.ensureBaseSession();
      throwIfAborted(signal);
      // clone({ signal }) は abort で session ごと destroy され、
      // Prompt API が "signal is aborted without reason" を返す。
      session = await base.clone();
      throwIfAborted(signal);
      const raw = await session.prompt(
        createChromeClassificationInput(wireItems),
        {
          responseConstraint: createChromeClassificationSchema(
            wireItems.length,
          ),
          omitResponseConstraintInput: true,
          signal,
        },
      );
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error('Chrome内蔵AIの応答JSONを解析できません。');
      }
      if (!parsed || typeof parsed !== 'object' || !('results' in parsed)) {
        throw new Error('Chrome内蔵AIの応答形式が不正です。');
      }
      const bySlot = new Map(
        validateResults(
          (parsed as { results: unknown }).results,
          wireItems,
          'Chrome内蔵AI',
        ).map((result) => [result.id, result]),
      );
      return items.map((item, index) => {
        const result = bySlot.get(slotOf[index] ?? '');
        if (!result)
          throw new Error('Chrome内蔵AIの分類結果が不足しています。');
        return { ...result, id: item.id };
      });
    } finally {
      session?.destroy();
    }
  }

  private resetBaseSession(): void {
    this.baseSession?.destroy();
    this.baseSession = undefined;
    const pending = this.baseSessionPromise;
    this.baseSessionPromise = undefined;
    if (pending)
      void pending.then(
        (session) => session.destroy(),
        () => undefined,
      );
  }

  private isSuspended(): boolean {
    return this.suspendedUntil > Date.now();
  }

  private async ensureBaseSession(): Promise<LanguageModelSessionLike> {
    if (this.baseSession) return this.baseSession;
    if (this.baseSessionPromise) return this.baseSessionPromise;
    const api = languageModelApi();
    if (!api) throw new Error('Chrome内蔵AI APIが見つかりません。');
    this.baseSessionPromise = api.create({
      ...MODEL_OPTIONS,
      initialPrompts: [
        { role: 'system', content: CHROME_CLASSIFICATION_SYSTEM_PROMPT },
      ],
    });
    try {
      this.baseSession = await this.baseSessionPromise;
      return this.baseSession;
    } finally {
      this.baseSessionPromise = undefined;
    }
  }
}

function timeoutSignal(timeoutMs: number, external?: AbortSignal) {
  const controller = new AbortController();
  const timeoutReason = new Error(TIMEOUT_MESSAGE);
  const abort = () => controller.abort(external?.reason);
  if (external?.aborted) abort();
  else external?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(timeoutReason), timeoutMs);
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      external?.removeEventListener('abort', abort);
    },
  };
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  throw new Error(TIMEOUT_MESSAGE);
}

function toChromeAiError(error: unknown, timedOut: boolean): Error {
  if (timedOut) return new Error(TIMEOUT_MESSAGE);
  if (isRetryableSessionError(error)) return new Error(ABORTED_MESSAGE);
  if (error instanceof DOMException) return new Error(error.message);
  return error instanceof Error
    ? error
    : new Error('Chrome内蔵AIの分類に失敗しました。');
}

function isRetryableSessionError(error: unknown): boolean {
  if (
    error instanceof DOMException &&
    (error.name === 'AbortError' || error.name === 'InvalidStateError')
  ) {
    return true;
  }
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError' || error.name === 'InvalidStateError') {
    return true;
  }
  return /signal is aborted without reason|The request was cancelled|The request has been aborted|session has been destroyed/i.test(
    error.message,
  );
}
