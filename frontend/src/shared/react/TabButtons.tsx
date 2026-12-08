import { useRef } from 'react';

export function TabButtons<Value extends string>({
  id,
  label,
  className,
  options,
  selected,
  panelId,
  dataAttribute,
  onSelect,
}: {
  id: string;
  label: string;
  className: string;
  options: readonly (readonly [Value, string])[];
  selected: Value;
  panelId: (value: Value) => string;
  dataAttribute: `data-${string}`;
  onSelect: (value: Value) => void;
}) {
  const buttons = useRef(new Map<Value, HTMLButtonElement>());
  return (
    <div className={className} role="tablist" aria-label={label}>
      {options.map(([value, title], index) => (
        <button
          key={value}
          ref={(button) => {
            if (button) buttons.current.set(value, button);
            else buttons.current.delete(value);
          }}
          type="button"
          role="tab"
          id={`${id}-${value}`}
          aria-controls={panelId(value)}
          aria-selected={selected === value}
          tabIndex={selected === value ? 0 : -1}
          {...{ [dataAttribute]: value }}
          onClick={() => onSelect(value)}
          onKeyDown={(event) => {
            if (
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey
            )
              return;
            const positions: Record<string, number> = {
              ArrowLeft: (index - 1 + options.length) % options.length,
              ArrowRight: (index + 1) % options.length,
              Home: 0,
              End: options.length - 1,
            };
            if (!Object.hasOwn(positions, event.key)) return;
            event.preventDefault();
            const [next] = options[positions[event.key]];
            onSelect(next);
            buttons.current.get(next)?.focus();
          }}
        >
          {title}
        </button>
      ))}
    </div>
  );
}
