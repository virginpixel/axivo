import { COST_PERIOD_LABELS, type CostPeriod } from "./validators";

/**
 * What an application costs (SDS Doc 08 register). An amount typed in on the
 * application wins; otherwise it is what its linked contracts cost. Client-safe.
 */

export interface ContractCost {
  name: string;
  cost: number | null;
  currency: string | null;
}

export interface AppCost {
  source: "application" | "contracts" | null;
  /** One line per currency, e.g. "USD 12,000". */
  totals: { amount: number; currency: string }[];
  /** "per month" for a typed amount; contracts carry no period of their own. */
  period: string | null;
  /** The contracts behind the figure, when it comes from them. */
  from: string[];
}

export function effectiveCost(
  app: { costAmount: number | null; costCurrency: string | null; costPeriod: CostPeriod | null },
  contracts: ContractCost[],
): AppCost {
  if (app.costAmount !== null) {
    return {
      source: "application",
      totals: [{ amount: app.costAmount, currency: app.costCurrency ?? "" }],
      period: app.costPeriod ? COST_PERIOD_LABELS[app.costPeriod] : null,
      from: [],
    };
  }
  const priced = contracts.filter((c) => c.cost !== null);
  if (priced.length === 0) return { source: null, totals: [], period: null, from: [] };
  const byCurrency = new Map<string, number>();
  for (const contract of priced) {
    const currency = contract.currency ?? "";
    byCurrency.set(currency, Math.round(((byCurrency.get(currency) ?? 0) + contract.cost!) * 100) / 100);
  }
  return {
    source: "contracts",
    totals: [...byCurrency].map(([currency, amount]) => ({ amount, currency })),
    period: null,
    from: priced.map((c) => c.name),
  };
}

export function formatMoney(amount: number, currency: string) {
  const figure = amount.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return currency ? `${currency} ${figure}` : figure;
}

/** "USD 1,200 per month", "USD 12,000 (2 contracts)", or null when nothing is known. */
export function costLabel(cost: AppCost): string | null {
  if (cost.totals.length === 0) return null;
  const money = cost.totals.map((t) => formatMoney(t.amount, t.currency)).join(" + ");
  if (cost.source === "application") return cost.period ? `${money} ${cost.period}` : money;
  return `${money} (${cost.from.length === 1 ? "contract" : `${cost.from.length} contracts`})`;
}

/** For sorting a list: the first total, whatever its currency. */
export function costSortValue(cost: AppCost): number | null {
  return cost.totals[0]?.amount ?? null;
}
