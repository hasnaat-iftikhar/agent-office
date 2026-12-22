type Child = Node | string | false | undefined;

/** Builds an element. Text is always set as text, because names come from other programs. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; title?: string; status?: string; drag?: boolean; disabled?: boolean; onClick?: () => void } = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.title) node.title = props.title;
  if (props.status) node.dataset['status'] = props.status;
  if (props.drag) node.dataset['tauriDragRegion'] = '';
  if (props.disabled) node.setAttribute('disabled', '');
  if (props.onClick) node.addEventListener('click', props.onClick);
  node.append(...children.filter((child): child is Node | string => child !== false && child !== undefined));
  return node;
}
