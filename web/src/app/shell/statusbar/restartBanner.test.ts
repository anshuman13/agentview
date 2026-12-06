import { describe, expect, it } from 'bun:test';
import { restartText } from './restartBanner';

describe('restartText', () => {
  it('lists the chats a restart waits on', () => {
    expect(restartText([{ id: 'a', title: 'Spec', why: 'turn running' }], 0)).toBe(
      'Restart waits for 1 chat: Spec (turn running)',
    );
    expect(
      restartText(
        [
          { id: 'a', title: 'Spec', why: 'build task running' },
          { id: 'b', title: 'Fix', why: 'waiting for approval' },
        ],
        0,
      ),
    ).toBe('Restart waits for 2 chats: Spec (build task running), Fix (waiting for approval)');
  });

  it('says restarting when nothing is busy', () => {
    expect(restartText([], 3)).toBe('Restarting AgentView');
  });

  it('falls back to the busy count without a list', () => {
    expect(restartText(undefined, 2)).toBe('Restarting AgentView when 2 chats finish');
    expect(restartText(undefined, 0)).toBe('Restarting AgentView when the agent finishes');
  });
});
