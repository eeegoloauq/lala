import { useRef, useState, type DragEvent } from 'react';

interface FileDropHandlers {
    dragging: boolean;
    onDragEnter: (e: DragEvent) => void;
    onDragOver: (e: DragEvent) => void;
    onDragLeave: (e: DragEvent) => void;
    onDrop: (e: DragEvent) => void;
}

/**
 * Tracks file drag-and-drop over a chat container without flickering as the cursor
 * crosses child elements. Disabled when `onDropFiles` is undefined.
 */
export function useFileDrop(onDropFiles?: (files: FileList) => void): FileDropHandlers {
    const [dragging, setDragging] = useState(false);
    const depth = useRef(0);
    const accepts = (e: DragEvent) => !!onDropFiles && e.dataTransfer.types.includes('Files');

    return {
        dragging,
        onDragEnter(e) {
            if (!accepts(e)) return;
            e.preventDefault();
            depth.current += 1;
            setDragging(true);
        },
        onDragOver(e) {
            if (accepts(e)) e.preventDefault();
        },
        onDragLeave(e) {
            if (!accepts(e)) return;
            e.preventDefault();
            depth.current = Math.max(0, depth.current - 1);
            if (depth.current === 0) setDragging(false);
        },
        onDrop(e) {
            if (!onDropFiles) return;
            e.preventDefault();
            depth.current = 0;
            setDragging(false);
            if (e.dataTransfer.files.length) onDropFiles(e.dataTransfer.files);
        },
    };
}
