import { useEffect, useId, useRef, type ReactNode } from 'react';

export function Sheet({
  title,
  closeLabel = 'Done',
  onClose,
  children,
}: {
  title: string;
  closeLabel?: string;
  onClose(): void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    // Removing a dialog does not return focus by itself.
    return () => {
      if (opener instanceof HTMLElement) queueMicrotask(() => opener.focus());
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={heading}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="sheet-body">
        <header>
          <h2 id={heading}>{title}</h2>
          <button type="button" className="text-button" onClick={onClose}>
            {closeLabel}
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Options({
  items,
  selected,
  onPick,
}: {
  items: readonly { code: string; label: string }[];
  selected: string | null;
  onPick(code: string): void;
}) {
  return (
    <ul className="options">
      {items.map((item) => (
        <li key={item.code}>
          <button type="button" aria-pressed={item.code === selected} onClick={() => onPick(item.code)}>
            <span>{item.label}</span>
            {item.code === selected && <span aria-hidden="true">●</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
