// AI-generation metadata detection.
import { sourceTypeLabel } from './c2pa.js';

const AI_TOOLS = [
  ['midjourney', 'Midjourney'], ['dall-e', 'OpenAI DALL·E'], ['dall·e', 'OpenAI DALL·E'], ['dalle', 'OpenAI DALL·E'], ['openai', 'OpenAI'],
  ['chatgpt', 'ChatGPT'], ['gpt-4o', 'GPT-4o image generation'], ['sora', 'OpenAI Sora'], ['stable diffusion', 'Stable Diffusion'], ['stablediffusion', 'Stable Diffusion'],
  ['sdxl', 'Stable Diffusion XL'], ['comfyui', 'ComfyUI'], ['automatic1111', 'AUTOMATIC1111'], ['invokeai', 'InvokeAI'], ['novelai', 'NovelAI'],
  ['leonardo.ai', 'Leonardo.Ai'], ['leonardo ai', 'Leonardo.Ai'], ['adobe firefly', 'Adobe Firefly'], ['firefly', 'Adobe Firefly'], ['generative fill', 'Photoshop Generative Fill'],
  ['imagen', 'Google Imagen'], ['gemini', 'Google Gemini'], ['made with google ai', 'Google AI'], ['synthid', 'Google SynthID'], ['ideogram', 'Ideogram'],
  ['flux', 'Black Forest Labs FLUX'], ['black forest labs', 'Black Forest Labs'], ['runway', 'Runway'], ['kandinsky', 'Kandinsky'], ['bing image creator', 'Bing Image Creator'],
  ['microsoft designer', 'Microsoft Designer'], ['designer.microsoft', 'Microsoft Designer'], ['grok', 'xAI Grok / Aurora'], ['aurora', 'xAI Aurora'], ['meta ai', 'Meta AI'],
  ['imagine with meta', 'Meta AI Imagine'], ['playground ai', 'Playground AI'], ['nightcafe', 'NightCafe'], ['dreamstudio', 'DreamStudio'], ['craiyon', 'Craiyon'],
  ['fooocus', 'Fooocus'], ['forge', 'SD WebUI Forge'], ['draw things', 'Draw Things'], ['diffusionbee', 'DiffusionBee'], ['krea', 'Krea AI'], ['recraft', 'Recraft'],
  ['canva ai', 'Canva Magic Media'], ['magic media', 'Canva Magic Media'], ['dreamina', 'Dreamina'], ['seedream', 'ByteDance Seedream'], ['hunyuan', 'Tencent Hunyuan'],
  ['qwen-image', 'Qwen-Image'], ['tensor.art', 'Tensor.Art'], ['civitai', 'Civitai'], ['pixai', 'PixAI'], ['niji', 'Midjourney Niji'], ['nano banana', 'Google Gemini Image'],
];

const PNG_AI_KEYS = {
  parameters: 'AUTOMATIC1111 / Forge / Fooocus generation parameters', prompt: 'ComfyUI prompt graph', workflow: 'ComfyUI workflow',
  Dream: 'InvokeAI (legacy) Dream command', 'sd-metadata': 'InvokeAI metadata', invokeai_metadata: 'InvokeAI metadata', invokeai_graph: 'InvokeAI graph',
  'generation_data': 'Generation data', fooocus_scheme: 'Fooocus metadata', 'Software': null, Comment: null, Description: null, Source: null, Title: null,
  'imagine:prompt': 'AI prompt', 'aesthetic_score': 'NovelAI aesthetic score', 'ai_metadata': 'AI metadata',
};

export function parseA1111(text) {
  const out = { prompt: '', negative: '', settings: {} };
  const lines = text.split('\n');
  let i = lines.findIndex((l) => /^Steps: \d+/.test(l.trim()));
  const settingsLine = i >= 0 ? lines.slice(i).join(', ') : '';
  const head = i >= 0 ? lines.slice(0, i).join('\n') : text;
  const negIdx = head.indexOf('Negative prompt:');
  if (negIdx >= 0) {
    out.prompt = head.slice(0, negIdx).trim();
    out.negative = head.slice(negIdx + 16).trim();
  } else out.prompt = head.trim();
  const re = /\s*([\w\s\-./()]+?):\s*("(?:\\.|[^"])*"|[^,]*)(?:,|$)/g;
  let m;
  while ((m = re.exec(settingsLine))) {
    if (m[1].trim()) out.settings[m[1].trim()] = m[2].trim().replace(/^"|"$/g, '');
    if (m.index === re.lastIndex) re.lastIndex++;
  }
  return out;
}

export function parseComfy(text) {
  try {
    const graph = JSON.parse(text);
    const nodes = Object.values(graph).filter((n) => n && typeof n === 'object' && n.class_type);
    const out = { prompts: [], samplers: [], models: [], loras: [], nodes: nodes.length };
    for (const n of nodes) {
      const ct = n.class_type;
      const inp = n.inputs || {};
      if (/TextEncode|Prompt/i.test(ct) && typeof inp.text === 'string') out.prompts.push(inp.text);
      if (/TextEncode/i.test(ct) && typeof inp.text_g === 'string') out.prompts.push(inp.text_g);
      if (/KSampler|Sampler/i.test(ct)) out.samplers.push({ seed: inp.seed ?? inp.noise_seed, steps: inp.steps, cfg: inp.cfg, sampler: inp.sampler_name, scheduler: inp.scheduler, denoise: inp.denoise });
      if (/Checkpoint|UNETLoader|ModelLoader/i.test(ct)) out.models.push(inp.ckpt_name || inp.unet_name || inp.model_name);
      if (/Lora/i.test(ct)) out.loras.push(inp.lora_name);
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Collect AI signals from all metadata sources.
 * ctx: { texts: [{source, key, value}], xmpProps, c2pa, pngTexts, width, height, hasCameraExif }
 */
export function detectAi(ctx) {
  const signals = [];
  const add = (strength, source, detail) => signals.push({ strength, source, detail });
  let generation = null;

  // C2PA
  if (ctx.c2pa) {
    for (const st of ctx.c2pa.sourceTypes) {
      const k = String(st).split('/').pop();
      if (k === 'trainedAlgorithmicMedia') add('high', 'C2PA action digitalSourceType', sourceTypeLabel(st));
      else if (k === 'compositeWithTrainedAlgorithmicMedia') add('high', 'C2PA action digitalSourceType', sourceTypeLabel(st));
      else if (k === 'algorithmicMedia') add('medium', 'C2PA action digitalSourceType', sourceTypeLabel(st));
    }
    const gen = `${ctx.c2pa.claimGenerator} ${ctx.c2pa.softwareAgents.join(' ')}`.toLowerCase();
    for (const [needle, name] of AI_TOOLS) if (gen.includes(needle)) { add('high', 'C2PA claim generator / software agent', name); break; }
  }

  // XMP
  for (const p of ctx.xmpProps || []) {
    const v = String(p.value);
    if (/DigitalSourceType/i.test(p.path)) {
      const k = v.split('/').pop();
      if (/trainedAlgorithmicMedia/i.test(k)) add('high', `XMP ${p.path}`, sourceTypeLabel(v));
      else if (/algorithmicMedia/i.test(k)) add('medium', `XMP ${p.path}`, sourceTypeLabel(v));
    }
    if (/AISystemUsed|AISystemVersionUsed|AIPromptInformation|AIPromptWriterName/i.test(p.path)) add('high', `XMP ${p.path}`, v.slice(0, 300));
  }

  // Free text fields
  for (const t of ctx.texts || []) {
    const low = String(t.value).toLowerCase();
    for (const [needle, name] of AI_TOOLS) {
      if (needle.length <= 5 && !new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(low)) continue;
      if (low.includes(needle)) {
        add(['flux', 'forge', 'aurora', 'grok', 'runway', 'gemini', 'imagen', 'krea', 'niji'].includes(needle) ? 'medium' : 'high', `${t.source} ${t.key}`, `Mentions ${name}: "${String(t.value).slice(0, 140)}"`);
        break;
      }
    }
  }

  // PNG generation parameters
  for (const t of ctx.pngTexts || []) {
    const label = PNG_AI_KEYS[t.keyword];
    if (t.keyword === 'parameters' && /Steps:\s*\d+/.test(t.text)) {
      add('high', `PNG text "${t.keyword}"`, label);
      generation = { tool: 'AUTOMATIC1111-compatible', ...parseA1111(t.text) };
    } else if (t.keyword === 'prompt' && t.text.trim().startsWith('{')) {
      const g = parseComfy(t.text);
      if (g) {
        add('high', 'PNG text "prompt"', label);
        generation = generation || { tool: 'ComfyUI', comfy: g };
      }
    } else if (t.keyword === 'workflow' && t.text.includes('"nodes"')) add('high', 'PNG text "workflow"', label);
    else if (label) add('high', `PNG text "${t.keyword}"`, label);
    if (t.keyword === 'Software' && /novelai/i.test(t.text)) add('high', 'PNG text "Software"', 'NovelAI');
    if (t.keyword === 'Comment' && t.text.trim().startsWith('{')) {
      try {
        const c = JSON.parse(t.text);
        if (c.prompt || c.steps || c.sampler || c.uc) {
          add('high', 'PNG text "Comment" (JSON)', 'Generation settings JSON (NovelAI-style)');
          generation = generation || { tool: 'NovelAI-style', prompt: c.prompt || '', negative: c.uc || '', settings: Object.fromEntries(Object.entries(c).filter(([k, v]) => !['prompt', 'uc'].includes(k) && typeof v !== 'object')) };
        }
      } catch { /* */ }
    }
  }

  // Weak heuristics
  const weak = [];
  const { width: w, height: h } = ctx;
  if (w && h) {
    const typical = [[512, 512], [768, 768], [1024, 1024], [1024, 1792], [1792, 1024], [1344, 768], [768, 1344], [1216, 832], [832, 1216], [1152, 896], [896, 1152], [1536, 1024], [1024, 1536], [2048, 2048], [1456, 816], [816, 1456], [1232, 928], [928, 1232]];
    if (typical.some(([a, b]) => a === w && b === h)) weak.push(`Dimensions ${w}×${h} match a common generator output size`);
    else if (w % 64 === 0 && h % 64 === 0 && Math.max(w, h) <= 2048) weak.push(`Dimensions are multiples of 64 (${w}×${h})`);
  }
  if (!ctx.hasCameraExif) weak.push('No camera make/model or exposure data present');

  const hasHigh = signals.some((s) => s.strength === 'high');
  const hasMed = signals.some((s) => s.strength === 'medium');
  let verdict = 'none';
  if (hasHigh) verdict = 'ai';
  else if (hasMed) verdict = 'possible';
  else if (weak.length >= 2) verdict = 'weak';
  // dedupe
  const seen = new Set();
  const uniq = signals.filter((s) => {
    const k = s.source + s.detail;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { verdict, signals: uniq, weak, generation };
}
