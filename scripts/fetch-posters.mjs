import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const sources = await Promise.all([
  readFile(resolve(root, "dist/app.js"), "utf8"),
  readFile(resolve(root, "dist/catalog.js"), "utf8")
]);

const itemPattern = /\{\s*id:\s*"([^"]+)",\s*title:\s*"([^"]+)",\s*type:\s*"(movie|series)"(?:,\s*collection:\s*"([^"]*)")?\s*\}/g;
const items = [];
for (const source of sources) {
  for (const match of source.matchAll(itemPattern)) {
    if (!items.some((item) => item.id === match[1])) items.push({ id: match[1], title: match[2], type: match[3] });
  }
}

const pause = (milliseconds) => new Promise((resolvePause) => setTimeout(resolvePause, milliseconds));

const titleAliases = {
  "catalog-avatar-last-airbender": "Avatar The Last Airbender",
  "catalog-hp-philosophers-stone": "Harry Potter and the Sorcerer's Stone",
  "catalog-hp-chamber-secrets": "Harry Potter and the Chamber of Secrets",
  "catalog-hp-prisoner-azkaban": "Harry Potter and the Prisoner of Azkaban",
  "catalog-hp-goblet-fire": "Harry Potter and the Goblet of Fire",
  "catalog-hp-order-phoenix": "Harry Potter and the Order of the Phoenix",
  "catalog-hp-half-blood-prince": "Harry Potter and the Half-Blood Prince",
  "catalog-hp-deathly-hallows-1": "Harry Potter and the Deathly Hallows Part 1",
  "catalog-hp-deathly-hallows-2": "Harry Potter and the Deathly Hallows Part 2",
  "personal-apothecary-diaries": "The Apothecary Diaries",
  "personal-my-happy-marriage": "My Happy Marriage",
  "personal-my-first-first-love": "My First First Love",
  "personal-mary-witch-flower": "Mary and the Witch's Flower",
  "personal-my-spy": "My Spy",
  "personal-bad-influence": "Bad Influence 2025",
  "personal-missing-you": "Missing You 2025",
  "personal-avatar-live": "Avatar The Last Airbender"
};

function normalizeTitle(value) {
  return String(value || "").normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

async function imdbPoster(item) {
  const queryTitle = titleAliases[item.id] || item.title;
  const slug = encodeURIComponent(normalizeTitle(queryTitle));
  const response = await fetch(`https://v3.sg.media-imdb.com/suggestion/x/${slug}.json`, {
    headers: { "User-Agent": "Mozilla/5.0 SeninDunyan/1.0" }
  });
  if (!response.ok) return "";
  const payload = await response.json();
  const candidates = (payload.d || []).filter((entry) => entry.i?.imageUrl);
  const expected = normalizeTitle(queryTitle).replace(/^the /, "");
  const isRightType = (entry) => item.type === "movie"
    ? entry.qid === "movie" || entry.q === "feature"
    : String(entry.qid || entry.q || "").toLowerCase().includes("tv") || String(entry.q || "").toLowerCase().includes("series");
  const exact = candidates.find((entry) => normalizeTitle(entry.l).replace(/^the /, "") === expected && isRightType(entry));
  const typed = candidates.find(isRightType);
  const selected = exact || typed || candidates[0];
  return selected?.i?.imageUrl?.replace("._V1_.jpg", "._V1_QL75_UX300.jpg") || "";
}

async function wikipediaPoster(item, language) {
  const typeHint = item.type === "movie" ? (language === "de" ? "Film" : "film") : (language === "de" ? "Fernsehserie Anime" : "television series anime");
  const query = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: `\"${item.title}\" ${typeHint}`,
    gsrlimit: "3",
    prop: "pageimages",
    piprop: "thumbnail",
    pithumbsize: "420",
    format: "json",
    origin: "*"
  });
  const response = await fetch(`https://${language}.wikipedia.org/w/api.php?${query}`, {
    headers: { "User-Agent": "SeninDunyanPosterBuilder/1.0 (personal GitHub Pages app)" }
  });
  if (!response.ok) return "";
  const payload = await response.json();
  const pages = Object.values(payload.query?.pages || {}).sort((first, second) => (first.index || 99) - (second.index || 99));
  return pages.find((page) => page.thumbnail?.source)?.thumbnail?.source || "";
}

async function findPoster(item) {
  try {
    const poster = await imdbPoster(item);
    if (poster) return poster;
  } catch {
    // Fall through to Wikipedia when the suggestion service has no match.
  }
  for (const language of ["en", "de"]) {
    try {
      const poster = await wikipediaPoster(item, language);
      if (poster) return poster;
    } catch {
      // A missing remote result keeps the app's designed letter fallback.
    }
  }
  return "";
}

let posters = {};
try {
  const existing = await readFile(resolve(root, "dist/posters.js"), "utf8");
  posters = JSON.parse(existing.replace(/^window\.SENIN_DUNYAN_POSTERS\s*=\s*/, "").replace(/;\s*$/, ""));
} catch {
  posters = {};
}
let cursor = 0;
const workers = Array.from({ length: 4 }, async () => {
  while (cursor < items.length) {
    const item = items[cursor++];
    const poster = posters[item.id] || await findPoster(item);
    if (poster) posters[item.id] = poster;
    await pause(220);
  }
});
await Promise.all(workers);

const ordered = Object.fromEntries(Object.entries(posters).sort(([first], [second]) => first.localeCompare(second)));
await writeFile(resolve(root, "dist/posters.js"), `window.SENIN_DUNYAN_POSTERS = ${JSON.stringify(ordered, null, 2)};\n`, "utf8");
console.log(`Poster gefunden: ${Object.keys(ordered).length}/${items.length}`);
const missing = items.filter((item) => !ordered[item.id]);
if (missing.length) console.log(`Ohne Treffer: ${missing.map((item) => `${item.title} (${item.id})`).join(", ")}`);
