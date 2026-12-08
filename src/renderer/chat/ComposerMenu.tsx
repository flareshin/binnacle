import { tip } from '../components/Tooltip.tsx';

export interface ComposerMenuOption {
  key: string;
  label: string;
  detail: string;
  insert: string;
}

interface ComposerMenuProps {
  id: string;
  label: string;
  options: readonly ComposerMenuOption[];
  activeIndex: number;
  note: string | null;
  onPick: (option: ComposerMenuOption) => void;
}

export function composerOptionTip(option: Pick<ComposerMenuOption, 'label' | 'detail'>): string {
  return option.detail === '' ? option.label : `${option.label}\n${option.detail}`;
}

export function composerOptionId(menuId: string, index: number): string {
  return `${menuId}-option-${index}`;
}

export function ComposerMenu({ id, label, options, activeIndex, note, onPick }: ComposerMenuProps) {
  return (
    <div className="composer-menu">
      <ul id={id} role="listbox" aria-label={label} className="composer-menu-list">
        {options.map((option, index) => (
          <li
            key={option.key}
            id={composerOptionId(id, index)}
            role="option"
            aria-selected={index === activeIndex}
            className="composer-menu-option"
            {...tip(composerOptionTip(option))}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(option);
            }}
          >
            <span className="composer-menu-label">{option.label}</span>
            {option.detail !== '' && <span className="composer-menu-detail">{option.detail}</span>}
          </li>
        ))}
      </ul>
      {note !== null && <p className="composer-menu-note">{note}</p>}
    </div>
  );
}
