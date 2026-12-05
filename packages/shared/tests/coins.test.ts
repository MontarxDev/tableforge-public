import { describe, it, expect } from "vitest";
import { payFromPurse, purseFromGold, purseCp, consolidatePurse, formatCp, parseCostCp, formatPurse, cpToCoins } from "../src/coins";

describe("coin purse", () => {
  it("migrates gp-only gold", () => {
    expect(purseFromGold(15)).toMatchObject({ gp: 15, sp: 0, cp: 0 });
    expect(purseFromGold(2.57)).toMatchObject({ gp: 2, sp: 5, cp: 7 });
  });
  it("pays with small coins first and makes change", () => {
    const p = { cp: 30, sp: 2, ep: 0, gp: 5, pp: 0 };
    const r = payFromPurse(p, 150)!;
    expect(r.paid).toMatchObject({ cp: 30, sp: 2, gp: 1 });
    expect(r.purse).toMatchObject({ cp: 0, sp: 0, gp: 4 });
    const pp = payFromPurse({ cp: 0, sp: 0, ep: 0, gp: 0, pp: 1 }, 4)!; // a mug of ale with a platinum coin
    expect(pp.purse).toMatchObject({ pp: 0, gp: 9, sp: 9, cp: 6 });
    expect(purseCp(pp.purse)).toBe(996);
    expect(payFromPurse({ cp: 5, sp: 0, ep: 0, gp: 0, pp: 0 }, 6)).toBeNull();
  });
  it("consolidates, formats and parses SRD prices", () => {
    expect(consolidatePurse({ cp: 250, sp: 12, ep: 3, gp: 1, pp: 2 })).toMatchObject({ pp: 2, gp: 6, sp: 2, cp: 0 });
    expect(parseCostCp("1,500 GP")).toBe(150000);
    expect(parseCostCp("5 SP")).toBe(50);
    expect(parseCostCp(null)).toBeNull();
    expect(formatCp(1500)).toBe("15 gp");
    expect(formatCp(250)).toBe("2 gp 5 sp");
    expect(formatCp(4)).toBe("4 cp");
    expect(formatPurse({ gp: 12, sp: 5 })).toBe("12 gp 5 sp");
    expect(cpToCoins(1234)).toMatchObject({ gp: 12, sp: 3, cp: 4 });
  });
});
