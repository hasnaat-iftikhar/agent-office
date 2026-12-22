/** The window size everything is drawn for. A larger window shows the same picture, larger. */
const DRAWN_FOR = { width: 720, height: 540 };

/** How much larger than drawn everything should be. Never smaller, so text stays readable. */
export const scale = (): number => Math.max(1, Math.min(innerWidth / DRAWN_FOR.width, innerHeight / DRAWN_FOR.height));

/** Sizes the page. Every length in style.css is in rem, and 1rem is 10px in a small window. */
export const applyScale = (): void => {
  document.documentElement.style.fontSize = `${10 * scale()}px`;
};
