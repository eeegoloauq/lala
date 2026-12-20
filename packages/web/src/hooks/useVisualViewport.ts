import { useEffect } from 'react';

/**
 * Keeps the root layout sized and aligned to the visual viewport when a mobile virtual
 * keyboard opens (especially on iOS Safari, which ignores `interactive-widget=resizes-content`),
 * so pinned chat headers and close buttons stay visible above the keyboard.
 */
export function useVisualViewport(): void {
    useEffect(() => {
        const vv = window.visualViewport;
        if (!vv) return;
        const root = document.documentElement;
        const update = () => {
            const keyboardOpen = window.innerHeight - vv.height > 80;
            if (keyboardOpen) {
                root.style.setProperty('--app-height', `${Math.round(vv.height)}px`);
                root.style.setProperty('--app-offset-top', `${Math.round(vv.offsetTop)}px`);
            } else {
                root.style.removeProperty('--app-height');
                root.style.removeProperty('--app-offset-top');
            }
        };
        vv.addEventListener('resize', update);
        vv.addEventListener('scroll', update);
        update();
        return () => {
            vv.removeEventListener('resize', update);
            vv.removeEventListener('scroll', update);
            root.style.removeProperty('--app-height');
            root.style.removeProperty('--app-offset-top');
        };
    }, []);
}
