import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'soft' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'icon' | 'iconSm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Leading icon name from Lume's built-in icon set. */
  icon?: IconName;
  /** Trailing icon name from Lume's built-in icon set. */
  iconRight?: IconName;
  /** Toggle/expanded visual state (drawers, panels, selected options). */
  active?: boolean;
  children?: ReactNode;
}

/**
 * Shared app-chrome button. Styling lives in `src/styles/app-chrome.css`
 * (`.lume-btn*`) so every button across the app shares the same gradients,
 * shadows, hover/active/focus states and disabled treatment.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  active = false,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const sizeClass =
    size === 'sm'
      ? 'lume-btn-sm'
      : size === 'icon'
        ? 'lume-btn-icon'
        : size === 'iconSm'
          ? 'lume-btn-icon lume-btn-sm'
          : '';
  const classes = ['lume-btn', `lume-btn-${variant}`, sizeClass, className]
    .filter(Boolean)
    .join(' ');
  const iconSize = size === 'sm' || size === 'iconSm' ? 14 : 16;
  const hasLabel = children !== undefined && children !== null && children !== '';

  return (
    <button
      type={type}
      data-variant={variant}
      data-active={active ? 'true' : 'false'}
      className={classes}
      {...rest}
    >
      {icon ? <Icon name={icon} size={iconSize} /> : null}
      {hasLabel ? <span className="lume-btn-label">{children}</span> : null}
      {iconRight ? <Icon name={iconRight} size={iconSize} /> : null}
    </button>
  );
}
