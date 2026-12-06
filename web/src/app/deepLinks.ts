import { embedded, presetChat, setUi } from './store';
import { financeLink } from './deepLinkLogic';
import { RESUME_PAGE } from './store/view';
import { readText, saveText } from '../ui/util';

const params = new URLSearchParams(location.search);
const shellParam = params.get('shell');
if (shellParam) saveText('agentview.shell', shellParam);
// Deep links: ?view=github, ?page=deploy, ?page=sketches&slug=<file name>, ?page=finance&view=portfolio|watchlist|personal and/or &symbol=NVDA, ?chat=<live id>, ?session=<saved id> or ?beside=<live id>. Consumed once, then dropped from the URL.
// A reload for a new server boot reopens the page that was on screen.
const resumed = (() => {
  const p = readText(RESUME_PAGE, true);
  saveText(RESUME_PAGE, null, true);
  return p;
})();
export const deepLink = {
  view: params.get('view'),
  page: params.get('page') ?? resumed,
  slug: params.get('slug'),
  chat: params.get('chat'),
  session: params.get('session'),
};
if (deepLink.chat || deepLink.session) presetChat(deepLink.chat, deepLink.session);
if (deepLink.page === 'sketches' && deepLink.slug) setUi({ sketch: deepLink.slug });
const finance = financeLink(params);
if (finance) setUi({ finance });
if (params.get('beside') && !embedded) setUi({ beside: params.get('beside') });
if (params.size) history.replaceState(null, '', location.pathname);
