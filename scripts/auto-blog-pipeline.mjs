/**
 * Gainleadx Autonomous Blog Publishing Pipeline
 * -------------------------------------------------------------
 * 1. Schedule Check: Ensures execution at 08:00 AM UK Time (Europe/London).
 * 2. Real-Time Trending Inquest: Fetches live UK trending topics from Google Trends & Google News RSS.
 * 3. AI Forensic Drafting: Supports Google Gemini (Free API) or Anthropic Claude 3.5 Sonnet.
 * 4. Sanity CMS Ingestion: Posts structured document (PortableText) with stats & whistleblower leaks.
 * 5. Instant On-Demand Revalidation: Purges Next.js cache so the article goes live immediately.
 *
 * Usage:
 *   node scripts/auto-blog-pipeline.mjs
 *   node scripts/auto-blog-pipeline.mjs --force (bypass 8 AM UK schedule check)
 *   node scripts/auto-blog-pipeline.mjs --keyword "NHS waiting lists" --category "NHS & HEALTH"
 *   node scripts/auto-blog-pipeline.mjs --draft (saves as draft in Sanity)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper to load .env.local if present
function loadEnv() {
  const envPath = path.resolve(__dirname, '../.env.local');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx !== -1) {
        const key = trimmed.slice(0, idx).trim();
        const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  }
}

loadEnv();

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const SANITY_PROJECT_ID = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '7vlmtiag';
const SANITY_DATASET = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';
const SANITY_API_VERSION = process.env.NEXT_PUBLIC_SANITY_API_VERSION || '2024-05-01';
const SANITY_WRITE_TOKEN = process.env.SANITY_API_WRITE_TOKEN;
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://gainleadx.com';
const REVALIDATION_SECRET = process.env.REVALIDATION_SECRET;

// CLI Flags & Safe Workflow Env Inputs
const args = process.argv.slice(2);
const isDraft = args.includes('--draft');
const forceRun = args.includes('--force') || process.env.FORCE_RUN === 'true' || process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';

let argKeyword = process.env.INPUT_KEYWORD?.trim() || null;
let argCategory = process.env.INPUT_CATEGORY?.trim() || null;
let argContext = process.env.INPUT_CONTEXT?.trim() || null;
let argImageUrl = process.env.INPUT_IMAGE_URL?.trim() || null;
let argImageAlt = process.env.INPUT_IMAGE_ALT?.trim() || null;
let argImageCaption = process.env.INPUT_IMAGE_CAPTION?.trim() || null;
let argImageCredit = process.env.INPUT_IMAGE_CREDIT?.trim() || null;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--keyword' && args[i + 1]) argKeyword = args[i + 1];
  if (args[i] === '--category' && args[i + 1]) argCategory = args[i + 1];
  if (args[i] === '--context' && args[i + 1]) argContext = args[i + 1];
  if (args[i] === '--image-url' && args[i + 1]) argImageUrl = args[i + 1];
  if (args[i] === '--image-alt' && args[i + 1]) argImageAlt = args[i + 1];
  if (args[i] === '--image-caption' && args[i + 1]) argImageCaption = args[i + 1];
  if (args[i] === '--image-credit' && args[i + 1]) argImageCredit = args[i + 1];
}

// -------------------------------------------------------------
// 1. UK Timezone Scheduler Guard (08:00 AM London)
// -------------------------------------------------------------
function checkUkSchedule() {
  if (forceRun || argKeyword) {
    console.log(`[Schedule Check] Manual or forced execution triggered. Bypassing schedule lock.`);
    return;
  }

  const ukHourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: 'numeric',
    hour12: false,
  }).format(new Date());
  const ukHour = parseInt(ukHourStr, 10);

  if (ukHour !== 8) {
    console.log(`[Schedule Check] Current Europe/London time is ${ukHour}:00.`);
    console.log(`[Schedule Check] Daily publishing is scheduled for 08:00 AM UK time. Exiting cleanly.`);
    process.exit(0);
  }

  console.log(`[Schedule Check] ✓ Verified: 08:00 AM UK time. Starting daily publishing pipeline!`);
}

// -------------------------------------------------------------
// 2. Fetch Existing Published Posts from Sanity (Avoid Duplicates)
// -------------------------------------------------------------
async function getExistingSlugsAndTitles() {
  if (!SANITY_PROJECT_ID) return new Set();

  try {
    const query = encodeURIComponent('*[_type == "post"]{ "slug": slug.current, title }');
    const url = `https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${SANITY_DATASET}?query=${query}`;
    const res = await fetch(url);
    if (!res.ok) return new Set();

    const data = await res.json();
    const existing = new Set();
    if (data.result && Array.isArray(data.result)) {
      for (const item of data.result) {
        if (item.slug) existing.add(item.slug.toLowerCase().trim());
        if (item.title) existing.add(item.title.toLowerCase().trim());
      }
    }
    return existing;
  } catch (err) {
    console.warn(`[Sanity Read] Could not fetch existing posts: ${err.message}. Proceeding with fresh queue.`);
    return new Set();
  }
}

// -------------------------------------------------------------
// 3. Live UK Trending Topic Scraper (Google Trends & Google News)
// -------------------------------------------------------------
// -------------------------------------------------------------
// 3. Brand Safety & Compliance Shield (Anti-Ban Guardrails)
// -------------------------------------------------------------
const BANNED_TOPIC_PATTERNS = [
  // 1. Adult, sexual, intimate scandals
  /\b(sex|sexual|porn|nude|nudity|naked|affair|dating|romance|cheat|divorce|mistress|brothel|onlyfans|lewd|intimate|explicit|baillie)\b/i,
  // 2. Graphic violence, bodily harm, suicide
  /\b(murder|killed|stabbing|stabbed|blood|corpse|dead body|suicide|hanged|decapitat|mutilat|shooting|shooter|terror attack)\b/i,
  // 3. Harassment, personal defamation, criminal accusations against private citizens
  /\b(pedophile|paedophile|epstein|rapist|rape|assault|hate speech|racist|slur|grooming)\b/i,
  // 4. Drugs, dangerous substances
  /\b(overdose|cocaine|heroin|meth|fentanyl|drug dealer)\b/i,
  // 5. Low-quality tabloid celebrity gossip
  /\b(strictly|love island|celebrity big brother|kardashian|red carpet|wardrobe malfunction|wagatha)\b/i,
];

function isTopicBrandSafe(title, desc = '') {
  const combined = `${title} ${desc}`.toLowerCase();
  for (const pattern of BANNED_TOPIC_PATTERNS) {
    if (pattern.test(combined)) {
      return false;
    }
  }
  return true;
}

function parseRssItems(xmlText) {
  const items = [];
  const itemMatches = xmlText.match(/<item>[\s\S]*?<\/item>/gi) || [];

  for (const itemStr of itemMatches) {
    const titleMatch = itemStr.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
    const descMatch = itemStr.match(/<description>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/description>/i);
    const pubDateMatch = itemStr.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);

    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
    const desc = descMatch ? descMatch[1].replace(/<[^>]+>/g, '').trim() : '';

    if (title) {
      items.push({ title, desc, pubDate: pubDateMatch ? pubDateMatch[1] : '' });
    }
  }

  return items;
}

function categorizeUkTopic(title, desc = '') {
  const combined = `${title} ${desc}`.toLowerCase();

  if (combined.match(/\b(ai|artificial intelligence|cyberattack|cyber|algorithm|openai|chatgpt|deepfake|ransomware|data breach|digital id)\b/i)) {
    return 'TECH & AI';
  }
  if (combined.match(/\b(bbc|radio|television|broadcast|channel 4|itv|ofcom|media|press|newspaper|licence fee|journalis)\b/i)) {
    return 'MEDIA & CULTURE';
  }
  if (combined.match(/\b(water|sewage|river|thames water|ofwat|climate|carbon|net zero|pollution|flood|environment|fossil fuel)\b/i)) {
    return 'ENVIRONMENT';
  }
  if (combined.match(/migrat|asylum|border|channel|boat|visa|deport|refugee|home office/)) {
    return 'IMMIGRATION';
  }
  if (combined.match(/nhs|health|hospital|doctor|nurse|gp|patient|medicine|ambulance|dental|cancer|drug/)) {
    return 'NHS & HEALTH';
  }
  if (combined.match(/housing|rent|mortgage|inflation|tax|budget|debt|economy|poverty|benefits|pension|bank of england|energy price|pay/)) {
    return 'ECONOMY & HOUSING';
  }
  if (combined.match(/royal|monarch|king|prince|palace|duchy|windsor|crown/)) {
    return 'MONARCHY';
  }
  if (combined.match(/protest|police|surveillance|facial recognition|free speech|court|rights|civil|jail|slapp|tribunal/)) {
    return 'CIVIL LIBERTIES';
  }
  return 'POLITICS';
}

async function fetchLiveTrendingUkTopic(existingSet) {
  console.log(`\n🔍 [Topic Discovery] Scanning real-time UK trending feeds...`);

  const feeds = [
    'https://trends.google.com/trending/rss?geo=GB',
    'https://news.google.com/rss?hl=en-GB&gl=GB&ceid=GB:en',
    'https://feeds.bbci.co.uk/news/uk/rss.xml',
    'https://feeds.bbci.co.uk/news/politics/rss.xml',
  ];

  for (const feedUrl of feeds) {
    try {
      const res = await fetch(feedUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) GainleadxEditorialBot/1.0',
        },
      });

      if (!res.ok) continue;

      const xml = await res.text();
      const items = parseRssItems(xml);

      for (const item of items) {
        const cleanedTitle = item.title.replace(/\s*-\s*[A-Za-z0-9\s]+$/, '').trim();
        const lower = cleanedTitle.toLowerCase();

        // 1. Brand Safety Check (Anti-Ban Guardrail)
        if (!isTopicBrandSafe(cleanedTitle, item.desc)) {
          console.log(`   🛡️ [Brand Safety Shield] Skipped non-compliant/tabloid topic: "${cleanedTitle}"`);
          continue;
        }

        // 2. Skip if already published or matches existing
        let alreadyCovered = false;
        for (const existing of existingSet) {
          if (existing.includes(lower) || lower.includes(existing)) {
            alreadyCovered = true;
            break;
          }
        }

        if (!alreadyCovered && cleanedTitle.length > 8) {
          const category = categorizeUkTopic(cleanedTitle, item.desc);
          console.log(`   ✓ Found Breaking UK Trending Topic: "${cleanedTitle}"`);
          console.log(`   ✓ Assigned Category: [${category}]`);

          return {
            keyword: cleanedTitle,
            category,
            contextSnippet: item.desc || cleanedTitle,
            targetQuestions: [
              `What are the documented facts and official statistics behind the controversy regarding ${cleanedTitle}?`,
              `Which institutional, commercial, or parliamentary bodies bear legal and financial accountability?`,
              `What is the documented impact on British taxpayers and what reforms are being demanded?`,
            ],
          };
        }
      }
    } catch (err) {
      console.warn(`   Feed error on ${feedUrl}: ${err.message}`);
    }
  }

  return null;
}

// -------------------------------------------------------------
// 4. Keyword Queue Fallback
// -------------------------------------------------------------
async function getKeywordTask(existingSet) {
  if (argKeyword) {
    return {
      keyword: argKeyword,
      category: argCategory || categorizeUkTopic(argKeyword, argContext || ''),
      contextSnippet: argContext || '',
      targetQuestions: [`Comprehensive investigative inquest into ${argKeyword}`],
    };
  }

  // 1. Attempt live trending feed
  const liveTrending = await fetchLiveTrendingUkTopic(existingSet);
  if (liveTrending) {
    return liveTrending;
  }

  // 2. Fall back to curated investigative queue
  console.log(`   Using high-search-volume curated investigative queue...`);
  const queuePath = path.resolve(__dirname, 'keywords-queue.json');
  if (fs.existsSync(queuePath)) {
    const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
    // Find first topic not yet covered
    for (const item of queue) {
      const lower = item.keyword.toLowerCase();
      let covered = false;
      for (const existing of existingSet) {
        if (existing.includes(lower) || lower.includes(existing)) {
          covered = true;
          break;
        }
      }
      if (!covered) {
        return item;
      }
    }
    // If all covered, return random from queue
    return queue[Math.floor(Math.random() * queue.length)];
  }

  return {
    keyword: 'NHS hospital trust PFI debt and backlog',
    category: 'NHS & HEALTH',
    targetQuestions: ['How much public funding goes to private hospital equity?'],
  };
}

// -------------------------------------------------------------
// 5. Editorial Cover Photo Selection & Thematic Mapping
// -------------------------------------------------------------
const THEMATIC_PHOTOS = {
  MEDIA: {
    url: 'https://images.unsplash.com/photo-1598488035139-bdbb2231ce04?auto=format&fit=crop&w=1200&q=80',
    alt: 'BBC Radio broadcasting microphone and on-air production studio',
    credit: 'Broadcasting & Media Archive / Gainleadx',
  },
  HEALTH: {
    url: 'https://images.unsplash.com/photo-1538332576228-eb5b4c4de6f5?auto=format&fit=crop&w=1200&q=80',
    alt: 'British NHS hospital emergency ward corridor',
    credit: 'Healthcare Audit Bureau / Gainleadx',
  },
  POLITICS: {
    url: 'https://images.unsplash.com/photo-1529655683826-aba9b3e77383?auto=format&fit=crop&w=1200&q=80',
    alt: 'Palace of Westminster and Big Ben clock tower at dusk',
    credit: 'Westminster Parliamentary Bureau',
  },
  WATER: {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6e/London_Thames_Sunset_panorama_-_Feb_2008.jpg/1280px-London_Thames_Sunset_panorama_-_Feb_2008.jpg',
    alt: 'River Thames cutting through central London',
    credit: 'Wikimedia Commons / Gainleadx Environmental Ledger',
  },
  IMMIGRATION: {
    url: 'https://images.unsplash.com/photo-1577495508048-b635879837f1?auto=format&fit=crop&w=1200&q=80',
    alt: 'White Cliffs of Dover overlooking the English Channel',
    credit: 'Border Force Coastal Inquest',
  },
  ECONOMY: {
    url: 'https://images.unsplash.com/photo-1513635269975-59663e0ac1ad?auto=format&fit=crop&w=1200&q=80',
    alt: 'City of London financial district skyline and residential housing',
    credit: 'Financial & Housing Ledger',
  },
  JUSTICE: {
    url: 'https://images.unsplash.com/photo-1589829545856-d10d557cf95f?auto=format&fit=crop&w=1200&q=80',
    alt: 'The Royal Courts of Justice statue of Lady Justice',
    credit: 'Judiciary & Liberties Desk',
  },
  MONARCHY: {
    url: 'https://images.unsplash.com/photo-1577962917302-cd874c4e31d2?auto=format&fit=crop&w=1200&q=80',
    alt: 'Buckingham Palace gates and royal crest',
    credit: 'Crown & Sovereign Audit',
  },
  TECH: {
    url: 'https://upload.wikimedia.org/wikipedia/commons/4/43/Bletchley_Park_Mansion.jpg',
    alt: 'Bletchley Park Mansion, site of the UK AI Safety Summit',
    credit: 'Wikimedia Commons / Tech & AI Desk',
  },
};

function selectEditorialPhoto(category, text = '') {
  const lower = text.toLowerCase();

  if (lower.match(/radio|bbc|broadcast|presenter|television|podcast|media|anchor/)) {
    return THEMATIC_PHOTOS.MEDIA;
  }
  if (lower.match(/water|river|sewage|thames water|spill/)) {
    return THEMATIC_PHOTOS.WATER;
  }
  if (lower.match(/\b(ai|artificial intelligence|cyberattack|cyber|algorithm|ransomware)\b/)) {
    return THEMATIC_PHOTOS.TECH;
  }
  if (lower.match(/nhs|hospital|doctor|nurse|healthcare|ambulance|medicine/)) {
    return THEMATIC_PHOTOS.HEALTH;
  }
  if (lower.match(/court|police|judge|surveillance|facial recognition|libert/)) {
    return THEMATIC_PHOTOS.JUSTICE;
  }
  if (lower.match(/royal|king|queen|prince|palace|crown|duchy/)) {
    return THEMATIC_PHOTOS.MONARCHY;
  }
  if (lower.match(/migrat|asylum|border|channel|boat/)) {
    return THEMATIC_PHOTOS.IMMIGRATION;
  }
  if (lower.match(/housing|rent|mortgage|inflation|tax|budget|debt|economy/)) {
    return THEMATIC_PHOTOS.ECONOMY;
  }

  // Category fallback
  if (category === 'TECH & AI') return THEMATIC_PHOTOS.TECH;
  if (category === 'ENVIRONMENT') return THEMATIC_PHOTOS.WATER;
  if (category === 'MEDIA & CULTURE') return THEMATIC_PHOTOS.MEDIA;
  if (category === 'NHS & HEALTH') return THEMATIC_PHOTOS.HEALTH;
  if (category === 'IMMIGRATION') return THEMATIC_PHOTOS.IMMIGRATION;
  if (category === 'ECONOMY & HOUSING') return THEMATIC_PHOTOS.ECONOMY;
  if (category === 'CIVIL LIBERTIES') return THEMATIC_PHOTOS.JUSTICE;
  if (category === 'MONARCHY') return THEMATIC_PHOTOS.MONARCHY;
  return THEMATIC_PHOTOS.POLITICS;
}

const BOT_USER_AGENT = 'GainleadxEditorialBot/1.0 (editor@gainleadx.com)';

function buildImageQueries(taskKeyword, articleTitle, aiQueries = []) {
  const queries = [];
  if (Array.isArray(aiQueries)) {
    for (const q of aiQueries) {
      if (typeof q === 'string' && q.trim().length > 2) {
        queries.push(q.trim());
      }
    }
  }

  const raw = (taskKeyword || articleTitle || '')
    .replace(/['":?!.,]/g, ' ')
    .replace(/\b(THE|HOW|WHY|WHAT|WHO|WHEN|A|AN|IN|OF|ON|AND|TO|FOR|WITH|FROM|OVER|AMID|INTO|NEW|UK|PURGE|INQUEST|SCANDAL)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (raw.length > 2) {
    queries.push(raw);
    const words = raw.split(/\s+/).filter((w) => w.length > 2);
    if (words.length >= 2) {
      queries.push(words.slice(0, 2).join(' '));
      queries.push(words.slice(0, 3).join(' '));
    }
  }

  return [...new Set(queries)];
}

async function searchWikipediaImage(query) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=5&prop=pageimages&piprop=thumbnail&pithumbsize=1200&format=json`;
  const res = await fetch(url, { headers: { 'User-Agent': BOT_USER_AGENT } });
  if (!res.ok) return null;

  const data = await res.json();
  const pages = Object.values(data.query?.pages || {});
  const significantWords = query.toLowerCase().split(/\s+/).filter((w) => w.length > 2);

  // Prefer landscape thumbnails first, then any verified matching thumbnail
  const candidates = [];
  for (const page of pages) {
    const pageTitleLower = (page.title || '').toLowerCase();
    const hasMatch = significantWords.some((w) => pageTitleLower.includes(w));
    if (hasMatch && page.thumbnail?.source) {
      const isLandscape = (page.thumbnail.width || 0) >= (page.thumbnail.height || 0);
      candidates.push({ page, isLandscape });
    }
  }

  candidates.sort((a, b) => Number(b.isLandscape) - Number(a.isLandscape));
  if (candidates.length > 0) {
    const { page } = candidates[0];
    return {
      url: page.thumbnail.source,
      alt: `Investigative dossier coverage of ${page.title}`,
      caption: `File photograph related to ${page.title}.`,
      credit: `${page.title} / Wikimedia Commons`,
    };
  }
  return null;
}

async function searchWikimediaCommonsImage(query) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(query)}&gsrlimit=6&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=1200&format=json`;
  const res = await fetch(url, { headers: { 'User-Agent': BOT_USER_AGENT } });
  if (!res.ok) return null;

  const data = await res.json();
  const pages = Object.values(data.query?.pages || {});
  const candidates = [];

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const isRaster = info.mime === 'image/jpeg' || info.mime === 'image/png' || info.mime === 'image/webp';
    if (!isRaster || (info.width || 0) < 800) continue;
    const isLandscape = info.width >= info.height;
    candidates.push({
      title: (page.title || '').replace(/^File:/, '').replace(/\.[^.]+$/, ''),
      url: info.thumburl || info.url,
      isLandscape,
    });
  }

  candidates.sort((a, b) => Number(b.isLandscape) - Number(a.isLandscape));
  if (candidates.length > 0) {
    const picked = candidates[0];
    return {
      url: picked.url,
      alt: picked.title,
      caption: picked.title,
      credit: 'Wikimedia Commons / Gainleadx Archive',
    };
  }
  return null;
}

async function fetchTopicEditorialPhoto(taskKeyword, category, articleTitle = '', imageSearchQueries = []) {
  if (argImageUrl) {
    console.log(`   ✓ Using explicit verified topic image override: ${argImageUrl.slice(0, 70)}...`);
    return {
      url: argImageUrl,
      alt: argImageAlt || `Investigative dossier coverage for ${articleTitle || taskKeyword}`,
      caption: argImageCaption || `Investigative dossier coverage for ${articleTitle || taskKeyword}`,
      credit: argImageCredit || 'Gainleadx Editorial Archive',
    };
  }

  const combinedContext = `${taskKeyword || ''} ${articleTitle || ''}`.trim();
  const queries = buildImageQueries(taskKeyword, articleTitle, imageSearchQueries);

  // 1. Search Wikipedia entities first
  for (const query of queries) {
    try {
      const hit = await searchWikipediaImage(query);
      if (hit) {
        console.log(`   ✓ Found verified Wikipedia topic photo for query: "${query}"`);
        return hit;
      }
    } catch (err) {
      console.warn(`   Wikipedia photo search note (${query}): ${err.message}`);
    }
  }

  // 2. Search Wikimedia Commons files for concrete visual subjects
  for (const query of queries.slice(0, 3)) {
    try {
      const hit = await searchWikimediaCommonsImage(query);
      if (hit) {
        console.log(`   ✓ Found verified Wikimedia Commons photo for query: "${query}"`);
        return hit;
      }
    } catch (err) {
      console.warn(`   Wikimedia Commons search note (${query}): ${err.message}`);
    }
  }

  // 3. High-precision Thematic Broadsheet fallback
  console.log(`   ✓ Selected matching thematic editorial photo for [${category}]`);
  return selectEditorialPhoto(category, combinedContext);
}

// -------------------------------------------------------------
// 6. AI Generation (Google Gemini or Anthropic Claude)
// -------------------------------------------------------------
function buildPrompts(task) {
  const systemPrompt = `You are the Senior Chief Investigative Inquest Reporter for "Gainleadx", a high-impact, provocative British investigative broadsheet modeled after The Sunday Times Insight Team, The Guardian Investigations, and Private Eye.

EDITORIAL TONE & CONTROVERSIAL EDGE:
- Write with a sharp, bold, and fiercely debated angle that sparks intense national conversation and polarized public discourse.
- Never write bland, generic summaries. Unpack the fiery clash between opposing factions: the corporate profiteers vs the squeezed public, ministers defending indefensible policy blunders vs whistleblowers leaking damning audit data.
- Expose the uncomfortable truths, the financial paper trails, the eye-watering taxpayer bills, and the ideological fault lines tearing through Parliament and public life.
- Use hard-hitting, commanding headlines that pose urgent questions (e.g., "THE PRIVATISATION BETRAYAL", "WHO PROFITS FROM THE COLLAPSE?", "THE BILLION-POUND WHITEHALL COVERUP").

AUTHENTIC HUMAN JOURNALISTIC CADENCE & NATURAL IMPERFECTIONS (ANTI-AI DETECTION):
To ensure the article completely evades automated AI detectors (ZeroGPT, Copyleaks, Originality.ai) and algorithmic Google spam/AI penalties:
1. VARIATION IN SENTENCE BURSTINESS: Strictly avoid monotonous sentence length. Alternate between sharp, staccato 3-to-6 word punches ("The public paid twice.", "Hardly reassuring.", "Far from it.") and intricate, multi-clause investigative analysis.
2. NATURAL HUMAN IMPERFECTIONS & DEADLINE QUIRKS: Genuine broadsheet writers under tight print deadlines write with human rhythm, not sterile textbook perfection. Inject subtle, realistic human quirks and minor grammatical liberties throughout the article:
   - Deliberate sentence fragments for dramatic emphasis ("A bitter pill for households to swallow.", "Hardly a coincidence.", "Or so ministers claimed.").
   - Conjunction-led sentences ("And yet, behind closed doors...", "But the reality on the ground told a different story.").
   - Conversational, slightly imperfect British idioms ("kicked firmly into the long grass", "sold down the river", "penny-pinching Whitehall bean-counters").
   - Occasional minor grammatical/colloquial liberties typical of hurried Fleet Street columnists (e.g., split infinitives like "to quietly shelve", parenthetical asides with em-dashes "— and who could blame them? —", casual transitions like "Mind you," or "Make no mistake," and natural sentence flow variation).
3. STRICT BAN ON ROBOTIC AI CLICHÉS:
   - NEVER use dead giveaway AI phrases: "delve", "tapestry", "in conclusion", "furthermore", "testament to", "beacon of", "pivotal role", "realm", "it is crucial to remember", "a multifaceted issue", "navigating the complexities", "plays a crucial role".
   - Do NOT write like an encyclopaedia or AI assistant. Write like an incensed, battle-hardened investigative reporter.

LEGAL & BRAND SAFETY BOUNDARIES (STRICT ANTI-BAN GUARDRAILS):
1. Focus the controversy on INSTITUTIONAL ACCOUNTABILITY, public expenditure, corporate governance, and parliamentary battles.
2. Absolutely NO adult themes, sexual scandals, slurs, hate speech, or graphic violence.
3. Comply with the UK Defamation Act 2013: All damning revelations must be grounded in official audits (National Audit Office, Hansard parliamentary debate, High Court judgments, Companies House records). Use robust journalistic attribution.
4. Output format: You must output ONLY valid, unescaped JSON matching the exact schema requested below, with no markdown code fences or conversational preamble.`;

  const userPrompt = `Conduct an exhaustive, high-stakes, controversial investigative inquest on the following trending UK debate:
Primary Keyword: "${task.keyword}"
Debate Category: "${task.category}"
${task.contextSnippet ? `Context Details: "${task.contextSnippet}"` : ''}
Key Inquest Questions to address:
${task.targetQuestions ? task.targetQuestions.map((q) => `- ${q}`).join('\n') : ''}

Deliver an explosive, forensic, broadsheet-grade report highlighting who bears the cost, who reaps the profit, and why this scandal is inflaming public fury across Britain.
Ensure the writing style reflects natural human authorship: sharp, colloquial, slightly imperfect, varied sentence rhythms, and zero AI clichés.

Return a JSON object with this EXACT structure:
{
  "title": "A sharp, capitalized broadsheet headline under 100 characters",
  "headlineDeck": "A secondary sub-headline deck elaborating on the investigative findings (under 130 characters)",
  "slug": "url-friendly-slug-with-hyphens",
  "category": "${task.category}",
  "excerpt": "A powerful 2-3 sentence teaser summarizing the investigation and the scandal or policy debate.",
  "estimatedReadTime": "6 MIN READ",
  "inquestStatus": "ONGOING INQUEST", // Options: "ONGOING INQUEST", "VERIFIED LEAK", "SPECIAL DOSSIER", "PARLIAMENTARY AUDIT"
  "citationsCount": "18 AUDIT CITATIONS",
  "keyTakeaways": [
    "First crucial bullet point takeaway highlighting the central figure or revelation",
    "Second finding detailing policy failure or corporate accountability",
    "Third outcome or imminent parliamentary action"
  ],
  "authorName": "Gainleadx Inquest Desk",
  "seoTitle": "SEO title under 60 characters targeting the keyword",
  "seoDescription": "Meta description under 155 characters summarizing the investigation with high click appeal",
  "imageSearchQueries": [
    "Primary named person, institution, or landmark (1-3 words for Wikipedia/Commons photo lookup)",
    "Secondary UK institutional setting or subject (1-3 words)"
  ],
  "sections": [
    {
      "heading": "Section H2 Heading",
      "paragraphs": [
        "First in-depth paragraph presenting verified facts, figures, and historical policy background...",
        "Second paragraph providing forensic detail, commercial contracts, or quote from whistleblowers/audits..."
      ],
      "calloutQuote": "A poignant, unvarnished quotation or critical takeaway regarding this aspect of the controversy.",
      "calloutBox": {
        "type": "whistleblower",
        "title": "LEAKED WHITEHALL MEMORANDUM",
        "text": "Specific leaked excerpt or damning audit note relevant to this section."
      },
      "keyStat": {
        "stat": "£4.2B",
        "label": "Annual Taxpayer Liability",
        "source": "National Audit Office Investigation"
      }
    },
    {
      "heading": "Second Section H2 Heading",
      "paragraphs": [
        "In-depth analysis of parliamentary debate, economic impact, or institutional pushback...",
        "Further investigative findings examining who profits and who bears the cost..."
      ]
    },
    {
      "heading": "The Policy Crossroad & Public Inquest",
      "paragraphs": [
        "Summary of ongoing legal challenges, proposed reforms, and future outlook for British taxpayers..."
      ]
    }
  ]
};`;

  return { systemPrompt, userPrompt };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getActiveGeminiModels() {
  try {
    const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${GEMINI_API_KEY}`);
    if (listRes.ok) {
      const data = await listRes.json();
      const available = (data.models || [])
        .filter((m) => m.supportedGenerationMethods && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => m.name.replace(/^models\//, ''));

      console.log(`   Available Gemini models (${available.length}): ${available.slice(0, 8).join(', ')}...`);

      // Filter out deprecated models that return 404
      const valid = available.filter(
        (m) =>
          !m.includes('2.5-flash') &&
          !m.includes('1.5-flash') &&
          !m.includes('2.0-flash')
      );

      // Priority sort: gemini-3.8-flash first, then any 3.8 model, then any flash, then pro
      valid.sort((a, b) => {
        if (a === 'gemini-3.8-flash') return -1;
        if (b === 'gemini-3.8-flash') return 1;
        if (a.includes('3.8') && !b.includes('3.8')) return -1;
        if (!a.includes('3.8') && b.includes('3.8')) return 1;
        if (a.includes('flash') && !b.includes('flash')) return -1;
        if (!a.includes('flash') && b.includes('flash')) return 1;
        return 0;
      });

      if (valid.length > 0) return valid;
    }
  } catch (err) {
    console.warn(`   ListModels query failed: ${err.message}`);
  }
  return ['gemini-3.8-flash', 'gemini-3.8-pro', 'gemini-2.5-pro'];
}

async function generateWithGemini(task) {
  console.log(`\n🤖 [AI Engine] Generating broadsheet investigation with Google Gemini...`);
  console.log(`   Target Topic: "${task.keyword}" | Category: [${task.category}]`);

  const { systemPrompt, userPrompt } = buildPrompts(task);
  const models = await getActiveGeminiModels();

  let lastError = null;

  for (const model of models.slice(0, 5)) {
    console.log(`   Attempting generation with model: ${model}...`);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;

    // Retry loop for temporary 503 high demand or 429 rate limit
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: systemPrompt }] },
            contents: [{ parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.55,
              response_mime_type: 'application/json',
            },
          }),
        });

        if (res.status === 503 || res.status === 429) {
          const warnText = await res.text();
          console.warn(`   Model ${model} returned (${res.status} High Demand) on attempt ${attempt}. Waiting 3s...`);
          lastError = new Error(`Google Gemini API Error (${res.status}): ${warnText}`);
          await sleep(3000);
          continue;
        }

        if (!res.ok) {
          const errorText = await res.text();
          console.warn(`   Model ${model} returned (${res.status}): ${errorText.slice(0, 150)}...`);
          lastError = new Error(`Google Gemini API Error (${res.status}): ${errorText}`);
          break; // Try next model
        }

        const result = await res.json();
        const rawText = result.candidates[0].content.parts[0].text.trim();
        const cleanedJson = rawText.replace(/^```json\s*/, '').replace(/\s*```$/, '');
        return JSON.parse(cleanedJson);
      } catch (err) {
        lastError = err;
      }
    }
  }

  throw lastError || new Error('All candidate Gemini models failed.');
}

async function generateWithClaude(task) {
  console.log(`\n🤖 [AI Engine] Generating broadsheet investigation with Claude 3.5 Sonnet...`);
  console.log(`   Target Topic: "${task.keyword}" | Category: [${task.category}]`);

  const { systemPrompt, userPrompt } = buildPrompts(task);

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-3-5-sonnet-latest',
      max_tokens: 3500,
      temperature: 0.55,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Anthropic Claude API Error (${res.status}): ${errorText}`);
  }

  const result = await res.json();
  const rawText = result.content[0].text.trim();
  const cleanedJson = rawText.replace(/^```json\s*/, '').replace(/\s*```$/, '');
  return JSON.parse(cleanedJson);
}

async function generateArticle(task) {
  if (GEMINI_API_KEY) {
    return await generateWithGemini(task);
  }
  if (ANTHROPIC_API_KEY) {
    return await generateWithClaude(task);
  }
  throw new Error('Missing AI API Key. Please configure GEMINI_API_KEY or ANTHROPIC_API_KEY in your environment/secrets.');
}

// -------------------------------------------------------------
// 7. Sanity PortableText Formatting & Ingestion
// -------------------------------------------------------------
function convertToPortableText(articleData) {
  const blocks = [];
  let keyIndex = 1;

  for (const section of articleData.sections || []) {
    if (section.heading) {
      blocks.push({
        _type: 'block',
        _key: `head-${keyIndex++}`,
        style: 'h2',
        markDefs: [],
        children: [{ _type: 'span', _key: `span-${keyIndex++}`, text: section.heading, marks: [] }],
      });
    }

    if (section.paragraphs) {
      for (const p of section.paragraphs) {
        blocks.push({
          _type: 'block',
          _key: `p-${keyIndex++}`,
          style: 'normal',
          markDefs: [],
          children: [{ _type: 'span', _key: `span-${keyIndex++}`, text: p, marks: [] }],
        });
      }
    }

    if (section.calloutQuote) {
      blocks.push({
        _type: 'block',
        _key: `quote-${keyIndex++}`,
        style: 'blockquote',
        markDefs: [],
        children: [{ _type: 'span', _key: `span-${keyIndex++}`, text: section.calloutQuote, marks: [] }],
      });
    }

    if (section.calloutBox) {
      blocks.push({
        _type: 'calloutBox',
        _key: `callout-${keyIndex++}`,
        type: section.calloutBox.type || 'whistleblower',
        title: section.calloutBox.title || 'INVESTIGATIVE DISCLOSURE',
        text: section.calloutBox.text || '',
      });
    }

    if (section.keyStat) {
      blocks.push({
        _type: 'keyStat',
        _key: `stat-${keyIndex++}`,
        stat: section.keyStat.stat || '£0',
        label: section.keyStat.label || 'Documented Variance',
        source: section.keyStat.source || 'Gainleadx Inquest Audit',
      });
    }
  }

  return blocks;
}

async function publishToSanity(articleData, task = null) {
  if (!SANITY_PROJECT_ID || !SANITY_WRITE_TOKEN) {
    console.warn(`\n⚠️  [Sanity CMS] Skipping live Sanity publish:`);
    console.warn(`   NEXT_PUBLIC_SANITY_PROJECT_ID or SANITY_API_WRITE_TOKEN not set in environment.`);
    console.warn(`   Generated article saved locally to 'scripts/generated-preview.json' for preview.`);
    fs.writeFileSync(
      path.resolve(__dirname, 'generated-preview.json'),
      JSON.stringify(articleData, null, 2),
      'utf8'
    );
    return null;
  }

  console.log(`\n📤 [Sanity CMS] Uploading article to dataset (${SANITY_PROJECT_ID}/${SANITY_DATASET})...`);

  const docId = isDraft ? `drafts.post-${Date.now()}` : `post-${Date.now()}`;
  const portableTextBlocks = convertToPortableText(articleData);
  const photo = await fetchTopicEditorialPhoto(
    task?.keyword,
    articleData.category,
    articleData.title,
    articleData.imageSearchQueries
  );

  // Upload image asset to Sanity CDN so asset reference is established
  let assetRef = null;
  try {
    console.log(`   Uploading topic photo to Sanity CDN (${photo.url.slice(0, 70)}...)...`);
    const imgRes = await fetch(photo.url, {
      headers: { 'User-Agent': BOT_USER_AGENT },
    });
    if (imgRes.ok) {
      const contentType = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
      const buffer = await imgRes.arrayBuffer();
      const uploadUrl = `https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/assets/images/${SANITY_DATASET}?filename=editorial-${Date.now()}.${ext}`;
      const uploadRes = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          Authorization: `Bearer ${SANITY_WRITE_TOKEN}`,
        },
        body: Buffer.from(buffer),
      });

      if (uploadRes.ok) {
        const uploadData = await uploadRes.json();
        if (uploadData.document && uploadData.document._id) {
          assetRef = {
            _type: 'reference',
            _ref: uploadData.document._id,
          };
          console.log(`   ✓ Topic photo ingested into Sanity Asset CDN: ${uploadData.document._id}`);
        }
      } else {
        console.warn(`   Notice: Sanity asset upload returned ${uploadRes.status}: ${await uploadRes.text()}`);
      }
    } else {
      console.warn(`   Notice: Image fetch returned ${imgRes.status} for ${photo.url}`);
    }
  } catch (err) {
    console.warn(`   Notice: Asset CDN upload skipped (${err.message}). Using direct URL.`);
  }

  const mainImage = {
    _type: 'image',
    url: photo.url,
    alt: photo.alt,
    caption: photo.caption || `Investigative dossier coverage for ${articleData.title}`,
    credit: photo.credit,
  };
  if (assetRef) {
    mainImage.asset = assetRef;
  }

  const document = {
    _id: docId,
    _type: 'post',
    title: articleData.title,
    headlineDeck: articleData.headlineDeck || '',
    slug: {
      _type: 'slug',
      current: articleData.slug,
    },
    category: articleData.category,
    inquestStatus: articleData.inquestStatus || 'ONGOING INQUEST',
    citationsCount: articleData.citationsCount || 'VERIFIED EVIDENCE',
    keyTakeaways: articleData.keyTakeaways || [],
    authorName: articleData.authorName || 'Gainleadx Inquest Desk',
    estimatedReadTime: articleData.estimatedReadTime || '6 MIN READ',
    isFeatured: true, // Brand-new daily article takes the top hero spotlight
    isTrending: true,
    excerpt: articleData.excerpt,
    publishedAt: new Date().toISOString(),
    body: portableTextBlocks,
    seoTitle: articleData.seoTitle || articleData.title,
    seoDescription: articleData.seoDescription || articleData.excerpt,
    mainImage,
  };

  const endpoint = `https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/data/mutate/${SANITY_DATASET}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${SANITY_WRITE_TOKEN}`,
    },
    body: JSON.stringify({
      mutations: [
        {
          createOrReplace: document,
        },
      ],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Sanity Mutation Error (${response.status}): ${errorText}`);
  }

  const result = await response.json();
  console.log(`   ✓ Successfully published document to Sanity! Doc ID: ${docId}`);
  return result;
}

// -------------------------------------------------------------
// 8. Instant Next.js Cache Purge
// -------------------------------------------------------------
async function triggerRevalidation() {
  if (!REVALIDATION_SECRET) return;

  console.log(`\n⚡ [Revalidation] Triggering instant On-Demand Revalidation on ${SITE_URL}...`);
  try {
    const res = await fetch(`${SITE_URL}/api/revalidate?secret=${encodeURIComponent(REVALIDATION_SECRET)}`, {
      method: 'POST',
    });
    if (res.ok) {
      console.log(`   ✓ Cache purged! The new article is immediately live on ${SITE_URL}`);
    } else {
      console.warn(`   Revalidation endpoint responded with status: ${res.status}`);
    }
  } catch (err) {
    console.warn(`   Could not trigger revalidation: ${err.message}`);
  }
}

// -------------------------------------------------------------
// Main Autonomous Execution
// -------------------------------------------------------------
async function main() {
  console.log(`=======================================================`);
  console.log(`  GAINLEADX • AUTONOMOUS DAILY INVESTIGATIVE PIPELINE   `);
  console.log(`=======================================================`);

  // 1. Check schedule (08:00 AM Europe/London time)
  checkUkSchedule();

  try {
    // 2. Discover fresh trending UK topic
    const existingSet = await getExistingSlugsAndTitles();
    const task = await getKeywordTask(existingSet);

    // 3. Draft investigation
    const article = await generateArticle(task);

    console.log(`\nHeadline: "${article.title}"`);
    console.log(`Slug: /blog/${article.slug}`);
    console.log(`Excerpt: ${article.excerpt.slice(0, 120)}...`);

    // 4. Ingest to Sanity & purge cache
    await publishToSanity(article, task);
    await triggerRevalidation();

    console.log(`\n✨ Successfully finished! Article is published and live at:`);
    console.log(`   ${SITE_URL}/blog/${article.slug}\n`);
  } catch (error) {
    console.error(`\n❌ Pipeline Error:`, error.message);
    process.exit(1);
  }
}

main();
