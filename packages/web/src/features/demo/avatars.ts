/**
 * Pictures for the demo build (`npm run build:demo`). Stripped from regular builds by Vite's
 * `demoOnly` plugin.
 */
import bruno from './assets/bruno.webp';
import gameHollowDepths from './assets/game-hollow-depths.webp';
import gameOrbitalFreight from './assets/game-orbital-freight.webp';
import kofi from './assets/kofi.webp';
import radio from './assets/radio.webp';
import sasha from './assets/sasha.webp';
import zoe from './assets/zoe.webp';

const PEOPLE_AVATARS: Record<string, string> = { sasha, zoe, kofi, bruno };

const DICE_AVATAR = `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">' +
    '<rect width="16" height="16" fill="#4b3f72"/>' +
    '<rect y="11" width="16" height="5" fill="#3a2f5e"/>' +
    '<rect x="7" y="1" width="2" height="1" fill="#ffd166"/>' +
    '<rect x="6" y="2" width="4" height="1" fill="#7c5ce6"/>' +
    '<rect x="5" y="3" width="6" height="1" fill="#6b4cd4"/>' +
    '<rect x="4" y="4" width="8" height="1" fill="#593bb8"/>' +
    '<rect x="3" y="5" width="10" height="7" fill="#231f33"/>' +
    '<rect x="4" y="6" width="8" height="5" fill="#e8e3f5"/>' +
    '<rect x="5" y="7" width="6" height="3" fill="#231f33"/>' +
    '<rect x="6" y="8" width="1" height="1" fill="#c792ea"/>' +
    '<rect x="9" y="8" width="1" height="1" fill="#c792ea"/>' +
    '<rect x="5" y="12" width="6" height="4" fill="#c8c0e0"/>' +
    '<rect x="11" y="9" width="4" height="4" fill="#231f33"/>' +
    '<rect x="12" y="10" width="2" height="2" fill="#b388ff"/>' +
    '</svg>'
)}`;

export const DEMO_GAME = gameHollowDepths;
export const DEMO_GAME_2 = gameOrbitalFreight;

export function demoAvatar(identity: string): string | undefined {
    if (identity === 'bot-lala') return `${import.meta.env.BASE_URL}icons/icon-maskable.svg`;
    if (identity === 'bot-radio') return radio;
    if (identity === 'bot-dice') return DICE_AVATAR;
    const name = /^demo-([a-z]+)-/.exec(identity)?.[1];
    return name ? PEOPLE_AVATARS[name] : undefined;
}
