import { ButtonComponent } from 'obsidian';

export interface ModalButtonAction {
    id: string;
    label: string;
    onClick: () => void;
    cta?: boolean;
    warning?: boolean;
    disabled?: boolean;
}

export interface ModalButtonRowOptions {
    left?: ModalButtonAction[];
    right: ModalButtonAction[];
    renderLeft?: (container: HTMLElement) => void;
}

export function createModalButtonRow(
    container: HTMLElement,
    options: ModalButtonRowOptions,
): Map<string, ButtonComponent> {
    container.addClass('note-tree-modal-button-row');

    const buttons = new Map<string, ButtonComponent>();
    const left = container.createDiv({
        cls: 'note-tree-modal-button-group is-left',
    });
    options.renderLeft?.(left);
    addButtons(left, options.left ?? [], buttons);

    container.createDiv({ cls: 'note-tree-modal-button-spacer' });

    const right = container.createDiv({
        cls: 'note-tree-modal-button-group is-right',
    });
    addButtons(right, options.right, buttons);
    return buttons;
}

function addButtons(
    container: HTMLElement,
    actions: ModalButtonAction[],
    buttons: Map<string, ButtonComponent>,
) {
    for (const action of actions) {
        const button = new ButtonComponent(container).setButtonText(
            action.label,
        );
        if (action.cta) button.setCta();
        if (action.warning) button.setWarning();
        if (action.disabled) button.setDisabled(true);
        button.onClick(action.onClick);
        buttons.set(action.id, button);
    }
}
