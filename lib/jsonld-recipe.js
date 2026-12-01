// Extracts a recipe from a page's schema.org JSON-LD markup
// (<script type="application/ld+json"> with "@type": "Recipe").
// Most recipe sites publish a complete, accurate recipe this way.
import { cleanTags, cleanText, ingredientToText, normalizeMealType, stripTags } from './recipes.js';
import { blockToList } from './parse.js';
import { truncateHtml, asciiLower, markBlockBreaks } from './html-text.js';

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', bull: '•', middot: '·' };

export function decodeEntities(text) {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)); } catch { return ''; }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(parseInt(dec, 10)); } catch { return ''; }
    })
    .replace(/&([a-z]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
}

// "PT1H30M" -> "1 hour 30 minutes", "P1DT2H" -> "1 day 2 hours"
export function isoDurationToText(iso) {
  const m = /^P(?!$)(?:(\d+(?:\.\d+)?)D)?(?:T(?!$)(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:([\d.]+)S)?)?$/.exec(String(iso || '').trim());
  if (!m) return '';
  const parts = [];
  if (m[1]) parts.push(`${m[1]} day${m[1] !== '1' ? 's' : ''}`);
  if (m[2]) parts.push(`${m[2]} hour${m[2] !== '1' ? 's' : ''}`);
  if (m[3]) parts.push(`${m[3]} minute${m[3] !== '1' ? 's' : ''}`);
  if (m[4] && parseFloat(m[4]) >= 1) parts.push(`${Math.round(parseFloat(m[4]))} seconds`);
  return parts.join(' ');
}

// Entities are decoded first (so &lt;script&gt; becomes a real tag), then any
// markup is stripped and the text is capped: this is where untrusted page data
// enters the recipe object.
const asText = (v) => cleanText(decodeEntities(typeof v === 'string' ? v : (v && v.name) || ''), 1000);
const firstOr = (v) => (Array.isArray(v) ? v[0] : v);

// Some publishers put a whole HTML list (or a numbered text block) in one
// string. Recover the boundaries before stripping tags or capping each item.
function listItems(text, maxChars = 1000) {
  const lines = stripTags(markBlockBreaks(decodeEntities(text)))
    .replace(/\r/g, '\n').replace(/[^\S\n]+/g, ' ');
  return blockToList(lines).map((s) => s.slice(0, maxChars).trim());
}

export function ingredientsToList(raw) {
  return (Array.isArray(raw) ? raw : [raw]).flatMap((item) => listItems(ingredientToText(item), 1000));
}

// Flattens recipeInstructions: string | string[] | HowToStep[] | HowToSection[]
export function instructionsToList(raw) {
  const out = [];
  const walk = (node) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node === 'string') {
      // Keep long lumped paragraphs intact here so Groq sees the whole method
      // and splits it into individual steps; normalizeIncomingRecipe caps saved steps.
      for (const step of listItems(node, 12000)) out.push(step);
      return;
    }
    if (typeof node !== 'object') return;
    // A HowToSection has a name AND a list of steps. The steps are the
    // content, so look inside it before treating its name as a step. A step
    // that has its own text is still a step.
    if (typeof node.text !== 'string' && Array.isArray(node.itemListElement)) {
      node.itemListElement.forEach(walk);
      return;
    }
    if (typeof node.text === 'string' || typeof node.name === 'string') {
      walk(node.text || node.name);
      return;
    }
  };
  walk(raw);
  return out;
}

function findRecipeNode(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findRecipeNode(item);
      if (found) return found;
    }
    return null;
  }
  const types = node['@type'];
  const typeList = Array.isArray(types) ? types : (types ? [types] : []);
  if (typeList.some((t) => String(t).toLowerCase() === 'recipe')) return node;
  if (Array.isArray(node['@graph'])) {
    for (const item of node['@graph']) {
      const found = findRecipeNode(item);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Maps a schema.org Recipe node to the app's recipe shape.
 * Returns null when there is no title or no ingredients. The page's own
 * image URL is deliberately NOT used (it is copyrighted); photos still
 * come from Unsplash.
 */
export function recipeFromJsonLd(node) {
  if (!node) return null;

  const title = asText(node.name);
  const ingredients = ingredientsToList(node.recipeIngredient);
  if (!title || !ingredients.length) return null;

  const instructions = instructionsToList(node.recipeInstructions);

  const servings = asText(firstOr(node.recipeYield));

  const keywords = Array.isArray(node.keywords) ? node.keywords.join(', ') : String(node.keywords || '');
  const categories = Array.isArray(node.recipeCategory) ? node.recipeCategory.join(', ') : String(node.recipeCategory || '');
  const tags = cleanTags(
    [...keywords.split(/[,;]/), ...categories.split(/[,;]/)].map((t) => t.trim()).filter(Boolean),
    10
  );

  // author and recipeCuisine are often arrays (or arrays of { name }); the
  // old code gave '' for those and left notes like "From ." behind.
  const namesOf = (v) => (Array.isArray(v) ? v : [v]).map((x) => asText(x)).filter(Boolean).join(', ');
  const notesBits = [];
  const cuisine = namesOf(node.recipeCuisine);
  const author = namesOf(node.author);
  if (cuisine) notesBits.push(`Cuisine: ${cuisine}.`);
  if (author) notesBits.push(`From ${author}.`);

  return {
    title: title.slice(0, 200),
    description: asText(node.description).slice(0, 500),
    ingredients: ingredients.slice(0, 100),
    instructions: instructions.slice(0, 100),
    prepTime: isoDurationToText(node.prepTime).slice(0, 40),
    cookTime: isoDurationToText(node.cookTime).slice(0, 40),
    servings: servings.slice(0, 40),
    tags,
    notes: asText(notesBits.join(' ')),
    mealType: normalizeMealType(categories),
  };
}

// Entry point: pass the raw HTML, get a recipe object (or null).
export function extractRecipeFromJsonLd(html) {
  const source = truncateHtml(html);
  const lower = asciiLower(source);
  const blocks = [];
  // Linear scan: every iteration moves past the closing tag it consumed, so
  // unclosed <script runs cannot make this quadratic.
  let cursor = 0;
  for (let guard = 0; guard < 10_000; guard += 1) {
    const start = lower.indexOf('<script', cursor);
    if (start === -1) break;
    const tagEnd = source.indexOf('>', start);
    if (tagEnd === -1) break;
    const opener = lower.slice(start, tagEnd + 1);
    if (!opener.includes('application/ld+json')) {
      cursor = tagEnd + 1;
      continue;
    }
    const closeAt = lower.indexOf('</script', tagEnd + 1);
    if (closeAt === -1) break;
    blocks.push(source.slice(start, closeAt + '</script'.length) + '>');
    cursor = closeAt + 9;
  }

  for (const block of blocks) {
    const json = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>\s*$/i, '').trim();
    let data;
    try {
      data = JSON.parse(json);
    } catch {
      continue;
    }
    const recipe = recipeFromJsonLd(findRecipeNode(data));
    if (recipe) return recipe;
  }
  return null;
}
