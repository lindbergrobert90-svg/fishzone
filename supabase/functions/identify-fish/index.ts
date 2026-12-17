// FishZone AI fish identification (Supabase Edge Function).
// Needs the secret ANTHROPIC_API_KEY (Supabase → Edge Functions → Secrets).
// Only signed-in users can call it, max 20 scans per person per day.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SPECIES = ['Giant trevally (GT)','Bluefin trevally','Other trevally','Barramundi (koral)','Yellowfin tuna','Skipjack tuna','Dogtooth tuna','Sailfish','Marlin','Mahi-mahi','Wahoo','Spanish mackerel','Barracuda','Queenfish','Amberjack','Snapper','Grouper','Mullet','Snakehead','Giant snakehead','Tilapia','Mahseer','Catfish','Rainbow trout','Threadfin','Mangrove jack','Other'];
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return reply({ error: 'Sign in first.' }, 401);
    const since = new Date(Date.now() - 864e5).toISOString();
    const { count } = await sb.from('ai_scans').select('id', { count: 'exact', head: true }).gte('created_at', since);
    if ((count ?? 0) >= 20) return reply({ error: 'Daily limit of 20 AI scans reached. Try again tomorrow.' }, 429);
    const { image, mediaType } = await req.json();
    if (typeof image !== 'string' || image.length > 4_000_000) return reply({ error: 'Photo missing or too large.' }, 400);
    const key = Deno.env.get('ANTHROPIC_API_KEY');
    if (!key) return reply({ error: 'AI is not set up yet (missing API key).' }, 503);
    await sb.from('ai_scans').insert({});
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-haiku-5-5', max_tokens: 300,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: ['image/png', 'image/webp'].includes(mediaType) ? mediaType : 'image/jpeg', data: image } },
          { type: 'text', text: 'This photo shows a fish caught in Sri Lanka. Identify it. Pick "species" from exactly this list, or "Other": ' + JSON.stringify(SPECIES) + '. Reply with only JSON: {"species": string, "confidence": "high"|"medium"|"low", "common_name": string, "notes": string of at most 20 words}. If there is no fish, use "Other" and confidence "low".' }
        ] }]
      })
    });
    if (!r.ok) return reply({ error: 'AI service error ' + r.status }, 502);
    const j = await r.json();
    const text = (j.content || []).map((c: { text?: string }) => c.text || '').join('');
    const m = text.match(/\{[\s\S]*\}/);
    const v = m ? JSON.parse(m[0]) : {};
    if (!SPECIES.includes(v.species)) v.species = 'Other';
    return reply(v);
  } catch (e) {
    return reply({ error: 'Could not identify the fish.' }, 500);
  }
});
