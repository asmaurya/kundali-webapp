/** NVIDIA chat model whose hosted completions currently answer. Bolt hangs until the gateway returns 524. */
export const NVIDIA_FALLBACK_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
export const NVIDIA_HUNG_MODEL = 'nvidia/nemotron-3.5-bolt-e4b';
export const NVIDIA_CHAT_TIMEOUT_MS = 45000;

export function resolveNvidiaChatModel(model) {
  const id = String(model || '').trim();
  if (!id || id === NVIDIA_HUNG_MODEL) return NVIDIA_FALLBACK_MODEL;
  return id;
}

export function isRetryableLlmFailure(error) {
  const message = String(error?.message || error || '');
  return /aborted|timeout|LLM 408|LLM 429|LLM 500|LLM 502|LLM 503|LLM 504|LLM 524|Empty LLM response/i.test(
    message
  );
}

function firstJsonObject(text) {
  const source = String(text || '');
  const start = source.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function lineValue(text, label) {
  const match = String(text || '').match(new RegExp(`${label}:\\s*(.+)`, 'i'));
  return match ? match[1].trim() : '';
}

export function chartFallbackFacts(chartContext, locale) {
  const ctx = String(chartContext || '');
  const json = firstJsonObject(ctx);
  const summary = json?.summary || {};
  const lagna =
    String(summary.lagna || json?.lagna?.rashi || lineValue(ctx, 'Lagna') || '').trim() ||
    (locale === 'hi' ? 'आपका' : 'your');
  const moon =
    String(summary.moonSign || lineValue(ctx, 'Moon') || '').trim() ||
    (locale === 'hi' ? 'आपकी चंद्र राशि' : 'your Moon sign');
  const dasha =
    String(summary.currentDasha || json?.dasha?.current?.lord || lineValue(ctx, 'Current dasha') || '').trim() ||
    (locale === 'hi' ? 'वर्तमान दशा' : 'the current dasha');
  return { lagna, moon, dasha };
}

export function chartAwareFallback(question, chartContext, locale) {
  const q = String(question || '').toLowerCase();
  const { lagna, moon, dasha } = chartFallbackFacts(chartContext, locale);

  if (locale === 'hi') {
    if (/career|job|work|promotion|business|करियर|नौकरी|व्यापार/.test(q)) {
      return `कुंडली (${lagna} लग्न; ${dasha}) के अनुसार दशम भाव स्थिर कौशल बढ़ाने के पक्ष में है। इस दशा में प्रगति क्रमशः दिखेगी। चाहें तो आगे उपाय या समय-विषय पर बात करें।`;
    }
    if (/marriage|relationship|partner|love|compatibility|विवाह|रिश्ता|प्रेम/.test(q)) {
      return `चंद्र ${moon} और लग्न ${lagna} के साथ सप्तम भाव जल्दबाज़ी से अधिक स्पष्ट संवाद का पक्षधर है। दोनों कुंडलियों की तुलना से अनुकूलता बेहतर समझ आती है।`;
    }
    if (/health|sleep|stress|anxiety|स्वास्थ्य|नींद|तनाव/.test(q)) {
      return `चंद्र ${moon} अक्सर संवेदनशील तंत्रिका तंत्र का संकेत देता है। नियमित नींद और हल्का रात्रि भोजन अनुमानित रत्नों से अधिक सहायक है। यह कुंडली मार्गदर्शन है, चिकित्सा निदान नहीं।`;
    }
    if (/remedy|remedies|donation|mantra|gemstone|उपाय|दान|मंत्र/.test(q)) {
      return `इस कुंडली के लिए शांत शनिवार की आदतें और घर पर दीपक के लिए तेल या अन्न का सादा दान उपयुक्त आरंभिक उपाय हैं। इन्हें अनुशासन का सहारा मानें, गारंटी नहीं।`;
    }
    return `आपकी कुंडली (${lagna} लग्न; चंद्र ${moon}; ${dasha}) के आधार पर नोट किया। करियर, संबंध, स्वास्थ्य या उपाय पूछें — उत्तर इन्हीं स्थितियों पर आधारित होंगे।`;
  }

  if (/career|job|work|promotion|business/.test(q)) {
    return `From the chart (${lagna} lagna; ${dasha}), the 10th-house picture favours steady skill-building over abrupt leaps. Progress is likely to feel gradual while this dasha runs. I can speak to remedies or timing themes next if you want.`;
  }
  if (/marriage|relationship|partner|love|compatibility/.test(q)) {
    return `With Moon as ${moon} and lagna in ${lagna}, the 7th-house themes favour clear communication over haste. Compatibility improves when both charts are compared. Family introductions often land better than rushed self-driven moves in this stretch.`;
  }
  if (/health|sleep|stress|anxiety/.test(q)) {
    return `Moon as ${moon} often marks a sensitive nervous system. Regular sleep and a lighter evening meal help more than speculative gemstones. This is chart guidance, not a medical diagnosis.`;
  }
  if (/remedy|remedies|donation|mantra|gemstone/.test(q)) {
    return `For this chart, calm Saturday habits and a simple act of giving (dark grains or oil for a lamp at home) are suitable starter remedies. Treat them as discipline supports, not guaranteed outcomes.`;
  }
  return `Noted against your chart (${lagna} lagna; Moon ${moon}; ${dasha}). Ask about career, relationships, health, or remedies for a more focused reading grounded in these placements.`;
}
