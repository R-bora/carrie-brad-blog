const SANITY_PROJECT_ID = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID || '7vlmtiag';
const SANITY_DATASET = process.env.NEXT_PUBLIC_SANITY_DATASET || 'production';
const SANITY_API_VERSION = process.env.NEXT_PUBLIC_SANITY_API_VERSION || '2024-05-01';
const SANITY_WRITE_TOKEN = process.env.SANITY_API_WRITE_TOKEN;
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://gainleadx.com';
const REVALIDATION_SECRET = process.env.REVALIDATION_SECRET;

function classifyPost(title = '', slug = '') {
  const combined = `${title} ${slug}`.toLowerCase();

  if (combined.match(/\b(ai|cyberattack|cyber|dwp breach|burnham.*ai|artificial intelligence)\b/)) {
    return 'TECH & AI';
  }
  if (combined.match(/\b(bbc|radio|broadcast|television|media|licence fee)\b/)) {
    return 'MEDIA & CULTURE';
  }
  if (combined.match(/\b(sewage|water|river|thames|pollution|climate|environment)\b/)) {
    return 'ENVIRONMENT';
  }
  if (combined.match(/migrat|asylum|border|channel|boat|visa/)) {
    return 'IMMIGRATION';
  }
  if (combined.match(/nhs|health|hospital|doctor|nurse/)) {
    return 'NHS & HEALTH';
  }
  if (combined.match(/housing|rent|mortgage|inflation|tax|budget|debt|economy|benefit/)) {
    return 'ECONOMY & HOUSING';
  }
  if (combined.match(/protest|police|surveillance|facial recognition|court|civil/)) {
    return 'CIVIL LIBERTIES';
  }
  if (combined.match(/royal|monarch|king|prince|palace|duchy|crown/)) {
    return 'MONARCHY';
  }
  return 'POLITICS';
}

async function recategorizePosts() {
  if (!SANITY_WRITE_TOKEN) {
    console.error('❌ SANITY_API_WRITE_TOKEN missing.');
    process.exit(1);
  }

  const query = encodeURIComponent('*[_type == "post"]{ _id, title, "slug": slug.current, category }');
  const getUrl = `https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/data/query/${SANITY_DATASET}?query=${query}`;

  const res = await fetch(getUrl);
  if (!res.ok) {
    throw new Error(`Sanity query failed: ${await res.text()}`);
  }

  const { result: posts } = await res.json();
  const mutations = [];

  for (const post of posts || []) {
    const nextCategory = classifyPost(post.title, post.slug);
    if (post.category !== nextCategory) {
      console.log(`Updating [${post._id}] "${post.title}": ${post.category} -> ${nextCategory}`);
      mutations.push({
        patch: {
          id: post._id,
          set: { category: nextCategory },
        },
      });
    } else {
      console.log(`Keeping [${post._id}] "${post.title}": ${post.category}`);
    }
  }

  if (mutations.length > 0) {
    const mutateUrl = `https://${SANITY_PROJECT_ID}.api.sanity.io/v${SANITY_API_VERSION}/data/mutate/${SANITY_DATASET}`;
    const mutateRes = await fetch(mutateUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${SANITY_WRITE_TOKEN}`,
      },
      body: JSON.stringify({ mutations }),
    });

    if (!mutateRes.ok) {
      throw new Error(`Mutation failed: ${await mutateRes.text()}`);
    }
    console.log(`✓ Updated ${mutations.length} post category assignment(s) in Sanity.`);
  } else {
    console.log('✓ All posts already have accurate categories.');
  }

  if (REVALIDATION_SECRET) {
    console.log('Purging Next.js cache...');
    await fetch(`${SITE_URL}/api/revalidate?secret=${encodeURIComponent(REVALIDATION_SECRET)}`, {
      method: 'POST',
    });
    console.log('✓ Cache purged!');
  }
}

recategorizePosts().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
