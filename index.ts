// feed: the activity feed, server side. One route, /api/feed/, GET (list) and POST (append), handler `feed`. Events are lines
// of feed.log in arra's data folder, merged with the events of maw-js. The page is feed.mjs.
import { createFeed } from './fd-handlers.ts';

const h = createFeed();
export const feed = h.feed;
export default () => ({ ok: true });
