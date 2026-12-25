import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

type Conversation = { id: string; buyer_id: string; seller_id: string; product_id: string | null; last_message_at: string | null; created_at: string };
type Message = { id: string; conversation_id: string; sender_id: string; body: string; created_at: string; read_at: string | null };
type Profile = { id: string; full_name: string | null };
type Product = { id: string; name: string; slug: string };

export default function MessagingPage() {
  const [userId, setUserId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [profiles, setProfiles] = useState<Record<string, string>>({});
  const [products, setProducts] = useState<Record<string, Product>>({});
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [activeId, setActiveId] = useState('');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const loadConversations = useCallback(async (id: string) => {
    const { data, error: queryError } = await supabase.from('conversations').select('id,buyer_id,seller_id,product_id,last_message_at,created_at').or('buyer_id.eq.' + id + ',seller_id.eq.' + id).order('last_message_at', { ascending: false, nullsFirst: false });
    if (queryError) { setError(queryError.message); return; }
    const rows = (data ?? []) as Conversation[];
    setConversations(rows);
    const otherIds = [...new Set(rows.map((row) => row.buyer_id === id ? row.seller_id : row.buyer_id))];
    const productIds = [...new Set(rows.map((row) => row.product_id).filter((value): value is string => Boolean(value)))];
    const [people, productRows, unreadRows] = await Promise.all([
      otherIds.length ? supabase.from('profiles').select('id,full_name').in('id', otherIds) : Promise.resolve({ data: [], error: null }),
      productIds.length ? supabase.from('products').select('id,name,slug').in('id', productIds) : Promise.resolve({ data: [], error: null }),
      rows.length ? supabase.from('messages').select('conversation_id').in('conversation_id', rows.map((row) => row.id)).neq('sender_id', id).is('read_at', null) : Promise.resolve({ data: [], error: null }),
    ]);
    setProfiles(Object.fromEntries(((people.data ?? []) as Profile[]).map((person) => [person.id, person.full_name || 'Mercova member'])));
    setProducts(Object.fromEntries(((productRows.data ?? []) as Product[]).map((product) => [product.id, product])));
    const counts: Record<string, number> = {};
    for (const row of (unreadRows.data ?? []) as { conversation_id: string }[]) counts[row.conversation_id] = (counts[row.conversation_id] ?? 0) + 1;
    setUnreadCounts(counts);
    const requestedId = new URLSearchParams(window.location.search).get('conversation');
    if (requestedId && rows.some((row) => row.id === requestedId)) setActiveId(requestedId);
    else if (!activeId && rows[0]) setActiveId(rows[0].id);
    if (activeId && !rows.some((row) => row.id === activeId)) setActiveId(rows[0]?.id ?? '');
  }, [activeId]);

  const loadMessages = useCallback(async (conversationId: string, id: string) => {
    const { data, error: queryError } = await supabase.from('messages').select('id,conversation_id,sender_id,body,created_at,read_at').eq('conversation_id', conversationId).order('created_at', { ascending: true }).limit(200);
    if (queryError) { setError(queryError.message); return; }
    const rows = (data ?? []) as Message[];
    setMessages(rows);
    const unreadIds = rows.filter((row) => row.sender_id !== id && !row.read_at).map((row) => row.id);
    if (unreadIds.length) {
      const readAt = new Date().toISOString();
      await supabase.from('messages').update({ read_at: readAt }).in('id', unreadIds);
      setMessages((current) => current.map((row) => unreadIds.includes(row.id) ? { ...row, read_at: readAt } : row));
      setUnreadCounts((current) => ({ ...current, [conversationId]: 0 }));
    }
  }, []);

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(async ({ data }) => {
      if (!active) return;
      if (!data.user) { setLoading(false); return; }
      setUserId(data.user.id);
      await loadConversations(data.user.id);
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [loadConversations]);

  useEffect(() => {
    if (!activeId || !userId) { setMessages([]); return; }
    void loadMessages(activeId, userId);
    const channel = supabase.channel('mercova-chat-' + activeId).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'conversation_id=eq.' + activeId }, (payload) => {
      const row = payload.new as Message;
      setMessages((current) => current.some((item) => item.id === row.id) ? current : [...current, row]);
      if (row.sender_id !== userId && !row.read_at) {
        if (activeId === row.conversation_id) void supabase.from('messages').update({ read_at: new Date().toISOString() }).eq('id', row.id);
        else setUnreadCounts((current) => ({ ...current, [row.conversation_id]: (current[row.conversation_id] ?? 0) + 1 }));
      }
    }).subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [activeId, userId, loadMessages]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || !activeId || !userId || sending) return;
    setSending(true); setError('');
    const { data, error: sendError } = await supabase.from('messages').insert({ conversation_id: activeId, sender_id: userId, body }).select('id,conversation_id,sender_id,body,created_at,read_at').single();
    if (sendError) setError(sendError.message);
    else { setMessages((current) => [...current, data as Message]); setDraft(''); void loadConversations(userId); }
    setSending(false);
  }

  const active = conversations.find((row) => row.id === activeId);
  const otherId = active ? (active.buyer_id === userId ? active.seller_id : active.buyer_id) : '';
  const product = active?.product_id ? products[active.product_id] : null;

  if (loading) return <div className="grid min-h-screen place-items-center text-sm text-[#777]">Loading your messages…</div>;
  if (!userId) return <div className="grid min-h-screen place-items-center px-5 text-center"><div><h1 className="text-2xl font-black">Sign in to view messages</h1><a href="/" className="mt-4 inline-flex rounded-full bg-[#D71920] px-5 py-3 text-xs font-bold text-white">Return to Mercova</a></div></div>;

  return <main className="min-h-screen bg-[#f7f7f8] px-3 py-6 text-[#191919] sm:px-6 sm:py-10"><div className="mx-auto max-w-6xl">
    <header className="mb-6 flex items-center justify-between"><div><a href="/" className="text-lg font-black tracking-tight">mercova<span className="text-[#D71920]">.</span></a><h1 className="mt-3 text-3xl font-black tracking-tight">Your messages</h1><p className="mt-1 text-xs text-[#888]">Private conversations between buyers and sellers.</p></div><a href="/shop" className="rounded-full border border-black/10 bg-white px-4 py-2.5 text-xs font-bold">Continue shopping</a></header>
    {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-3 text-xs text-red-700">{error}</p>}
    <section className="grid min-h-[65vh] overflow-hidden rounded-2xl border border-black/[.06] bg-white shadow-sm md:grid-cols-[300px_minmax(0,1fr)]">
      <aside className="border-b border-black/[.06] md:border-b-0 md:border-r"><h2 className="px-4 py-4 text-xs font-extrabold">CONVERSATIONS ({conversations.length})</h2><div className="max-h-[65vh] overflow-y-auto">{conversations.map((row) => { const other = row.buyer_id === userId ? row.seller_id : row.buyer_id; const item = row.product_id ? products[row.product_id] : null; return <button key={row.id} type="button" onClick={() => setActiveId(row.id)} className={'block w-full border-t border-black/[.04] px-4 py-4 text-left ' + (activeId === row.id ? 'bg-red-50' : 'hover:bg-[#fafafa]')}><strong className="block text-xs">{profiles[other] || 'Mercova member'}</strong><span className="mt-1 block truncate text-[10px] text-[#888]">{item?.name || 'Marketplace conversation'}</span><span className="mt-1 block text-[9px] text-[#aaa]">{row.last_message_at ? new Date(row.last_message_at).toLocaleString() : 'Conversation started'}</span>{(unreadCounts[row.id] ?? 0) > 0 && <span className="mt-2 inline-flex rounded-full bg-[#D71920] px-2 py-1 text-[9px] font-black text-white">{unreadCounts[row.id]} unread</span>}</button>; })}{!conversations.length && <p className="px-4 py-8 text-xs leading-5 text-[#888]">No conversations yet. Open a product and choose “Message seller” to start one.</p>}</div></aside>
      <div className="flex min-h-[65vh] flex-col">
        {active ? <><div className="border-b border-black/[.06] px-5 py-4"><p className="text-sm font-black">{profiles[otherId] || 'Mercova member'}</p>{product && <a href={'/product/' + product.slug} className="mt-1 inline-block text-[10px] font-bold text-[#D71920]">About: {product.name} ↗</a>}</div>
          <div className="flex-1 space-y-3 overflow-y-auto bg-[#fafafa] px-4 py-5 sm:px-6">{messages.map((message) => <div key={message.id} className={'flex ' + (message.sender_id === userId ? 'justify-end' : 'justify-start')}><div className={'max-w-[85%] rounded-2xl px-4 py-3 ' + (message.sender_id === userId ? 'rounded-br-sm bg-[#D71920] text-white' : 'rounded-bl-sm bg-white shadow-sm')}><p className="whitespace-pre-wrap break-words text-xs leading-5">{message.body}</p><p className={'mt-2 text-[9px] ' + (message.sender_id === userId ? 'text-white/65' : 'text-[#aaa]')}>{new Date(message.created_at).toLocaleString()}</p></div></div>)}</div>
          <form onSubmit={send} className="flex gap-2 border-t border-black/[.06] p-3 sm:p-4"><textarea value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={4000} rows={2} placeholder="Write a message…" className="min-w-0 flex-1 resize-none rounded-xl border border-black/10 px-3 py-3 text-xs outline-none focus:border-[#D71920]" /><button type="submit" disabled={sending || !draft.trim()} className="self-end rounded-xl bg-[#D71920] px-5 py-3 text-xs font-bold text-white disabled:opacity-50">{sending ? 'Sending…' : 'Send'}</button></form>
        </> : <div className="grid flex-1 place-items-center p-8 text-center text-xs text-[#888]">Select a conversation to view messages.</div>}
      </div>
    </section>
  </div></main>;
}
