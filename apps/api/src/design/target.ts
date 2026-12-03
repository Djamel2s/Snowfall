// Élément de maquette ciblé (« modifie ceci ») : la page l'ajoute à la fin du message,
// dans un bloc ```prototype-target, pour que le modèle ne réécrive que lui.

const OPEN = "```prototype-target";
/** Texte écrit par la personne : la limite habituelle d'un message. */
export const MESSAGE_TEXT_MAX = 4_000;
/** HTML de l'élément ciblé (un écran entier au plus). */
export const TARGET_MAX = 20_000;
export const MESSAGE_MAX = MESSAGE_TEXT_MAX + TARGET_MAX + 200;

/**
 * Un message reste dans ses limites : le texte écrit ne dépasse pas la limite habituelle ;
 * l'élément ciblé, s'il y en a un, est un seul bloc, à la fin, borné.
 */
export function messageWithinLimits(content: string) {
  const start = content.indexOf(OPEN);
  if (start === -1) return content.length <= MESSAGE_TEXT_MAX;
  if (content.indexOf(OPEN, start + OPEN.length) !== -1) return false;
  const block = content.slice(start).trimEnd();
  return content.slice(0, start).trim().length <= MESSAGE_TEXT_MAX && block.length <= TARGET_MAX + 100 && block.endsWith("```") && block.length > OPEN.length + 3;
}
