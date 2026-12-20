export function el(tag, { className, text, attrs = {}, dataset = {}, on = {} } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);

  for (const [name, value] of Object.entries(attrs)) {
    if (value === true) node.setAttribute(name, '');
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(name, String(value));
  }
  for (const [name, value] of Object.entries(dataset)) {
    node.dataset[name] = String(value);
  }
  for (const [eventName, listener] of Object.entries(on)) {
    node.addEventListener(eventName, listener);
  }
  append(node, children);
  return node;
}

export function append(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(document.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
  return parent;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export function setVisible(node, visible) {
  node.hidden = !visible;
}
