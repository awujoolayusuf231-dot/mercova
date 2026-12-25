import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { enableMercovaPush } from '../lib/push';

type Notice = { id: string; title: string; body: string; action_url: string | null; read_at: string | null; created_at: string; event_type: string };

export default function NotificationBell() {
  const [userId, setUserId] = useState<string | null>(null);
  const [items, setItems] = useState<Notice[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState('');
  const unread = items.filter((item) => !item.read_at).length;

  useEffect(() => {
    let active = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    async function start() {
      if (channel) { await supabase.removeChannel(channel); channel = null; }
      const { data } = await supabase.auth.getUser();
      if (!active) return;
      const id = data.user?.id ?? null;
      setUserId(id);
      if (!id) { setItems([]); return; }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && window.firebase) void enableMercovaPush().catch(() => undefined);
      const { data: rows } = await supabase.from('notifications').select('id,title,body,action_url,read_at,created_at,event_type').eq('user_id', id).order('created_at', { ascending: false }).limit(30);
      if (active) setItems((rows ?? []) as Notice[]);
      channel = supabase.channel('mercova-notifications-' + id).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + id }, (payload) => {
        const row = payload.new as Notice;
        setItems((current) => [row, ...current.filter((item) => item.id !== row.id)].slice(0, 30));
      }).subscribe();
    }
    void start();
    const { data: authListener } = supabase.auth.onAuthStateChange(() => { void start(); });
    return () => { active = false; authListener.subscription.unsubscribe(); if (channel) void supabase.removeChannel(channel); };
  }, []);

  async function markRead(item: Notice) {
    if (!item.read_at) {
      const readAt = new Date().toISOString();
      const { error } = await supabase.from('notifications').update({ read_at: readAt }).eq('id', item.id).eq('user_id', userId);
      if (!error) setItems((current) => current.map((row) => row.id === item.id ? { ...row, read_at: readAt } : row));
    }
    if (item.action_url) window.location.href = item.action_url;
  }

  async function enablePush() {
    setPushBusy(true); setPushNotice('');
    try { await enableMercovaPush(); setPushNotice('This device is now registered for Mercova push alerts.'); }
    catch (caught) { setPushNotice(caught instanceof Error ? caught.message : 'Push notifications could not be enabled.'); }
    finally { setPushBusy(false); }
  }

  async function markAllRead() {
    if (!userId || !unread) return;
    setLoading(true);
    const readAt = new Date().toISOString();
    const { error } = await supabase.from('notifications').update({ read_at: readAt }).eq('user_id', userId).is('read_at', null);
    if (!error) setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at ?? readAt })));
    setLoading(false);
  }

  if (!userId) return null;
  return <div className="relative">
    <button type="button" onClick={() => setOpen((value) => !value)} aria-label={unread ? unread + ' unread notifications' : 'Notifications'} aria-expanded={open} className="relative grid h-10 w-10 place-items-center rounded-full border border-black/10 bg-white text-[#333] hover:border-[#D71920]">
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>
      {unread > 0 && <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-[#D71920] px-1 text-[9px] font-black text-white">{unread > 99 ? '99+' : unread}</span>}
    </button>
    {open && <div className="absolute right-0 top-full z-[90] mt-3 w-[min(360px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-black/10 bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-black/[.06] px-4 py-3"><div><p className="text-sm font-black">Notifications</p><p className="text-[10px] text-[#888]">{unread} unread</p></div><button type="button" disabled={!unread || loading} onClick={() => void markAllRead()} className="text-[10px] font-bold text-[#D71920] disabled:opacity-40">Mark all read</button></div>
      <div className="max-h-[min(65vh,440px)] overflow-y-auto">{items.length ? items.map((item) => <button type="button" key={item.id} onClick={() => void markRead(item)} className={'block w-full border-b border-black/[.04] px-4 py-3 text-left transition hover:bg-[#fafafa] ' + (!item.read_at ? 'bg-red-50/50' : '')}><span className="flex items-start gap-2"><i className={'mt-1.5 h-2 w-2 shrink-0 rounded-full ' + (!item.read_at ? 'bg-[#D71920]' : 'bg-transparent')}/><span className="min-w-0 flex-1"><strong className="block text-xs">{item.title}</strong><span className="mt-1 block text-[11px] leading-5 text-[#666]">{item.body}</span><span className="mt-1 block text-[9px] text-[#999]">{new Date(item.created_at).toLocaleString()}</span></span></span></button>) : <p className="px-5 py-10 text-center text-xs text-[#888]">You’re all caught up.</p>}</div>
      <div className="border-t border-black/[.06] px-4 py-3"><button type="button" disabled={pushBusy} onClick={() => void enablePush()} className="w-full rounded-xl border border-black/10 px-3 py-2.5 text-[10px] font-bold hover:border-[#D71920] disabled:opacity-50">{pushBusy ? 'Enabling push alerts…' : 'Enable push notifications'}</button>{pushNotice && <p role="status" className="mt-2 text-[10px] leading-4 text-[#777]">{pushNotice}</p>}</div>
      <a href="/messages" className="block border-t border-black/[.06] px-4 py-3 text-center text-[10px] font-extrabold text-[#D71920]">Open messages ↗</a>
    </div>}
  </div>;
}
