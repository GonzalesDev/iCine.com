// iCine — Edge Function "chat-ia"
// Intermediária entre o app e o Groq: a chave do Groq fica só aqui (Secret), nunca no código do app.
//
// Secret necessário (Edge Functions → Secrets): GROQ_API_KEY
// "Verify JWT" deve ficar LIGADO (só quem está logado no iCine consegue usar a IA).

const MODELO = 'openai/gpt-oss-120b';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ erro: 'Use POST.' }, 405);

  const chave = Deno.env.get('GROQ_API_KEY');
  if (!chave) return json({ erro: 'GROQ_API_KEY não configurada.' }, 500);

  let corpo: any;
  try { corpo = await req.json(); } catch { return json({ erro: 'Corpo inválido.' }, 400); }

  // Só aceita mensagens simples (system/user/assistant) e limita o tamanho.
  const mensagens = Array.isArray(corpo?.messages) ? corpo.messages : [];
  const limpas = mensagens
    .filter((m: any) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .slice(-30)
    .map((m: any) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  if (!limpas.length) return json({ erro: 'Sem mensagens.' }, 400);

  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` },
    body: JSON.stringify({ model: MODELO, messages: limpas }),
  });
  const texto = await r.text();
  return new Response(texto, { status: r.status, headers: { ...CORS, 'Content-Type': 'application/json' } });
});
