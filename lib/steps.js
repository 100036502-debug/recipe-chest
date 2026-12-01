// Shared step-separation instruction included in every recipe import prompt.
// All import routes call Groq with this rule so the model decides how to split
// instructions into individual cooking steps itself, and the array Groq returns
// is saved directly without heuristic re-splitting.
export const STEP_PROMPT = `Decide yourself how to separate the recipe instructions into clear, logical individual cooking steps in the "instructions" array:
- Do not copy lumped paragraphs or arbitrary source line breaks as-is.
- Whenever a paragraph or sentence moves to a distinct cooking action or stage (such as prepping, mixing, cooking, baking, resting, or serving), split it into its own string in "instructions", one logical step per array item.
- If a single step was broken mid-sentence across lines or pages, join it back into one complete step.
- Keep the exact cooking order, quantities, temperatures, and times from the recipe without inventing or omitting details.
- Do not prefix steps with numbers, bullets, or standalone section headers (if a step belongs to a component like a sauce or frosting, mention that naturally inside the step).`;

export default STEP_PROMPT;
