/** Phones and tablets get lighter plants, textures and shadows */
export const isTouch = (): boolean => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
