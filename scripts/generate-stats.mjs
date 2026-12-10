// Generates self-hosted SVG stat cards for the profile README.
// Runs in GitHub Actions with the built-in GITHUB_TOKEN; no external services.
import { mkdir, writeFile } from "node:fs/promises";

const USER = process.env.GH_USER;
const TOKEN = process.env.GITHUB_TOKEN;
if (!USER || !TOKEN) throw new Error("GH_USER and GITHUB_TOKEN are required");

const THEME = { bg: "#1a1b27", title: "#70a5fd", text: "#a9b1d6", accent: "#bf91f3", muted: "#565f89", bar: "#7aa2f7" };

async function gql(query, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors ?? json));
  return json.data;
}

const data = await gql(
  `query($login: String!) {
    user(login: $login) {
      followers { totalCount }
      repositories(ownerAffiliations: OWNER, isFork: false, first: 100, orderBy: {field: PUSHED_AT, direction: DESC}) {
        totalCount
        nodes { stargazerCount languages(first: 10, orderBy: {field: SIZE, direction: DESC}) { edges { size node { name color } } } }
      }
      contributionsCollection {
        totalCommitContributions
        totalPullRequestContributions
        totalPullRequestReviewContributions
        restrictedContributionsCount
        contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
      }
    }
  }`,
  { login: USER },
);

const u = data.user;
const cc = u.contributionsCollection;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (n) => n.toLocaleString("en-US");
const card = (w, h, title, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<style>text{font-family:'Segoe UI',Ubuntu,Helvetica,Arial,sans-serif}.t{fill:${THEME.title};font-size:18px;font-weight:600}.l{fill:${THEME.text};font-size:14px}.v{fill:${THEME.accent};font-size:14px;font-weight:700}.s{fill:${THEME.muted};font-size:11px}</style>
<rect width="${w}" height="${h}" rx="10" fill="${THEME.bg}"/>
<text x="25" y="35" class="t">${esc(title)}</text>
${body}
</svg>`;

// 1. Stats card
const stars = u.repositories.nodes.reduce((s, r) => s + r.stargazerCount, 0);
const rows = [
  ["Contributions (last year)", cc.contributionCalendar.totalContributions],
  ["Commits", cc.totalCommitContributions + cc.restrictedContributionsCount],
  ["Pull requests", cc.totalPullRequestContributions],
  ["Code reviews", cc.totalPullRequestReviewContributions],
  ["Public repositories", u.repositories.totalCount],
  ["Stars earned", stars],
  ["Followers", u.followers.totalCount],
];
const statsBody = rows
  .map(([k, v], i) => `<text x="25" y="${70 + i * 25}" class="l">${esc(k)}</text><text x="370" y="${70 + i * 25}" class="v" text-anchor="end">${fmt(v)}</text>`)
  .join("\n");
const stats = card(400, 70 + rows.length * 25, "GitHub Stats", statsBody);

// 2. Top languages card (by code size across owned repos)
const langs = new Map();
for (const r of u.repositories.nodes)
  for (const e of r.languages.edges) {
    const cur = langs.get(e.node.name) ?? { size: 0, color: e.node.color ?? THEME.bar };
    cur.size += e.size;
    langs.set(e.node.name, cur);
  }
const top = [...langs.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 6);
const total = top.reduce((s, [, v]) => s + v.size, 0) || 1;
let x = 25;
const bar = top
  .map(([, v]) => {
    const w = (v.size / total) * 350;
    const r = `<rect x="${x.toFixed(1)}" y="55" width="${w.toFixed(1)}" height="10" fill="${v.color}"/>`;
    x += w;
    return r;
  })
  .join("");
const legend = top
  .map(([name, v], i) => {
    const cx = 25 + (i % 2) * 180, cy = 92 + Math.floor(i / 2) * 25;
    return `<circle cx="${cx + 5}" cy="${cy - 4}" r="5" fill="${v.color}"/><text x="${cx + 16}" y="${cy}" class="l">${esc(name)} <tspan class="s">${((v.size / total) * 100).toFixed(1)}%</tspan></text>`;
  })
  .join("\n");
const languages = card(400, 92 + Math.ceil(top.length / 2) * 25, "Top Languages", `<clipPath id="c"><rect x="25" y="55" width="350" height="10" rx="5"/></clipPath><g clip-path="url(#c)">${bar}</g>\n${legend}`);

// 3. Activity graph: last 60 days of contributions
const days = cc.contributionCalendar.weeks.flatMap((w) => w.contributionDays).slice(-60);
const W = 840, H = 260, pl = 45, pr = 20, pt = 55, pb = 35;
const max = Math.max(1, ...days.map((d) => d.contributionCount));
const px = (i) => pl + (i / (days.length - 1)) * (W - pl - pr);
const py = (v) => pt + (1 - v / max) * (H - pt - pb);
const pts = days.map((d, i) => `${px(i).toFixed(1)},${py(d.contributionCount).toFixed(1)}`).join(" ");
const grid = [0, 0.5, 1]
  .map((f) => { const v = Math.round(max * f); return `<line x1="${pl}" x2="${W - pr}" y1="${py(v)}" y2="${py(v)}" stroke="${THEME.muted}" stroke-opacity=".3"/><text x="${pl - 8}" y="${py(v) + 4}" class="s" text-anchor="end">${v}</text>`; })
  .join("");
const labels = [0, Math.floor(days.length / 2), days.length - 1]
  .map((i) => `<text x="${px(i)}" y="${H - 12}" class="s" text-anchor="middle">${days[i].date.slice(5)}</text>`)
  .join("");
const activity = card(W, H, "Contributions · last 60 days",
  `${grid}<polygon points="${pl},${H - pb} ${pts} ${W - pr},${H - pb}" fill="${THEME.bar}" fill-opacity=".15"/><polyline points="${pts}" fill="none" stroke="${THEME.bar}" stroke-width="2.5" stroke-linejoin="round"/>${labels}`);

await mkdir("assets", { recursive: true });
await Promise.all([
  writeFile("assets/stats.svg", stats),
  writeFile("assets/languages.svg", languages),
  writeFile("assets/activity.svg", activity),
]);
console.log("Generated assets/stats.svg, assets/languages.svg, assets/activity.svg");
