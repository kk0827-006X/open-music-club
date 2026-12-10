import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

export type AccordionGalleryItem = {
  id: number;
  label: string;
  description: string;
  artwork: ReactNode;
  buttonData?: Record<`data-${string}`, string | number>;
};

type Props = {
  items: AccordionGalleryItem[];
  onOpen(id: number, trigger: HTMLButtonElement): void;
};

// 基于 React Bits Accordion Gallery，许可证见同目录 LICENSE.md。
export function AccordionGallery({ items, onOpen }: Props) {
  const [selected, setSelected] = useState(items[0]?.id);
  const selectedIndex = items.findIndex((item) => item.id === selected);
  const active = Math.max(0, selectedIndex);
  const expandRatio = 0.52;
  const grow = items.length > 1 ? (expandRatio * (items.length - 1)) / (1 - expandRatio) : 1;

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    const previous = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    if (!previous && event.key !== 'ArrowRight' && event.key !== 'ArrowDown') return;
    const sibling = previous
      ? event.currentTarget.previousElementSibling
      : event.currentTarget.nextElementSibling;
    if (sibling instanceof HTMLButtonElement) {
      event.preventDefault();
      sibling.focus();
    }
  }

  return (
    <div className="accordion-gallery" role="group" aria-label="回忆卡片画廊">
      {items.map((item, index) => {
        const isActive = index === active;
        const rotation = isActive ? 0 : index < active ? 6 : -6;
        const drift = isActive ? 0 : Math.max(-1.5, Math.min(1.5, active - index)) * 8;
        const style = {
          '--ag-grow': isActive ? grow : 1,
          '--ag-rotation': `${rotation}deg`,
          '--ag-drift': `${drift}px`,
        } as CSSProperties;
        return (
          <button
            {...item.buttonData}
            key={item.id}
            type="button"
            className="ag-panel"
            aria-haspopup="dialog"
            aria-current={isActive ? 'true' : undefined}
            aria-label={item.label}
            aria-description={item.description}
            style={style}
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') setSelected(item.id);
            }}
            onFocus={() => setSelected(item.id)}
            onKeyDown={navigate}
            onClick={(event) => onOpen(item.id, event.currentTarget)}
          >
            <span className="ag-panel__frame" aria-hidden="true">
              <span className="ag-panel__media">{item.artwork}</span>
              <span className="ag-panel__overlay" />
            </span>
            <span className="ag-panel__label" aria-hidden="true">
              <span className="ag-panel__bar" />
              <span className="ag-panel__text">
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
