/** Live map-aim previews from other screens (a player lining up a Fireball shows on the TV + DM view). */
export type RemoteAim = { tokenId: string; profile: any; point: { x: number; y: number } | null; path: { x: number; y: number }[] | null; by: string };
type L = (tokenId: string | null, aim: RemoteAim | null) => void;
const ls = new Set<L>();
export const aimBus = {
  emit(tokenId: string | null, aim: RemoteAim | null) {
    for (const l of ls) try { l(tokenId, aim); } catch { /* ignore */ }
  },
  on(l: L) {
    ls.add(l);
    return () => void ls.delete(l);
  },
};
