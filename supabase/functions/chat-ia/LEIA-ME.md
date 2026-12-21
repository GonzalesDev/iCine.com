# chat-ia (IA do iCine)

A chave do Groq fica só no Supabase. O app chama esta função, e a função chama o Groq.

## Como ativar (uma vez)
1. Em console.groq.com → API Keys → crie uma chave NOVA (a antiga estava exposta no repositório público e foi/será revogada).
2. Supabase → Edge Functions → Create a new function → nome exato: `chat-ia` → cole o conteúdo de `index.ts` → Deploy.
3. Em Edge Functions → Secrets, adicione `GROQ_API_KEY` com a chave nova.
4. "Verify JWT" fica LIGADO (só quem está logado usa a IA).

Nunca cole a chave no `index.html` nem em arquivos do repositório (ele é público).
