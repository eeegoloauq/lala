/**
 * Pictures for the demo build (`npm run build:demo`). People and Radio use bundled 16-bit
 * pixel-art WebPs (same-origin, stripped from regular builds by Vite's `demoOnly` plugin);
 * Dice and Night Drive use matching crisp pixel-grid SVGs.
 */
import bruno from './assets/bruno.webp';
import clara from './assets/clara.webp';
import coverPaperSuns from './assets/cover-paper-suns.webp';
import gameHollowDepths from './assets/game-hollow-depths.webp';
import gameOrbitalFreight from './assets/game-orbital-freight.webp';
import ines from './assets/ines.webp';
import kofi from './assets/kofi.webp';
import lena from './assets/lena.webp';
import mira from './assets/mira.webp';
import pia from './assets/pia.webp';
import radio from './assets/radio.webp';
import sasha from './assets/sasha.webp';
import theo from './assets/theo.webp';
import zoe from './assets/zoe.webp';

const PEOPLE_AVATARS: Record<string, string> = {
    mira,
    theo,
    sasha,
    ines,
    kofi,
    lena,
    pia,
    zoe,
    bruno,
    clara,
};

function svgUrl(size: number, body: string): string {
    return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">${body}</svg>`)}`;
}

// Dice bot: crisp pixel-art wizard robot holding a glowing purple d20 die.
const DICE_AVATAR = svgUrl(
    16,
    '<rect width="16" height="16" fill="#4b3f72"/>' +
    '<rect y="11" width="16" height="5" fill="#3a2f5e"/>' +
    '<rect x="7" y="1" width="2" height="1" fill="#ffd166"/>' +
    '<rect x="6" y="2" width="4" height="1" fill="#7c5ce6"/>' +
    '<rect x="5" y="3" width="6" height="1" fill="#6b4cd4"/>' +
    '<rect x="4" y="4" width="8" height="1" fill="#593bb8"/>' +
    '<rect x="7" y="3" width="1" height="1" fill="#ffd166"/>' +
    '<rect x="3" y="5" width="10" height="7" fill="#231f33"/>' +
    '<rect x="4" y="6" width="8" height="5" fill="#e8e3f5"/>' +
    '<rect x="5" y="7" width="6" height="3" fill="#231f33"/>' +
    '<rect x="6" y="8" width="1" height="1" fill="#c792ea"/>' +
    '<rect x="9" y="8" width="1" height="1" fill="#c792ea"/>' +
    '<rect x="7" y="9" width="2" height="1" fill="#ffd166"/>' +
    '<rect x="5" y="12" width="6" height="4" fill="#c8c0e0"/>' +
    '<rect x="11" y="9" width="4" height="4" fill="#231f33"/>' +
    '<rect x="12" y="10" width="2" height="2" fill="#b388ff"/>' +
    '<rect x="12" y="10" width="1" height="1" fill="#e5d4ff"/>' +
    '<rect x="2" y="8" width="1" height="2" fill="#c8c0e0"/>'
);

// Night Drive cover: crisp pixel-art synthwave sunset over dark water.
export const DEMO_COVER = svgUrl(
    16,
    '<rect width="16" height="4" fill="#2b1b4d"/>' +
    '<rect y="4" width="16" height="3" fill="#4f2c6f"/>' +
    '<rect y="7" width="16" height="2" fill="#8b3d79"/>' +
    '<rect y="9" width="16" height="1" fill="#d95f76"/>' +
    '<rect y="10" width="16" height="6" fill="#18223d"/>' +
    '<rect x="6" y="6" width="4" height="1" fill="#ffcf70"/>' +
    '<rect x="5" y="7" width="6" height="2" fill="#ff9f68"/>' +
    '<rect x="6" y="9" width="4" height="1" fill="#ff6f7d"/>' +
    '<rect x="2" y="2" width="1" height="1" fill="#fff2cc"/>' +
    '<rect x="12" y="1" width="1" height="1" fill="#fff2cc"/>' +
    '<rect x="13" y="3" width="1" height="1" fill="#ffe599"/>' +
    '<rect x="6" y="11" width="4" height="1" fill="#ff8fa3"/>' +
    '<rect x="5" y="13" width="6" height="1" fill="#d95f76"/>' +
    '<rect x="7" y="14" width="2" height="1" fill="#ffcf70"/>' +
    '<rect x="0" y="9" width="4" height="2" fill="#14182b"/>' +
    '<rect x="12" y="8" width="4" height="3" fill="#14182b"/>' +
    '<rect x="1" y="12" width="2" height="1" fill="#ffbe55"/>' +
    '<rect x="1" y="13" width="3" height="1" fill="#ff9f68" opacity="0.6"/>'
);

export const DEMO_COVER_2 = coverPaperSuns;
export const DEMO_GAME = gameHollowDepths;
export const DEMO_GAME_2 = gameOrbitalFreight;

export function demoAvatar(identity: string): string | undefined {
    // Lala posts the release notes in #announcements, under the app's own icon.
    if (identity === 'bot-lala') return `${import.meta.env.BASE_URL}icons/icon-maskable.svg`;
    if (identity === 'bot-radio') return radio;
    if (identity === 'bot-dice') return DICE_AVATAR;
    const name = /^demo-([a-z]+)-/.exec(identity)?.[1];
    return name ? PEOPLE_AVATARS[name] : undefined;
}
