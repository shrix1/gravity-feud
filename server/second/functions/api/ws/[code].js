/** A room, asked for over the second server. The game's Worker checks who is asking, as always (server/worker.ts). */
export const onRequestGet = ({ request, env }) => env.GAME.fetch(request);
