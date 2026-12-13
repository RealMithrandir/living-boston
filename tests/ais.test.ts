import { describe, expect, it } from 'vitest';
import { Fleet } from '../server/src/adapters/sea/_ais.ts';

/** A stand-in for the adapter context: only the cache is used by Fleet's constructor and learn. */
const ctx = (cached: unknown = undefined) => ({ cacheGet: (k: string) => (k === 'static' ? cached : undefined), cacheSet: () => {} }) as any;

describe('AIS ship sizes', () => {
  it('drops the 511 m ceiling and other impossible sizes', () => {
    const f = new Fleet('test', ctx());
    f.learn('366000001', { name: 'TUG', length: 511, beam: 126 });
    expect(f.statics.get('366000001')?.length).toBeUndefined();
    expect(f.statics.get('366000001')?.beam).toBeUndefined();
    expect(f.statics.get('366000001')?.name).toBe('TUG');
  });
  it('keeps real sizes, the largest ships included', () => {
    const f = new Fleet('test', ctx());
    f.learn('477000001', { length: 400, beam: 61 });
    expect(f.statics.get('477000001')).toMatchObject({ length: 400, beam: 61 });
  });
  it('cleans sizes already in the saved cache', () => {
    const f = new Fleet('test', ctx([['366000002', { name: 'BOAT', length: 511, t: 1 }]]));
    expect(f.statics.get('366000002')?.length).toBeUndefined();
    expect(f.statics.get('366000002')?.name).toBe('BOAT');
  });
});