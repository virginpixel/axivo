"use client";

import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";

/** Dashboard donut charts (SDS Doc 15 Ch4/7). */

export interface ChartSlice {
  name: string;
  value: number;
}

/**
 * Identity palette, in fixed order: a slice keeps its color no matter how many
 * others are present. Validated for lightness, chroma, colorblind separation
 * and contrast against the card surface.
 */
const CATEGORICAL = ["#3B4CC0", "#C2410C", "#0097AE", "#7C3AAD", "#3F8A2B", "#B4306E"];

/*
 * Deliberately NOT the semantic status colors. Tried that first: mapping slices
 * to the chip palette put green beside teal and amber beside green, pairs that
 * fail separation even for full-color vision. Status color stays where it has to
 * be read at a glance instead - the chips in tables and the figures on the stat
 * tiles - and a distribution ring encodes identity, with the legend carrying the
 * meaning.
 */

export function StatusDonut({
  data,
  ariaLabel,
  totalLabel,
}: {
  data: ChartSlice[];
  ariaLabel: string;
  /** Noun for the figure in the middle of the ring, e.g. "assets". */
  totalLabel?: string;
}) {
  const nonEmpty = data.filter((slice) => slice.value > 0);
  if (nonEmpty.length === 0) {
    return (
      <p className="flex h-56 items-center justify-center text-sm text-muted-foreground">
        No data yet.
      </p>
    );
  }
  const total = nonEmpty.reduce((sum, slice) => sum + slice.value, 0);

  return (
    // A screen reader hears the figures, not only the title.
    <div
      className="relative h-56 w-full overflow-hidden"
      role="img"
      aria-label={`${ariaLabel}: ${nonEmpty.map((slice) => `${slice.value} ${slice.name}`).join(", ")}`}
    >
      {/* The hole in a donut is free space; the total belongs in it. */}
      <div className="pointer-events-none absolute inset-x-0 top-[38%] -translate-y-1/2 text-center">
        <p className="text-3xl font-bold tabular-nums leading-none tracking-tight">{total}</p>
        {totalLabel ? <p className="label-caps mt-1 text-muted-foreground">{totalLabel}</p> : null}
      </div>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart accessibilityLayer={false}>
          <Pie
            data={nonEmpty}
            dataKey="value"
            nameKey="name"
            innerRadius="62%"
            outerRadius="82%"
            paddingAngle={4}
            cornerRadius={10}
            strokeWidth={0}
            // The wrapper is one labelled image; the ring is not a keyboard stop.
            rootTabIndex={-1}
          >
            {nonEmpty.map((slice, index) => (
              <Cell key={slice.name} fill={CATEGORICAL[index % CATEGORICAL.length]} />
            ))}
          </Pie>
          <Tooltip
            formatter={(value: number, name: string) => [`${value}`, name]}
            cursor={false}
            contentStyle={{
              fontSize: 12,
              borderRadius: 8,
              border: "1px solid hsl(230 18% 88%)",
              boxShadow: "0 10px 30px -12px hsl(230 30% 12% / 0.22)",
              padding: "6px 10px",
            }}
            itemStyle={{ color: "hsl(230 30% 12%)" }}
          />
          <Legend
            verticalAlign="bottom"
            iconType="circle"
            iconSize={8}
            formatter={(value: string) => (
              <span className="text-xs text-muted-foreground">{value}</span>
            )}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Tickets raised and completed each week (Doc 26 Tickets dashboard). */
export function TicketTrend({ data }: { data: { week: string; raised: number; completed: number }[] }) {
  if (data.every((week) => week.raised === 0 && week.completed === 0)) {
    return <p className="flex h-56 items-center justify-center text-sm text-muted-foreground">No tickets yet.</p>;
  }
  return (
    <div
      className="h-56 w-full overflow-hidden"
      role="img"
      aria-label={`Tickets each week: ${data.map((week) => `${week.week}, ${week.raised} raised, ${week.completed} completed`).join("; ")}`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={2} margin={{ top: 4, right: 4, bottom: 0, left: -24 }} accessibilityLayer={false}>
          <CartesianGrid vertical={false} stroke="hsl(230 18% 88% / 0.5)" />
          <XAxis dataKey="week" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "currentColor" }} className="text-muted-foreground" />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "currentColor" }} className="text-muted-foreground" />
          <Tooltip
            cursor={{ fill: "hsl(230 18% 88% / 0.25)" }}
            contentStyle={{
              fontSize: 12,
              borderRadius: 8,
              border: "1px solid hsl(230 18% 88%)",
              boxShadow: "0 10px 30px -12px hsl(230 30% 12% / 0.22)",
              padding: "6px 10px",
            }}
            itemStyle={{ color: "hsl(230 30% 12%)" }}
            labelStyle={{ color: "hsl(230 30% 12%)", fontWeight: 600 }}
          />
          <Legend
            verticalAlign="bottom"
            iconType="circle"
            iconSize={8}
            formatter={(value: string) => <span className="text-xs text-muted-foreground">{value}</span>}
          />
          <Bar dataKey="raised" name="Raised" fill={CATEGORICAL[0]} radius={[4, 4, 0, 0]} maxBarSize={18} />
          <Bar dataKey="completed" name="Completed" fill={CATEGORICAL[2]} radius={[4, 4, 0, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
