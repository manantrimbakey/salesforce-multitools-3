import type { RefObject } from 'react';

interface Props {
    /** The pane above, whose height the divider changes. */
    pane: RefObject<HTMLElement | null>;
    onResize: (height: number) => void;
}

const MIN = 48;
const STEP = 24;

/** Drag, or focus and use the up and down arrows. */
export default function Divider({ pane, onResize }: Props) {
    const resize = (height: number) => {
        const room = pane.current?.parentElement?.clientHeight;
        onResize(Math.max(MIN, Math.min(height, room ? room - 60 : height)));
    };
    return (
        <div
            className="stack-divider"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize the call stack"
            tabIndex={0}
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={(event) => {
                if (pane.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
                    resize(event.clientY - pane.current.getBoundingClientRect().top);
                }
            }}
            onKeyDown={(event) => {
                const step = { ArrowDown: STEP, ArrowUp: -STEP }[event.key];
                if (step && pane.current) {
                    resize(pane.current.offsetHeight + step);
                    event.preventDefault();
                    event.stopPropagation();
                }
            }}
        />
    );
}
