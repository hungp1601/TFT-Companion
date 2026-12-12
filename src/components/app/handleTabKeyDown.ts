import type { KeyboardEvent } from "react";

/** Use rendered order so hidden seasonal tabs are skipped. */
export function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
  const current = event.currentTarget;
  const list = current.parentElement;
  if (!list || event.altKey || event.metaKey || event.ctrlKey) return;
  let next;
  switch (event.key) {
    case "ArrowRight": next = current.nextElementSibling ?? list.firstElementChild; break;
    case "ArrowLeft": next = current.previousElementSibling ?? list.lastElementChild; break;
    case "Home": next = list.firstElementChild; break;
    case "End": next = list.lastElementChild; break;
    default: return;
  }
  if (next instanceof HTMLButtonElement) {
    event.preventDefault();
    next.focus();
    next.click();
  }
}
