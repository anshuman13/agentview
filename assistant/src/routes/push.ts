import path from 'node:path';
import { registerPush, removePush } from '../../../shared/node/ntfy.js';
import { setPushFile } from '../../../shared/node/pushTarget.js';
import { ASSISTANT_DIR } from '../config.js';
import { HUB_URL } from '../slack/slack.js';
import { fail, readJson, send, type Routes } from './http.js';

setPushFile(path.join(ASSISTANT_DIR, 'push.json'));

const MAX_BODY = 10_000;

// The answer has Mordin's own address, so the phone reaches it with the laptop off.
export const pushRoutes: Routes = {
  'POST /push': async ({ req, res }) => {
    try {
      const { status, body } = await registerPush(await readJson(req, MAX_BODY), new URL(HUB_URL).origin);
      send(res, status, { ...body, hub: HUB_URL });
    } catch (err) {
      fail(res, err);
    }
  },
  'POST /push/remove': async ({ req, res }) => {
    try {
      send(res, 200, await removePush(await readJson(req, MAX_BODY)));
    } catch (err) {
      fail(res, err);
    }
  },
};
