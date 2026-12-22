import { messageOf } from './api';

export type Notice = { message: string; undo?: () => Promise<void> };

export type Removal = {
  /** Shown once it is gone, such as "Set deleted". */
  message: string;
  remove: () => Promise<unknown>;
  restore: () => Promise<unknown>;
};

/**
 * Deletes on the server straight away and offers to put it back. `changed` runs after every
 * attempt, even a failed one: with no answer, only the server knows whether it happened.
 */
export function createRemover(show: (notice: Notice) => void, changed: () => void) {
  return async ({ message, remove, restore }: Removal): Promise<boolean> => {
    const undo = async () => {
      try {
        await restore();
      } catch (error) {
        show({ message: `Not restored. ${messageOf(error)}`, undo });
      }
      changed();
    };
    try {
      await remove();
    } catch (error) {
      show({ message: `Not deleted. ${messageOf(error)}` });
      changed();
      return false;
    }
    show({ message, undo });
    changed();
    return true;
  };
}
