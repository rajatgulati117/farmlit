/** Where the live view was last looking from, so the photo can use the same angle */
export interface View { planId: string; position: [number, number, number]; target: [number, number, number]; fov: number }
let last: View | null = null;
/** Positions are in feet from the balcony's origin */
export const rememberView = (view: View): void => { last = view; };
export const lastView = (planId: string): View | null => (last?.planId === planId ? last : null);
