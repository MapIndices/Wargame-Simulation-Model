import { useEffect, useRef, useState } from 'react';
import { BASE_COLOR_PALETTE } from '../engine/scenarioEditor.js';
import './ColorSwatchPopover.css';

export default function ColorSwatchPopover({
  color = '#007aff',
  onChange,
  disabled = false,
  label = 'Pick base color',
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const handleClickOutside = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleSelect = (nextColor) => {
    if (disabled) return;
    onChange?.(nextColor);
    setOpen(false);
  };

  return (
    <div className="color-swatch" ref={rootRef}>
      <button
        type="button"
        className="color-swatch__trigger"
        style={{ backgroundColor: color }}
        disabled={disabled}
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen((v) => !v);
        }}
      />

      {open && !disabled && (
        <div
          className="color-swatch__popover"
          role="dialog"
          aria-label="Color palette"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="color-swatch__grid">
            {BASE_COLOR_PALETTE.map((hex) => {
              const active = hex.toLowerCase() === String(color).toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  className={`color-swatch__dot${active ? ' is-active' : ''}`}
                  style={{ backgroundColor: hex }}
                  aria-label={`Select color ${hex}`}
                  onClick={() => handleSelect(hex)}
                />
              );
            })}
          </div>
          <label className="color-swatch__custom">
            <span>Custom</span>
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#007aff'}
              onChange={(e) => onChange?.(e.target.value)}
            />
          </label>
        </div>
      )}
    </div>
  );
}
