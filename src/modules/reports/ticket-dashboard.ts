import { db } from "@/shared/db";
import { formatDuration, OPEN_STATUSES } from "@/modules/tickets/labels";

/**
 * The Tickets part of the dashboard (Doc 26): open now, new today, completed
 * this week, average times over the last 30 days, and the last 8 weeks.
 */
export async function ticketDashboard(companyIds: string[], now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekStart = new Date(today);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const trendStart = new Date(weekStart);
  trendStart.setDate(trendStart.getDate() - 7 * 7);
  const monthAgo = new Date(now.getTime() - 30 * 86400_000);
  const where = { companyId: { in: companyIds } };

  const [open, newToday, completedThisWeek, recent, raisedTrend, completedTrend] = await Promise.all([
    db.ticket.count({ where: { ...where, status: { in: OPEN_STATUSES } } }),
    db.ticket.count({ where: { ...where, createdAt: { gte: today } } }),
    db.ticket.count({ where: { ...where, firstCompletedAt: { gte: weekStart } } }),
    db.ticket.findMany({ where: { ...where, createdAt: { gte: monthAgo } }, select: { createdAt: true, acknowledgedAt: true, firstCompletedAt: true } }),
    db.ticket.findMany({ where: { ...where, createdAt: { gte: trendStart } }, select: { createdAt: true } }),
    db.ticket.findMany({ where: { ...where, firstCompletedAt: { gte: trendStart } }, select: { firstCompletedAt: true } }),
  ]);

  const averageOf = (values: number[]) => (values.length ? formatDuration(values.reduce((a, b) => a + b, 0) / values.length) : "-");
  const avgAcknowledge = averageOf(
    recent.filter((t) => t.acknowledgedAt).map((t) => (t.acknowledgedAt!.getTime() - t.createdAt.getTime()) / 1000),
  );
  const avgComplete = averageOf(
    recent.filter((t) => t.firstCompletedAt).map((t) => (t.firstCompletedAt!.getTime() - t.createdAt.getTime()) / 1000),
  );

  const trend: { week: string; raised: number; completed: number }[] = [];
  for (let i = 0; i < 8; i += 1) {
    const start = new Date(trendStart);
    start.setDate(start.getDate() + i * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    trend.push({
      week: start.toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
      raised: raisedTrend.filter((t) => t.createdAt >= start && t.createdAt < end).length,
      completed: completedTrend.filter((t) => t.firstCompletedAt! >= start && t.firstCompletedAt! < end).length,
    });
  }
  return { open, newToday, completedThisWeek, avgAcknowledge, avgComplete, trend };
}
