/**
 * Runs before every test file.
 *
 * Vitest sends each test's progress from its worker to the main process and gives up on an answer
 * after 60 s. A worker only reads that answer when its event loop gets a turn, which awaiting a
 * synchronous test never gives it. A file of long synchronous tests (heavy recalculations,
 * scripts run with execFileSync) could keep its worker busy for minutes and fail the whole run
 * with "Timeout calling onTaskUpdate" even though every test passed. A short pause after each
 * test lets the worker answer.
 *
 * The real timers are taken here, before any test can replace them with vi.useFakeTimers(), so
 * the pause can never wait on a faked clock.
 */
import { afterEach } from 'vitest';

const realSetTimeout = globalThis.setTimeout;
const realSetImmediate: ((callback: () => void) => unknown) | undefined = globalThis.setImmediate;

afterEach(async () => {
  // A timer turn, then an immediate (which runs after the loop has read incoming messages).
  await new Promise<void>((resolve) => realSetTimeout(resolve, 1));
  if (realSetImmediate) await new Promise<void>((resolve) => realSetImmediate(resolve));
});
