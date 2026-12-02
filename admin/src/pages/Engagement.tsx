import { InlineBar, MonthLine } from '../charts';
import { api } from '../lib/appwrite';
import { compactNumber, percent, share } from '../lib/format';
import type { EngagementData } from '../lib/types';
import { ErrorBox, PageHeader, Spinner, useLoad } from '../ui';

// ── Score gauge ──────────────────────────────────────────────────────────────
// A simple horizontal bar that fills from 0 to max. Renders as SVG so it
// matches the existing chart style and needs no extra CSS class.
function ScoreBar({ value, max = 5 }: { value: number; max?: number }) {
  const W = 320;
  const H = 24;
  const filled = max > 0 ? Math.min(1, value / max) * W : 0;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{ width: '100%', maxWidth: W, height: H, display: 'block', borderRadius: 999 }}
      role="img"
      aria-label={`Engagement score ${value} out of ${max}`}
    >
      <rect x={0} y={0} width={W} height={H} rx={H / 2} fill="var(--line)" />
      <rect x={0} y={0} width={filled} height={H} rx={H / 2} fill="var(--green)" />
      <text x={filled + 8} y={H / 2 + 5} fontSize={13} fill="var(--ink-soft)" fontWeight={700}>
        {value.toFixed(1)} / {max}
      </text>
    </svg>
  );
}

// ── Source label map ─────────────────────────────────────────────────────────
const SOURCE_LABELS: Record<string, string> = {
  tree_plant:        'Tree planting',
  tree_verify:       'Tree check-in',
  tree_vesting:      'Tree vesting',
  bottle_return:     'Bottle return',
  referral:          'Referral',
  streak_bonus:      'Streak bonus',
  badge_bonus:       'Badge bonus',
  redemption:        'Redemption',
  reversal:          'Reversal',
  admin_adjustment:  'Admin adjustment',
};

// ── Tile sub-component ────────────────────────────────────────────────────────
function Tile({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="tile">
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
      {hint && <span className="tile-hint">{hint}</span>}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export function Engagement() {
  const { data: d, error, loading, reload } = useLoad(
    () => api.call<EngagementData>('/admin/engagement'),
    [],
  );

  return (
    <>
      <PageHeader title="Engagement">
        <button type="button" className="btn" onClick={reload} disabled={loading}>
          Refresh
        </button>
      </PageHeader>

      <p className="muted lead">
        How members are using the app — feature adoption, activity levels, credit
        distribution, and monthly trends.
      </p>

      {error && <ErrorBox message={error} onRetry={reload} />}
      {loading && !d && <Spinner label="Loading engagement data" />}

      {d && (
        <>
          {/* ── Section 1: Headline KPIs ─────────────────────────────────── */}
          <section aria-labelledby="eng-kpis">
            <h2 id="eng-kpis">Overview</h2>
            <div className="tiles">
              <Tile
                label="Total members"
                value={compactNumber(d.users.total)}
                hint={d.approximate ? 'approximate' : `${d.sampledProfiles} profiles sampled`}
              />
              <Tile
                label="Active last 30 days"
                value={compactNumber(d.users.active30d)}
                hint={percent(d.users.active30dRate) + ' of members'}
              />
              <Tile
                label="Avg engagement score"
                value={`${d.engagementScore.avg.toFixed(1)} / 5`}
                hint="active · tree · bottle · streak · credits"
              />
              <Tile
                label="Users with streak ≥ 3"
                value={compactNumber(d.retention.usersWithStreak3)}
                hint={share(d.retention.usersWithStreak3, d.users.total) + ' of members'}
              />
              <Tile
                label="Users with streak ≥ 6"
                value={compactNumber(d.retention.usersWithStreak6)}
                hint={share(d.retention.usersWithStreak6, d.users.total) + ' of members'}
              />
              <Tile
                label="Users with streak ≥ 12"
                value={compactNumber(d.retention.usersWithStreak12)}
                hint={share(d.retention.usersWithStreak12, d.users.total) + ' of members'}
              />
            </div>
          </section>

          {/* ── Section 2: Score visual ───────────────────────────────────── */}
          <section aria-labelledby="eng-score">
            <h2 id="eng-score">Engagement score</h2>
            <p className="muted small">
              Each member scores 1 point per behaviour: active in last 30 days · planted a tree ·
              returned packaging · streak ≥ 3 months · earned any credits. Scale 0–5.
            </p>
            <div style={{ maxWidth: 420 }}>
              <p className="muted small" style={{ margin: '0 0 0.5rem' }}>
                Average across all members
              </p>
              <ScoreBar value={d.engagementScore.avg} />
            </div>
          </section>

          {/* ── Section 3: Feature usage ──────────────────────────────────── */}
          <section aria-labelledby="eng-features">
            <h2 id="eng-features">
              Feature usage
              <span className="muted small" style={{ fontWeight: 400, marginLeft: '0.5rem' }}>
                n = {d.users.total} members
              </span>
            </h2>
            <div className="table-wrap">
              <table aria-label="Feature usage by member count">
                <thead>
                  <tr>
                    <th scope="col">Feature</th>
                    <th scope="col" className="num">Users</th>
                    <th scope="col" className="num">Adoption</th>
                    <th scope="col" style={{ width: '34%' }}>
                      <span className="sr-only">Bar</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['Tree Tracking',      d.featureUsage.treeTracking],
                      ['Packaging Return',   d.featureUsage.packagingReturn],
                      ['Carbon Footprint',   d.featureUsage.carbonFootprint],
                      ['Credit Redemption',  d.featureUsage.creditRedemption],
                      ['Streak (≥ 3 mo.)',   d.featureUsage.streakActive],
                    ] as const
                  ).map(([label, stat]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      <td className="num">{compactNumber(stat.users)}</td>
                      <td className="num">{percent(stat.rate)}</td>
                      <td className="bar-cell">
                        <InlineBar
                          value={stat.users}
                          max={d.users.total}
                          label={`${label}: ${stat.users} users (${percent(stat.rate)})`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* ── Section 4: Credit distribution ───────────────────────────── */}
          <section aria-labelledby="eng-credits">
            <h2 id="eng-credits">Credit distribution</h2>
            <div className="tiles" style={{ marginBottom: '1rem' }}>
              <Tile label="Total credits earned" value={compactNumber(d.credits.total)} />
              <Tile
                label="Median per member"
                value={compactNumber(d.credits.median)}
                hint="half earn more, half earn less"
              />
              <Tile
                label="Top-10% share"
                value={percent(d.credits.top10PctShare)}
                hint="concentration of top earners"
              />
              <Tile
                label="Gini coefficient"
                value={d.credits.gini.toFixed(2)}
                hint="0 = equal · 1 = one person has everything"
              />
            </div>

            {Object.keys(d.credits.bySource).length > 0 && (
              <div className="table-wrap">
                <table aria-label="Credits by source">
                  <thead>
                    <tr>
                      <th scope="col">Source</th>
                      <th scope="col" className="num">Credits</th>
                      <th scope="col" className="num">Share</th>
                      <th scope="col" style={{ width: '34%' }}>
                        <span className="sr-only">Bar</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(d.credits.bySource)
                      .sort((a, b) => b[1] - a[1])
                      .map(([src, val]) => (
                        <tr key={src}>
                          <th scope="row">{SOURCE_LABELS[src] ?? src}</th>
                          <td className="num">{compactNumber(val)}</td>
                          <td className="num">{share(val, d.credits.total)}</td>
                          <td className="bar-cell">
                            <InlineBar
                              value={val}
                              max={d.credits.total}
                              label={`${SOURCE_LABELS[src] ?? src}: ${val} credits`}
                            />
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ── Section 5: Monthly trends ─────────────────────────────────── */}
          <section aria-labelledby="eng-trends">
            <h2 id="eng-trends">Monthly trends · last {d.monthly.length} months</h2>
            <div className="charts">
              <MonthLine
                title="Active members per month"
                months={d.monthly.map((m) => m.month)}
                values={d.monthly.map((m) => m.activeUsers)}
                unit="members"
                color="var(--green)"
              />
              <MonthLine
                title="New members per month"
                months={d.monthly.map((m) => m.month)}
                values={d.monthly.map((m) => m.newUsers)}
                unit="members"
                color="#8e44ad"
              />
              <MonthLine
                title="Credits issued per month"
                months={d.monthly.map((m) => m.month)}
                values={d.monthly.map((m) => m.creditsIssued)}
                unit="credits"
                color="var(--info)"
              />
              <MonthLine
                title="Check-ins approved per month"
                months={d.monthly.map((m) => m.month)}
                values={d.monthly.map((m) => m.verificationsApproved)}
                unit="check-ins"
                color="#7a8f1a"
              />
            </div>
          </section>

          {/* ── Methodology note ─────────────────────────────────────────── */}
          <section aria-labelledby="eng-notes" className="notes">
            <h2 id="eng-notes">How to read this</h2>
            <ul>
              <li>
                <strong>Engagement score</strong> is a simple 0–5 count of behaviours per member,
                not a weighted rating. It shows breadth of usage, not depth.
              </li>
              <li>
                <strong>Active last 30 days</strong> is based on the{' '}
                <code>lastActiveAt</code> field updated each time a member opens the app.
              </li>
              <li>
                <strong>Gini coefficient</strong> measures credit inequality: 0 means every member
                earned the same, 1 means one person earned everything.
              </li>
              <li>
                <strong>Monthly active members</strong> counts members whose{' '}
                <code>lastActiveAt</code> timestamp falls inside that calendar month. A member
                active across multiple months counts in each.
              </li>
            </ul>
          </section>
        </>
      )}
    </>
  );
}
