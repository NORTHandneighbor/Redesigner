import { useEffect, useRef, type CSSProperties, type TextareaHTMLAttributes } from 'react';

const MAX_HEIGHT = 240;

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
};

/** Multi-line revision note: Enter adds a line, Cmd/Ctrl+Enter submits. */
export function RevisionNoteField({ value, onChange, onSubmit, style, ...props }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 120), MAX_HEIGHT)}px`;
  }, [value]);

  const box: CSSProperties = {
    width: '100%',
    minHeight: 120,
    maxHeight: MAX_HEIGHT,
    resize: 'vertical',
    overflowY: 'auto',
    boxSizing: 'border-box',
    ...style,
  };

  return (
    <textarea
      {...props}
      ref={ref}
      rows={5}
      value={value}
      style={box}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          onSubmit?.();
        }
      }}
    />
  );
}
