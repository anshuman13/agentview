import type { Profile } from '../core/db.js';
import { atLimit, checkAccount, Failure, type AnswerDeps } from './answer.js';

// Runs work on the profile's own account under the rules of an answer, and turns the usage limit into a line to show.
export async function guarded<T>(profile: Profile, verify: AnswerDeps['verify'], work: () => Promise<T>): Promise<T> {
  await checkAccount(profile, verify);
  try {
    return await work();
  } catch (err) {
    throw (err instanceof Failure ? err : atLimit(profile)) ?? err;
  }
}
