import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Runner } from '../server/src/core/runtime.ts';
import { Store } from '../server/src/core/store.ts';
import { HttpError } from '../server/src/core/adapter.ts';

// After a restart one dropped connection left the radar blank for over two minutes. It is asked again soon, once; a source that
// says no, or stays away, is still left alone for longer and longer.
const down = () => new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) });
describe('asking a source again', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}); }); afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const run = async (fail: (n: number) => unknown, seconds: number) => { const at: number[] = [], t0 = Date.now(); const r = new Runner({ id: 'x', intervalMs: 300e3, poll: async () => { at.push(Math.round((Date.now() - t0) / 1000)); const e = fail(at.length); if (e) throw e; } } as any, new Store(), null, {}); r.start(); await vi.advanceTimersByTimeAsync(seconds * 1000); r.stop(); return { at, health: r.health }; };
  it('comes back within seconds from one dropped connection', async () => { const { at, health } = await run((n) => n === 1 && down(), 30); expect(at).toHaveLength(2); expect(at[1]).toBeGreaterThanOrEqual(12); expect(health.state).toBe('ok'); });
  it('does so once: a source that stays away is not pressed', async () => { const { at } = await run(down, 200); expect(at).toHaveLength(2); });
  it('gives a source that answered with an error the full wait', async () => { const { at } = await run(() => new HttpError(503, 'https://x.example/'), 90); expect(at).toHaveLength(1); });
});
