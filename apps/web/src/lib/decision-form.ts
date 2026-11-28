import type { AlternativeInput } from "@archymedes/engine/types";

/**
 * The decision form's mapping between a decision's options and the editable
 * drafts it shows. Pure, so the round trip is tested: what the user did not
 * touch must come back exactly as it was.
 */

export interface Draft {
  name: string;
  hypothesis: string;
  cost: string;
  p: [string, string, string];
  inc: [string, string, string];
  moat: string;
  /** The option this draft was made from, so fields the form does not show are kept. */
  orig?: AlternativeInput;
  /** The form values as first shown, to tell what the user actually changed. */
  shown?: { cost: string; p: [string, string, string]; inc: [string, string, string] };
}

export const blank = (): Draft => ({ name: "", hypothesis: "", cost: "", p: ["25", "50", "25"], inc: ["", "", ""], moat: "" });

/** The form shows three scenarios per option and up to seven options; anything else is edited through the API. */
export function formCanEdit(alts: AlternativeInput[]): boolean {
  const base = alts.find((a) => a.isBaseline);
  if (!base || base.scenarios.length !== 3) return false;
  const keys = base.scenarios.map((s) => s.key).sort().join("|");
  const cands = alts.filter((a) => !a.isBaseline);
  return cands.length >= 1 && cands.length <= 7 && cands.every((a) => a.scenarios.map((s) => s.key).sort().join("|") === keys);
}

/** Turn a decision's options back into editable drafts, as extra revenue against its own baseline, in the baseline's scenario order. */
export function toDrafts(alts: AlternativeInput[], unit: number): { base: AlternativeInput | undefined; cands: Draft[] } {
  const base = alts.find((a) => a.isBaseline);
  const digits = Math.round(Math.log10(unit));
  const num = (x: number | null | undefined) => (x === null || x === undefined ? "" : String(Number(x.toFixed(digits + 2))));
  const keys = base?.scenarios.map((s) => s.key) ?? [];
  const cands = alts
    .filter((a) => !a.isBaseline)
    .map((a) => {
      const at = (k: number) => a.scenarios.find((s) => s.key === keys[k]);
      const baseRev = (k: number) => base?.scenarios[k]?.revenueMinor ?? 0;
      const cost = num(at(0)?.actionCostMinor === null || at(0)?.actionCostMinor === undefined ? null : at(0)!.actionCostMinor! / unit);
      const inc = [0, 1, 2].map((k) => {
        const r = at(k)?.revenueMinor;
        return num(r === null || r === undefined ? null : (r - baseRev(k)) / unit);
      }) as Draft["inc"];
      const p = [0, 1, 2].map((k) => {
        const q = at(k)?.probability;
        return q === null || q === undefined ? "" : String(Number((q * 100).toFixed(4)));
      }) as Draft["p"];
      return { name: a.name, hypothesis: a.hypothesis ?? "", cost, p, inc, moat: a.moat?.mechanism ?? "", orig: a, shown: { cost, p: [...p] as Draft["p"], inc: [...inc] as Draft["inc"] } };
    });
  return { base, cands: cands.length ? cands : [blank()] };
}


export const probSum = (c: Draft) => c.p.reduce((s, x) => s + (x === "" ? 0 : Number(x)), 0);

/** Index of the first option whose three chances are filled in but do not add up to 100% (half a point of rounding allowed), or -1. */
export const badProbability = (cands: Draft[]) => cands.findIndex((c) => c.p.every((x) => x !== "") && Math.abs(probSum(c) - 100) > 0.5);

/** Build the options to send: the baseline unchanged, then each draft merged onto the option it came from. */
export function fromDrafts(cands: Draft[], base: AlternativeInput, unit: number, asOf: string, source: string): AlternativeInput[] {
  const labels = ["Downside", "Base", "Upside"];
  const alternatives: AlternativeInput[] = [
    base,
    ...cands.map((c, i) => {
      const o = c.orig;
      const costChanged = !c.shown || c.cost !== c.shown.cost;
      const cost = c.cost === "" ? null : Math.round(Number(c.cost) * unit);
      // Chances within half a point of 100% are rounding; scale them to exactly 100%.
      // Chances the user left alone keep their exact stored values.
      const probChanged = !c.shown || c.p.some((x, k) => x !== c.shown!.p[k]);
      const total = probSum(c);
      const scale = c.p.every((x) => x !== "") && total > 0 ? 100 / total : 1;
      return {
        ...o,
        id: o?.id ?? `alt-${i + 1}`,
        name: c.name || `Option ${i + 1}`,
        isBaseline: false,
        hypothesis: c.hypothesis,
        spendMinor: !costChanged && o ? o.spendMinor : Math.round(Number(c.cost || 0) * unit),
        timeToEffectDays: o?.timeToEffectDays ?? 21,
        // The figures in this form replace every earlier estimate, so the old (possibly stale) assumptions go with them.
        assumptions: [
          { key: "estimate", label: "Outcomes and chances", value: `${c.inc.join(" / ")} at ${c.p.join(" / ")}%`, provenance: { source: source, asOf, origin: "estimated" as const } },
        ],
        moat: c.moat.trim() ? { ...(o?.moat ?? { pCreatedRetained: 0.5, conditionalValueMinor: 0, horizonMonths: 12 }), mechanism: c.moat.trim() } : undefined,
        scenarios: base.scenarios.map((s, k) => {
          const prev = o?.scenarios.find((x) => x.key === s.key);
          const incChanged = !c.shown || c.inc[k] !== c.shown.inc[k];
          const revenueMinor = c.inc[k] === "" ? null : (s.revenueMinor ?? 0) + Math.round(Number(c.inc[k]) * unit);
          return {
            ...(prev ?? {}),
            key: s.key,
            label: s.label || labels[k],
            probability: !probChanged && prev ? prev.probability : c.p[k] === "" ? null : (Number(c.p[k]) * scale) / 100,
            revenueMinor: !incChanged && prev ? prev.revenueMinor : revenueMinor,
            actionCostMinor: !costChanged && prev ? prev.actionCostMinor : cost,
            // A revenue the user changed makes any stored contribution or deadline figure stale.
            ...(incChanged ? { contributionBeforeCostMinor: null, metricAtDeadline: null } : {}),
          };
        }),
      } as AlternativeInput;
    }),
  ];
  return alternatives;
}
