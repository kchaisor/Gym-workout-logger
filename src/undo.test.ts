import { describe, expect, it, vi } from 'vitest';
import { createApi } from './api';
import { startTestApp } from './server/__tests__/helpers';
import { createRemover, type Notice } from './undo';

function setup() {
  const notices: Notice[] = [];
  const changed = vi.fn();
  return { notices, changed, remove: createRemover((notice) => notices.push(notice), changed) };
}

describe('delete with undo', () => {
  it('deletes a set on the server and Undo puts the same one back', async () => {
    const app = await startTestApp();
    try {
      const api = createApi(app.url);
      const { id } = await api.startWorkout(null);
      const values = { weight_kg: 60, reps: 5, rpe: null, notes: null };
      const set = await api.addSet(id, { exercise_name: 'Row', ...values });
      const { notices, changed, remove } = setup();

      const gone = await remove({
        message: 'Set 1 deleted',
        remove: () => api.deleteSet(set.id),
        restore: () => api.restoreSet(set.id),
      });
      expect(gone).toBe(true);
      expect(notices).toEqual([{ message: 'Set 1 deleted', undo: expect.any(Function) }]);
      expect((await api.workout(id)).sets).toEqual([]);

      await notices[0].undo?.();
      expect((await api.workout(id)).sets.map((item) => item.id)).toEqual([set.id]);
      expect(changed).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it('offers no undo when the delete failed, but still reloads', async () => {
    const { notices, changed, remove } = setup();
    const gone = await remove({
      message: 'Set 1 deleted',
      remove: () => Promise.reject(new Error('No answer')),
      restore: vi.fn(),
    });
    expect(gone).toBe(false);
    expect(notices).toEqual([{ message: 'Not deleted. No answer' }]);
    expect(changed).toHaveBeenCalledOnce();
  });

  it('keeps Undo available when restoring failed', async () => {
    const restore = vi.fn().mockRejectedValueOnce(new Error('No answer')).mockResolvedValue(null);
    const { notices, remove } = setup();
    await remove({ message: 'Push deleted', remove: () => Promise.resolve(), restore });

    await notices[0].undo?.();
    expect(notices[1]).toEqual({
      message: 'Not restored. No answer',
      undo: expect.any(Function),
    });
    await notices[1].undo?.();
    expect(restore).toHaveBeenCalledTimes(2);
    expect(notices).toHaveLength(2);
  });
});
