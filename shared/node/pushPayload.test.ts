import { expect, it } from 'bun:test';
import cases from '../fixtures/push-payload.json';
import { each } from '../testEach.js';
import { pushPayload } from './pushPayload.js';
import { MAX_CONTENT } from './webPush.js';

const ORIGIN = 'http://100.64.0.1:7777';

each('push-payload.json', cases, ({ push, payload, fillCommand }) => {
  const extra = fillCommand
    ? { ...push.extra, request: { ...push.extra.request, input: { command: 'x'.repeat(fillCommand) } } }
    : push.extra;
  expect(JSON.parse(pushPayload({ ...push, extra }, ORIGIN, 1000).toString())).toEqual(payload);
});

it('shortens a long text between characters and keeps the title, target and actions', () => {
  const target = { type: 'chat', id: 'c1' } as const;
  const push = {
    title: 'Finished',
    url: '',
    actions: 'view, Open, https://example.com',
    extra: { kind: 'finished' as const, target },
  };
  const out = pushPayload({ ...push, text: '😀"'.repeat(3000) }, ORIGIN, 1000);
  expect(out.length).toBeLessThanOrEqual(MAX_CONTENT);
  expect(out.length).toBeGreaterThan(MAX_CONTENT - 10);
  const p = JSON.parse(out.toString());
  expect(p).toMatchObject({ title: 'Finished', target, actions: [{ label: 'Open' }] });
  expect(p.text).toMatch(/^(😀")+😀?…$/u);
});
