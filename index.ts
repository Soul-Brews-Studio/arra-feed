// feed: the activity feed, server side. One route, /api/feed/, GET (list) and POST (append), handler `feed`. Events are lines
// of feed.log in arra's data folder, merged with the events of maw-js. The page is feed.mjs. The caller's session and tenant
// come from ctx.host (plugin.json host.needs: auth, tenant).
import { createFeed } from './fd-handlers.ts';

const h = createFeed();
export const feed = h.feed;
export default () => ({ ok: true });
