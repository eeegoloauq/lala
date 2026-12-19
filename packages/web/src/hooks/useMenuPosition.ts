import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

const MARGIN = 8;

/**
 * Places a fixed menu at a point (a tap or right-click), moving it to the other side of
 * the point when it would leave the window, and keeps it inside as its size changes
 * (a submenu opening, an error line appearing). Menus stay next to what opened them
 * instead of jumping to the screen edge.
 */
export function useMenuPosition(x: number, y: number) {
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState({ left: x, top: y });

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const place = () => {
            const { width, height } = el.getBoundingClientRect();
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const left = x + width + MARGIN <= vw ? x : x - width;
            const top = y + height + MARGIN <= vh ? y : y - height;
            const next = {
                left: Math.max(MARGIN, Math.min(left, vw - width - MARGIN)),
                top: Math.max(MARGIN, Math.min(top, vh - height - MARGIN)),
            };
            setPos(prev => (prev.left === next.left && prev.top === next.top ? prev : next));
        };
        place();
        const observer = new ResizeObserver(place);
        observer.observe(el);
        window.addEventListener('resize', place);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', place);
        };
    }, [x, y]);

    const style: CSSProperties = { position: 'fixed', ...pos };
    return { ref, style };
}
